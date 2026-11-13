import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { startTestServer, type TestServer } from '../../test/server.ts';
import { callees, IMPLEMENTATION_SLOT, implementationsOf, slotAddress } from './proxies.ts';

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
