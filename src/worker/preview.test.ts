import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { keccak256 } from '../shared/keccak.ts';
import { changesOf, MAX_CHANGES, previewOf, readChanges, readRan } from './preview.ts';

const ME = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045';
const OTHER = '0x1111111111111111111111111111111111111111';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const PUNKS = '0x2222222222222222222222222222222222222222';
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const NATIVE = `0x${'e'.repeat(40)}`;
const CONFIG = { ethereumRpcUrl: 'https://eth.example.com', baseRpcUrl: 'https://base.example.com', simulate: true };

/** The first topic of an event, from its signature: the module's constants are held to it. */
const signature = (text: string) => `0x${Buffer.from(keccak256(new TextEncoder().encode(text))).toString('hex')}`;
const word = (value: bigint | number | string) => BigInt(value).toString(16).padStart(64, '0');
const topic = (value: bigint | number | string) => `0x${word(value)}`;
const log = (address: string, event: string, topics: (bigint | number | string)[], ...data: (bigint | number)[]) => ({
    address,
    topics: [signature(event), ...topics.map(topic)],
    data: `0x${data.map(word).join('')}`,
});
const transfer = (token: string, from: string, to: string, amount: bigint | number) =>
    log(token, 'Transfer(address,address,uint256)', [from, to], amount);
const approval = (token: string, owner: string, spender: string, amount: bigint | number) =>
    log(token, 'Approval(address,address,uint256)', [owner, spender], amount);
const ran = (...logs: unknown[]) => ({ status: '0x1', logs });

/** What the events of one call that ran come to for ME on Ethereum. */
function changes(...logs: unknown[]) {
    const read = readRan([{ calls: [ran(...logs)] }], 1);
    assert.ok(read);
    const found = readChanges(
        read.flatMap((call) => call.logs),
        ME,
        '0x1',
    );
    return changesOf(found, '0x1');
}

/** Answers the RPC: `simulated` to eth_simulateV1, `allowance` to an eth_call. Returns what it was asked. */
function node(simulated: unknown, allowance?: bigint): { url: string; method: string; params: unknown[] }[] {
    const asked: { url: string; method: string; params: unknown[] }[] = [];
    (globalThis as { fetch: unknown }).fetch = async (url: string, init: { body: string }) => {
        const { method, params } = JSON.parse(init.body);
        asked.push({ url, method, params });
        const result = method === 'eth_simulateV1' ? simulated : allowance === undefined ? undefined : topic(allowance);
        return new Response(
            JSON.stringify(
                result === undefined ? { jsonrpc: '2.0', id: 1, error: { message: 'no such method' } } : { jsonrpc: '2.0', id: 1, result },
            ),
        );
    };
    return asked;
}

const send = (fields: object = {}) => [{ from: ME, to: USDC, value: '0x0', data: '0xa9059cbb', ...fields }];
const preview = (params: unknown[], config = CONFIG, method = 'eth_sendTransaction', chain: string | null = '0x1') =>
    previewOf(method, params, chain, ME, config);

const realFetch = globalThis.fetch;
afterEach(() => {
    globalThis.fetch = realFetch;
});

test('the changes are net, those that leave first, and only of the account that asks', () => {
    const found = changes(
        transfer(USDC, OTHER, ME, 700),
        transfer(NATIVE, ME, OTHER, 5n * 10n ** 18n),
        transfer(NATIVE, OTHER, ME, 10n ** 18n),
        transfer(PUNKS, OTHER, USDC, 9),
        // What leaves and comes back is no change.
        transfer(PUNKS, ME, OTHER, 3),
        transfer(PUNKS, OTHER, ME, 3),
    );
    assert.deepEqual(found, {
        changes: [{ delta: '-4000000000000000000' }, { token: USDC, delta: '700' }],
        items: [],
        allowances: [],
        omitted: 0,
    });
});

test('wrapping and unwrapping ether changes the wrapped balance, at the wrapper only', () => {
    const wrap = (token: string, event: string, amount: number) => log(token, `${event}(address,uint256)`, [ME], amount);
    assert.deepEqual(changes(wrap(WETH, 'Deposit', 8), wrap(WETH, 'Withdrawal', 3)).changes, [{ token: WETH, delta: '5' }]);
    assert.deepEqual(changes(wrap(USDC, 'Deposit', 8)).changes, []);
});

test('NFTs of both kinds are counted by collection and number', () => {
    const found = changes(
        log(PUNKS, 'Transfer(address,address,uint256)', [ME, OTHER, 7]),
        log(USDC, 'TransferSingle(address,address,address,uint256,uint256)', [OTHER, OTHER, ME], 12, 3),
        log(USDC, 'TransferBatch(address,address,address,uint256[],uint256[])', [OTHER, ME, OTHER], 64, 160, 2, 12, 13, 2, 1, 4),
    );
    assert.deepEqual(found.items, [
        { collection: PUNKS, id: '7', delta: '-1' },
        { collection: USDC, id: '13', delta: '-4' },
        { collection: USDC, id: '12', delta: '2' },
    ]);
    // A list that says it is longer than the event, or lies past its end, is no list.
    const batch = 'TransferBatch(address,address,address,uint256[],uint256[])';
    assert.deepEqual(changes(log(USDC, batch, [OTHER, ME, OTHER], 64, 96, 2n ** 255n, 1)).items, []);
    assert.deepEqual(changes(log(USDC, batch, [OTHER, ME, OTHER], 2n ** 255n, 2n ** 200n)).items, []);
});

test('permissions are those in force at the end, whoever they are given through', () => {
    const forAll = (yes: number) => log(PUNKS, 'ApprovalForAll(address,address,bool)', [ME, OTHER], yes);
    const item = (to: string | number) => log(PUNKS, 'Approval(address,address,uint256)', [ME, to, 7]);
    const permit2 = (event: string, ...rest: number[]) => log(PERMIT2, event, [ME, USDC, OTHER], ...rest);
    const found = changes(
        approval(USDC, ME, OTHER, 5),
        approval(USDC, OTHER, ME, 5),
        forAll(1),
        item(OTHER),
        permit2('Approval(address,address,address,uint160,uint48)', 9, 1_800_000_000),
        permit2('Permit(address,address,address,uint160,uint48,uint48)', 11, 1_800_000_000, 0),
    );
    assert.deepEqual(found.allowances, [
        { contract: USDC, spender: OTHER, amount: '5' },
        { contract: PUNKS, spender: OTHER },
        { contract: PUNKS, spender: OTHER, id: '7' },
        { contract: USDC, spender: OTHER, amount: '11' },
    ]);
    // Taken back before the end: none.
    assert.deepEqual(
        changes(approval(USDC, ME, OTHER, 5), approval(USDC, ME, OTHER, 0), forAll(1), forAll(0), item(OTHER), item(0)).allowances,
        [],
    );
});

test('more changes than the engine takes are counted, and one past its range is its most', () => {
    const many = Array.from({ length: MAX_CHANGES + 3 }, (_, at) => transfer(topic(at + 1).replace(/^0x0{24}/, '0x'), OTHER, ME, 1));
    const found = changes(...many, transfer(PUNKS, ME, OTHER, 2n ** 256n - 1n));
    assert.equal(found.changes.length, MAX_CHANGES);
    assert.equal(found.omitted, 4);
    // What leaves is among those that are sent.
    assert.deepEqual(found.changes[0], { token: PUNKS, delta: String(1n - 2n ** 127n) });
});

test('an answer that is not of the calls asked for is none', () => {
    for (const bad of [
        null,
        [],
        [{}],
        [{ calls: [] }],
        [{ calls: [{}] }],
        [{ calls: [{ status: '0x1' }] }],
        [{ calls: [ran({ address: 'x' })] }],
    ]) {
        assert.equal(readRan(bad, 1), null, JSON.stringify(bad));
    }
    assert.equal(readRan([{ calls: [ran()] }], 2), null);
});

test('the RPC of the chain is asked for the whole call, and its answer is kept as a claim', async () => {
    const asked = node([{ calls: [ran(transfer(NATIVE, ME, USDC, 10), transfer(USDC, ME, OTHER, 5))] }]);
    assert.deepEqual(await preview(send({ value: '0x00a', gas: '0x5208' }), CONFIG, 'eth_sendTransaction', '0x2105'), {
        simulation: { failure: null, changes: [{ delta: '-10' }, { token: USDC, delta: '-5' }], items: [], allowances: [], omitted: 0 },
    });
    assert.equal(asked.length, 1);
    assert.equal(asked[0]?.url, CONFIG.baseRpcUrl);
    assert.deepEqual(asked[0]?.params, [
        {
            blockStateCalls: [{ calls: [{ from: ME, to: USDC, value: '0xa', input: '0xa9059cbb' }] }],
            traceTransfers: true,
            validation: false,
        },
        'latest',
    ]);
});

test('the calls of a batch run together, and one that fails fails it', async () => {
    const batch = [
        {
            from: ME,
            calls: [
                { to: USDC, data: '0x01' },
                { to: OTHER, value: '0x1' },
            ],
        },
    ];
    node([{ calls: [ran(transfer(USDC, ME, OTHER, 5)), ran(transfer(NATIVE, ME, OTHER, 1), transfer(USDC, OTHER, ME, 2))] }]);
    const both = await preview(batch, CONFIG, 'wallet_sendCalls');
    assert.deepEqual(both && 'simulation' in both && both.simulation.changes, [{ delta: '-1' }, { token: USDC, delta: '-3' }]);
    node([{ calls: [ran(), { status: '0x0', logs: [], error: { message: 'execution reverted: \u202epaused' } }] }]);
    const failed = await preview(batch, CONFIG, 'wallet_sendCalls');
    assert.ok(failed && 'simulation' in failed);
    assert.match(failed.simulation.failure ?? '', /^execution reverted: [^\u202e]?paused$/);
    assert.equal(failed.simulation.changes, undefined);
});

test('an approval that only says what is left of an older one is not one that is given', async () => {
    const left = [{ calls: [ran(transfer(USDC, ME, OTHER, 5), approval(USDC, ME, OTHER, 95))] }];
    const allowances = async () => {
        const found = await preview(send());
        assert.ok(found && 'simulation' in found);
        return found.simulation.allowances;
    };
    const asked = node(left, 100n);
    assert.deepEqual(await allowances(), []);
    assert.deepEqual(asked[1]?.params, [{ to: USDC, data: `0xdd62ed3e${word(ME)}${word(OTHER)}` }, 'latest']);
    node(left, 94n);
    assert.equal((await allowances())?.length, 1);
    // Not known: kept.
    node(left);
    assert.equal((await allowances())?.length, 1);
});

test('nothing is asked with simulation off, of a message, or of a call that is not plain', async () => {
    const asked = node([{ calls: [ran()] }]);
    assert.equal(await preview(send(), { ...CONFIG, simulate: false }), null);
    assert.equal(await preview(send(), { ...CONFIG, ethereumRpcUrl: '' }), null);
    assert.equal(await preview(send(), CONFIG, 'eth_sendTransaction', '0xa4b1'), null);
    assert.equal(await preview(send(), CONFIG, 'eth_sendTransaction', null), null);
    assert.equal(await preview(['0x00', ME], CONFIG, 'personal_sign'), null);
    for (const bad of [
        { to: undefined },
        { value: 5 },
        { value: '5' },
        { data: '0x1' },
        { data: 7 },
        { input: '0x00' },
        { type: '0x4' },
        { type: 4 },
        { type: 'eip7702' },
        { authorizationList: [{ address: OTHER }] },
        { authorizationList: {} },
    ]) {
        assert.equal(await preview(send(bad)), null, JSON.stringify(bad));
    }
    assert.equal(await preview([{ from: ME, calls: [] }], CONFIG, 'wallet_sendCalls'), null);
    assert.equal(asked.length, 0);
});

test('an RPC that cannot say leaves the explanation without a preview, and says why', async () => {
    node(undefined);
    assert.deepEqual(await preview(send()), { unavailable: 'RPC error: no such method' });
});

/** The simulation a preview of `params` came to. */
async function simulationOf(params: unknown[], method = 'eth_sendTransaction') {
    const found = await preview(params, CONFIG, method);
    assert.ok(found && 'simulation' in found, JSON.stringify(found));
    return found.simulation;
}

test('a failure cut within a character is still text the API reads', async () => {
    const fails = (message: string) => node([{ calls: [{ status: '0x0', logs: [], error: { message } }] }]);
    fails(`${'a'.repeat(199)}\u{1f600}`);
    assert.equal((await simulationOf(send())).failure, `${'a'.repeat(199)}\ufffd`);
    fails('\ud83d whole \u{1f600}');
    assert.equal((await simulationOf(send())).failure, '\ufffd whole \u{1f600}');
});

test('a batch a wallet may run call by call is not said to do nothing when an earlier call takes something', async () => {
    const batch = (fields: object) => [{ from: ME, calls: [{ to: USDC }, { to: OTHER }], ...fields }];
    const reverts = { status: '0x0', logs: [], error: { message: 'execution reverted' } };
    node([{ calls: [ran(transfer(USDC, ME, OTHER, 5)), reverts] }]);
    for (const fields of [{}, { atomicRequired: false }]) {
        assert.deepEqual(await preview(batch(fields), CONFIG, 'wallet_sendCalls'), { unavailable: 'call 2 of 2 would fail' });
    }
    assert.deepEqual(await simulationOf(batch({ atomicRequired: true }), 'wallet_sendCalls'), { failure: 'execution reverted' });
    // Only allowed, as before a swap: nothing is gone.
    node([{ calls: [ran(approval(USDC, ME, OTHER, 5)), reverts] }]);
    assert.deepEqual(await simulationOf(batch({}), 'wallet_sendCalls'), { failure: 'execution reverted' });
});

test('as many calls as the engine explains are run, and a batch that names code to run is not', async () => {
    const batch = (count: number, fields: object = {}) => [
        { from: ME, calls: Array.from({ length: count }, () => ({ to: USDC })), ...fields },
    ];
    const asked = node([{ calls: Array.from({ length: 64 }, () => ran()) }]);
    assert.equal((await simulationOf(batch(64), 'wallet_sendCalls')).failure, null);
    assert.equal(asked.length, 1);
    assert.equal(await preview(batch(64, { authorizationList: [{ address: OTHER }] }), CONFIG, 'wallet_sendCalls'), null);
    assert.equal(asked.length, 1);
});

test('worthless tokens do not push ether out of the list, and a node that leaves ether out is not believed', async () => {
    const junk = Array.from({ length: MAX_CHANGES }, (_, at) => transfer(topic(at + 1).replace(/^0x0{24}/, '0x'), ME, OTHER, 1));
    const found = changes(...junk, transfer(WETH, ME, OTHER, 7), transfer(NATIVE, ME, OTHER, 9));
    assert.deepEqual(found.changes.slice(0, 2), [{ token: WETH, delta: '-7' }, { delta: '-9' }]);
    assert.equal(found.omitted, 2);
    node([{ calls: [ran()] }]);
    assert.deepEqual(await preview(send({ value: '0x1' })), { unavailable: 'the RPC does not show the ETH that moves' });
    assert.deepEqual((await simulationOf(send({ to: ME, value: '0x1', data: undefined }))).changes, []);
});

test('a permission through Permit2 is not held to what the token allows, and those that give nothing new are not counted', async () => {
    const permit2 = log(PERMIT2, 'Approval(address,address,address,uint160,uint48)', [ME, USDC, OTHER], 9, 1_800_000_000);
    const asked = node([{ calls: [ran(permit2)] }], 100n);
    assert.deepEqual((await simulationOf(send())).allowances, [{ contract: USDC, spender: OTHER, amount: '9' }]);
    assert.equal(asked.length, 1);
    const many = Array.from({ length: MAX_CHANGES + 1 }, (_, at) => approval(topic(at + 1).replace(/^0x0{24}/, '0x'), ME, OTHER, 5));
    node([{ calls: [ran(...many)] }], 100n);
    const found = await simulationOf(send());
    assert.deepEqual([found.allowances?.length, found.omitted], [MAX_CHANGES + 1 - 8, 0]);
});

test('a CryptoKitty that leaves is an NFT that leaves', () => {
    const kitties = '0x06012c8cf97bead5deae237070f9587f8e7a266d';
    const left = {
        address: kitties,
        topics: [signature('Transfer(address,address,uint256)')],
        data: `0x${[ME, OTHER, 77].map(word).join('')}`,
    };
    assert.deepEqual(changes(left).items, [{ collection: kitties, id: '77', delta: '-1' }]);
    assert.deepEqual(changes({ ...left, address: PUNKS }).items, []);
});

test('all that is asked shares one limit of time', async (context) => {
    const signals: AbortSignal[] = [];
    const limit = AbortSignal.timeout;
    const made: number[] = [];
    context.mock.method(AbortSignal, 'timeout', (ms: number) => {
        made.push(ms);
        // The first is the whole's: over once the simulation has answered.
        const over = new AbortController();
        if (made.length === 1) setTimeout(() => over.abort(new Error('late')), 50);
        return made.length === 1 ? over.signal : limit.call(AbortSignal, ms);
    });
    (globalThis as { fetch: unknown }).fetch = async (_url: string, init: { body: string; signal: AbortSignal }) => {
        signals.push(init.signal);
        if (JSON.parse(init.body).method === 'eth_simulateV1') {
            return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: [{ calls: [ran(approval(USDC, ME, OTHER, 5))] }] }));
        }
        return new Promise((_, reject) => {
            init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
        });
    };
    // The token that never answers is given up with the rest, and the permission kept.
    assert.equal((await simulationOf(send())).allowances?.length, 1);
    assert.equal(signals.length, 2);
});
