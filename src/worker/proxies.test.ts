import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { startTestServer, type TestServer } from '../../test/server.ts';
import { callees, IMPLEMENTATION, IMPLEMENTATION_SLOT, implementationsOf, slotAddress } from './proxies.ts';

const POOL = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
const PLAIN = '0x1111111111111111111111111111111111111111';
const REVIEWED = '0x4295fe69b3e978eb511e4558b4407ad871612fcb';
const holding = (address: string) => `0x${'0'.repeat(24)}${address.slice(2)}`;

let server: TestServer;
beforeEach(async () => {
    server = await startTestServer();
});
afterEach(() => server.close());

const config = () => ({ ethereumRpcUrl: server.rpc, baseRpcUrl: server.rpc });
const asked = () => server.calls.filter((call) => call.method === 'eth_getStorageAt').map((call) => call.params);

test("the contracts a request calls are its transaction's, or each call's of a batch, once each", () => {
    assert.deepEqual(callees('eth_sendTransaction', [{ to: POOL }]), [POOL.toLowerCase()]);
    assert.deepEqual(callees('wallet_sendCalls', [{ calls: [{ to: PLAIN }, { to: POOL }, { to: POOL }, { data: '0x00' }] }]), [
        PLAIN,
        POOL.toLowerCase(),
    ]);
    // A message calls none; nor does a creation, or what is no address.
    assert.deepEqual(callees('personal_sign', ['0x68656c6c6f', POOL]), []);
    assert.deepEqual(callees('eth_sendTransaction', [{ data: '0x00' }]), []);
    assert.deepEqual(callees('eth_sendTransaction', [{ to: 'the pool' }]), []);
    assert.deepEqual(callees('wallet_sendCalls', [{ calls: 'none' }]), []);
});

test('a slot holds an address and nothing else, or nothing, or is no answer', () => {
    assert.equal(slotAddress(holding(REVIEWED)), REVIEWED);
    // Empty: a contract that is no such proxy.
    assert.equal(slotAddress(`0x${'0'.repeat(64)}`), undefined);
    // More than an address, short, not hexadecimal, not text.
    for (const bad of [`0x01${'0'.repeat(22)}${REVIEWED.slice(2)}`, REVIEWED, `0x${'z'.repeat(64)}`, 7, null]) {
        assert.equal(slotAddress(bad), null);
    }
});

test('what a proxy points to is asked of the RPC of its chain, for each contract a request calls', async () => {
    server.ethStorage(POOL, IMPLEMENTATION_SLOT, holding(REVIEWED));
    const send = [{ to: POOL, data: '0x617ba037' }];
    assert.deepEqual(await implementationsOf('eth_sendTransaction', send, '0x1', config()), { [POOL.toLowerCase()]: REVIEWED });
    // The standard slot, at the latest block.
    assert.deepEqual(asked(), [[POOL.toLowerCase(), IMPLEMENTATION_SLOT, 'latest']]);
    // A contract that is no proxy is left out; every contract of a batch is asked once.
    server.calls.length = 0;
    const batch = [{ calls: [{ to: PLAIN }, { to: POOL }, { to: POOL }] }];
    assert.deepEqual(await implementationsOf('wallet_sendCalls', batch, '0x2105', config()), { [POOL.toLowerCase()]: REVIEWED });
    assert.equal(asked().length, 2);
    // A message, a chain the settings name no RPC for, no chain, and no RPC: no one is asked.
    server.calls.length = 0;
    assert.deepEqual(await implementationsOf('personal_sign', ['0x68656c6c6f', POOL], '0x1', config()), {});
    assert.deepEqual(await implementationsOf('eth_sendTransaction', send, '0xa', config()), {});
    assert.deepEqual(await implementationsOf('eth_sendTransaction', send, null, config()), {});
    assert.deepEqual(await implementationsOf('eth_sendTransaction', send, '0x1', { ...config(), ethereumRpcUrl: '' }), {});
    assert.equal(asked().length, 0);
});

test('an RPC that refuses, or answers with what is no slot, tells nothing', async () => {
    const send = [{ to: POOL }];
    server.ethStorage(POOL, IMPLEMENTATION_SLOT, `0x01${'0'.repeat(22)}${REVIEWED.slice(2)}`);
    assert.deepEqual(await implementationsOf('eth_sendTransaction', send, '0x1', config()), {});
    server.ethStorage(POOL, IMPLEMENTATION_SLOT, holding(REVIEWED));
    server.refuse('eth_getStorageAt', 500, 'no');
    assert.deepEqual(await implementationsOf('eth_sendTransaction', send, '0x1', config()), {});
});

test('a contract whose slot is empty is asked for its implementation itself, as Lido is, and any answer but one address says it has none', async () => {
    const LIDO = '0xae7ab96520de3a18e5e111b5eaab095312d7fe84';
    const lido = '0x028271e30a695c0527a0c50ca30603fed004cdb0';
    const submit = [{ to: LIDO, value: '0x1', data: `0xa1903eab${'0'.repeat(64)}` }];
    const read = (params: unknown[] = submit, method = 'eth_sendTransaction', chain = '0x1') =>
        implementationsOf(method, params, chain, config());
    const questions = () => server.calls.filter((call) => call.method === 'eth_call').map((call) => call.params);

    server.ethCall(LIDO, IMPLEMENTATION, holding(lido));
    assert.deepEqual(await read(), { [LIDO]: lido });
    assert.deepEqual(questions(), [[{ to: LIDO, data: IMPLEMENTATION }, 'latest']]);
    // Under either name of the data, and in a batch, on the chain it names.
    assert.deepEqual(await read([{ to: LIDO, input: '0xa1903eab' }]), { [LIDO]: lido });
    const base = await startTestServer();
    try {
        base.ethCall(LIDO, IMPLEMENTATION, holding(REVIEWED));
        const batch = [{ chainId: '0x2105', calls: submit }];
        const both = { ...config(), baseRpcUrl: base.rpc };
        assert.deepEqual(await implementationsOf('wallet_sendCalls', batch, '0x2105', both), { [LIDO]: REVIEWED });
    } finally {
        await base.close();
    }

    // Nothing, zero, more than an address, two words, text: no proxy.
    for (const answer of [
        '0x',
        holding(`0x${'0'.repeat(40)}`),
        `0x01${'0'.repeat(22)}${lido.slice(2)}`,
        `${holding(lido)}${'0'.repeat(64)}`,
        lido,
    ]) {
        server.ethCall(LIDO, IMPLEMENTATION, answer);
        assert.deepEqual(await read(), {}, answer);
    }
    server.ethCall(LIDO, IMPLEMENTATION, holding(lido));

    // A contract that has no such function reverts; the others of the batch are told all the same.
    assert.deepEqual(await read([{ calls: [{ to: PLAIN, data: '0x12345678' }, ...submit] }], 'wallet_sendCalls'), { [LIDO]: lido });
    // The slot is taken before the contract's word, which is not asked for then, nor when the slot could not be read.
    server.calls.length = 0;
    server.ethStorage(LIDO, IMPLEMENTATION_SLOT, holding(REVIEWED));
    assert.deepEqual(await read(), { [LIDO]: REVIEWED });
    server.ethStorage(LIDO, IMPLEMENTATION_SLOT, '0x');
    assert.deepEqual(await read(), {});
    // A payment alone, to a person or a contract, asks no more than the slot.
    server.ethStorage(LIDO, IMPLEMENTATION_SLOT, `0x${'0'.repeat(64)}`);
    for (const pay of [
        { to: LIDO, value: '0x1' },
        { to: LIDO, data: '0x' },
        { to: LIDO, data: '' },
    ])
        assert.deepEqual(await read([pay]), {});
    assert.deepEqual(questions(), []);
});
