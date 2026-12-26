import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, test } from 'node:test';
import { startTestServer, type TestServer } from '../../test/server.ts';
import { facetAddress, facetSlot, facetsOf, functionsCalled } from './diamonds.ts';

// LI.FI's contract, its function to swap one token for another in several steps, and the facet that runs it.
const LIFI = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
const SWAP = '0x5fd9ae2e';
const SLOT = '0x737623820b3a4d23ddf3b89157120e942c650bc5fcbf79875cd04515f2e01cb1';
const FACET = '0x02db8a1c2170aee6cd17715ecd1c567c9b296e2c';
const PLAIN = '0x1111111111111111111111111111111111111111';
// The facet, and before it the function's place among the facet's own.
const ENTRY = `0x${'3'.padStart(24, '0')}${FACET.slice(2)}`;

let server: TestServer;
beforeEach(async () => {
    server = await startTestServer();
});
afterEach(() => server.close());

const config = () => ({ ethereumRpcUrl: server.rpc, baseRpcUrl: server.rpc });
const asked = () => server.calls.filter((call) => call.method === 'eth_getStorageAt').map((call) => call.params);

test('a function has a place of its own in the storage of a diamond', () => {
    // As read on Ethereum on 2026-12-24, where it holds the facet above.
    assert.equal(facetSlot(SWAP), SLOT);
    assert.notEqual(facetSlot('0x2c57e884'), SLOT);
});

test("an entry names a facet beside the function's place, or nothing, or is no answer", () => {
    assert.equal(facetAddress(ENTRY), FACET);
    assert.equal(facetAddress(`0x${'0'.repeat(64)}`), undefined);
    for (const bad of [FACET, `0x${'z'.repeat(64)}`, 7, null]) assert.equal(facetAddress(bad), null);
});

test('the functions a request calls are named with their contracts, once each', () => {
    const lifi = LIFI.toLowerCase();
    assert.deepEqual(functionsCalled('eth_sendTransaction', [{ to: LIFI, data: `${SWAP}00` }]), [[lifi, SWAP]]);
    // By either name a wallet reads, in either case.
    assert.deepEqual(functionsCalled('eth_sendTransaction', [{ to: LIFI, input: '0x5FD9AE2E' }]), [[lifi, SWAP]]);
    const calls = [
        { to: LIFI, data: SWAP },
        { to: LIFI, data: `${SWAP}01` },
        { to: PLAIN, data: '0xa9059cbb' },
        { to: PLAIN, value: '0x1' },
    ];
    assert.deepEqual(functionsCalled('wallet_sendCalls', [{ calls }]), [
        [lifi, SWAP],
        [PLAIN, '0xa9059cbb'],
    ]);
    // A payment, a creation and a message call none.
    assert.deepEqual(functionsCalled('eth_sendTransaction', [{ to: LIFI, data: '0x' }]), []);
    assert.deepEqual(functionsCalled('eth_sendTransaction', [{ data: SWAP }]), []);
    assert.deepEqual(functionsCalled('personal_sign', [SWAP, LIFI]), []);
});

test("the facet of each function is read from the diamond's storage, at the RPC of its chain", async () => {
    server.ethStorage(LIFI, SLOT, ENTRY);
    const send = [{ to: LIFI, data: SWAP }];
    assert.deepEqual(await facetsOf('eth_sendTransaction', send, '0x1', config()), { [LIFI.toLowerCase()]: { [SWAP]: FACET } });
    assert.deepEqual(asked(), [[LIFI.toLowerCase(), SLOT, 'latest']]);
    // A contract that is no diamond is left out.
    assert.deepEqual(await facetsOf('eth_sendTransaction', [{ to: PLAIN, data: SWAP }], '0x2105', config()), {});
    // A message, a payment, a chain without an RPC, no chain: no one is asked.
    server.calls.length = 0;
    assert.deepEqual(await facetsOf('personal_sign', [SWAP, LIFI], '0x1', config()), {});
    assert.deepEqual(await facetsOf('eth_sendTransaction', [{ to: LIFI }], '0x1', config()), {});
    assert.deepEqual(await facetsOf('eth_sendTransaction', send, '0xa', config()), {});
    assert.deepEqual(await facetsOf('eth_sendTransaction', send, null, config()), {});
    assert.deepEqual(await facetsOf('eth_sendTransaction', send, '0x1', { ...config(), ethereumRpcUrl: '' }), {});
    assert.equal(asked().length, 0);
    // Eight at most, as many as the engine takes.
    const many = Array.from({ length: 12 }, (_, place) => ({ to: LIFI, data: `0x000000${place.toString(16).padStart(2, '0')}` }));
    await facetsOf('wallet_sendCalls', [{ calls: many }], '0x1', config());
    assert.equal(asked().length, 8);
});

test('an RPC that refuses, or answers with what is no entry, tells nothing', async () => {
    const send = [{ to: LIFI, data: SWAP }];
    server.ethStorage(LIFI, SLOT, FACET);
    assert.deepEqual(await facetsOf('eth_sendTransaction', send, '0x1', config()), {});
    server.ethStorage(LIFI, SLOT, ENTRY);
    server.refuse('eth_getStorageAt', 500, 'no');
    assert.deepEqual(await facetsOf('eth_sendTransaction', send, '0x1', config()), {});
});

test('an RPC that never answers is given up after eight seconds, or once the page goes', async (t) => {
    const silent = createServer(() => {});
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        silent.closeAllConnections();
        silent.close();
    });
    const { port } = silent.address() as AddressInfo;
    const rpc = `http://127.0.0.1:${port}`;
    const send = [{ to: LIFI, data: SWAP }];
    const read = (stop?: AbortSignal) => facetsOf('eth_sendTransaction', send, '0x1', { ethereumRpcUrl: rpc, baseRpcUrl: rpc }, stop);

    // The page goes: at once, long before the eight seconds.
    const gone = new AbortController();
    const connected = once(silent, 'request');
    const reading = read(gone.signal);
    await connected;
    gone.abort('the page went');
    const from = performance.now();
    assert.deepEqual(await reading, {});
    assert.ok(performance.now() - from < 4_000);

    // The clock, a hundred times as fast.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const clock = t.mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms / 100));
    assert.deepEqual(await read(), {});
    assert.deepEqual(
        clock.mock.calls.map((call) => call.arguments),
        [[8_000]],
    );
});
