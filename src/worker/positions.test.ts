import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { addressOf, positionNumbers, positionsOf, tokensOf, v3PositionNumbers } from './positions.ts';

const MANAGER = '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e';
const word = (value: bigint | number) => BigInt(value).toString(16).padStart(64, '0');
const padded = (hex: string) => hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
/** `abi.encode(bytes)`'s tail: a length and the bytes. */
const bytes = (hex: string) => word(hex.length / 2) + padded(hex);

/** A `modifyLiquidities` whose plan is `actions`, each with the parameters given. */
function plan(actions: number[], parameters: string[]): string {
    const listed = actions.map((action) => action.toString(16).padStart(2, '0')).join('');
    const tails = parameters.map(bytes);
    let at = parameters.length * 32;
    const heads = tails.map((tail) => {
        const head = word(at);
        at += tail.length / 2;
        return head;
    });
    const list = word(parameters.length) + heads.join('') + tails.join('');
    const actionsTail = bytes(listed);
    const unlock = word(64) + word(64 + actionsTail.length / 2) + actionsTail + list;
    return `0xdd46508f${word(64)}${word(1_800_000_000)}${bytes(unlock)}`;
}

const decrease = (number: number) => word(number) + word(5) + word(1) + word(1) + word(160) + word(0);
const takePair = word(0) + word(1) + word(1);

afterEach(() => {
    delete (globalThis as { fetch?: unknown }).fetch;
});

test('the positions of a plan are the numbers its actions on positions name, each once', () => {
    assert.deepEqual(positionNumbers(plan([0x01, 0x11], [decrease(494201), takePair])), ['494201']);
    // An increase, a decrease and a burn name one; a mint, a settlement and a sweep none.
    const several = plan([0x00, 0x01, 0x03, 0x02, 0x0d], [decrease(7), decrease(8), decrease(7), word(0), word(0)]);
    assert.deepEqual(positionNumbers(several), ['7', '8']);
    assert.deepEqual(positionNumbers(plan([0x02, 0x0d], [word(0), word(0)])), []);
    // Eight at most.
    const many = Array.from({ length: 12 }, (_, index) => decrease(index + 1));
    assert.equal(
        positionNumbers(
            plan(
                many.map(() => 0x01),
                many,
            ),
        ).length,
        8,
    );
});

test('calldata that is not such a plan names no position', () => {
    const good = plan([0x01, 0x11], [decrease(1), takePair]);
    for (const bad of [
        undefined,
        '',
        '0x',
        '0xa9059cbb',
        good.replace('0xdd46508f', '0xdd46508e'),
        good.slice(0, good.length - 300),
        `${good.slice(0, 20)}zz${good.slice(22)}`,
        // More actions than parameters.
        good.replace(word(2) + word(64), word(3) + word(64)),
    ]) {
        assert.deepEqual(positionNumbers(bad), [], String(bad).slice(0, 40));
    }
});

test("a manager's answer is two tokens in order, or nothing", () => {
    const eth = '0'.repeat(40);
    const usdc = 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    const answer = (lower: string, higher: string) => `0x${lower.padStart(64, '0')}${higher.padStart(64, '0')}${word(3000)}`;
    assert.deepEqual(tokensOf(answer(eth, usdc)), [`0x${eth}`, `0x${usdc}`]);
    // Out of order, the same twice (a position that is not there answers with zeros), short, dirty, not text.
    for (const bad of [answer(usdc, eth), answer(eth, eth), '0x', `0x${word(1)}`, answer(`ff${usdc}`, usdc), 7, null]) {
        assert.equal(tokensOf(bad), null);
    }
});

test('the tokens are asked of the RPC of the chain, for a call to its manager alone', async () => {
    const asked: {
        url: string;
        body: {
            method: string;
            params: [{ to: string; data: string }, string];
        };
    }[] = [];
    const usdc = 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    globalThis.fetch = (async (url: string, init: { body: string }) => {
        asked.push({ url, body: JSON.parse(init.body) });
        const result = `0x${word(0)}${usdc.padStart(64, '0')}${word(3000)}`;
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), {
            status: 200,
        });
    }) as typeof fetch;
    const config = {
        ethereumRpcUrl: 'https://ethereum.example',
        baseRpcUrl: 'https://base.example',
    };
    const data = plan([0x01, 0x11], [decrease(494201), takePair]);
    const call = {
        from: '0x1111111111111111111111111111111111111111',
        to: MANAGER.toUpperCase().replace('0X', '0x'),
        data,
    };
    const positions = await positionsOf('eth_sendTransaction', [call], '0x1', config);
    assert.deepEqual(positions, {
        [MANAGER]: { '494201': [`0x${'0'.repeat(40)}`, `0x${usdc}`] },
    });
    assert.equal(asked.length, 1);
    assert.equal(asked[0]?.url, 'https://ethereum.example');
    assert.equal(asked[0]?.body.method, 'eth_call');
    assert.deepEqual(asked[0]?.body.params, [{ to: MANAGER, data: `0x7ba03aad${word(494201)}` }, 'latest']);
    // Another chain, another contract, another method, no chain: no one is asked.
    asked.length = 0;
    assert.deepEqual(await positionsOf('eth_sendTransaction', [call], '0x2105', config), {});
    assert.deepEqual(await positionsOf('eth_sendTransaction', [{ ...call, to: `0x${usdc}` }], '0x1', config), {});
    assert.deepEqual(await positionsOf('personal_sign', [call], '0x1', config), {});
    assert.deepEqual(await positionsOf('eth_sendTransaction', [call], null, config), {});
    assert.deepEqual(
        await positionsOf('eth_sendTransaction', [call], '0x1', {
            ...config,
            ethereumRpcUrl: '',
        }),
        {},
    );
    assert.equal(asked.length, 0);
});

test('an RPC that fails or answers otherwise leaves the position out', async () => {
    const config = {
        ethereumRpcUrl: 'https://ethereum.example',
        baseRpcUrl: 'https://base.example',
    };
    const call = {
        to: MANAGER,
        data: plan([0x01, 0x11], [decrease(1), takePair]),
    };
    for (const answer of [
        () => new Response('no', { status: 500 }),
        () =>
            new Response(
                JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    error: { message: 'execution reverted' },
                }),
            ),
        () =>
            new Response(
                JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    result: `0x${word(0)}${word(0)}`,
                }),
            ),
        () => {
            throw new TypeError('network');
        },
    ]) {
        globalThis.fetch = (async () => answer()) as typeof fetch;
        assert.deepEqual(await positionsOf('eth_sendTransaction', [call], '0x1', config), {});
    }
});

test("the v3 manager's positions are the numbers of its collects, increases and decreases, alone or in a multicall", async () => {
    const most = 'f'.repeat(32).padStart(64, '0');
    const collect = (number: number) => `fc6f7865${word(number)}${word(0)}${most}${most}`;
    const lessen = `0c49ccbe${word(1386770)}${word(5)}${word(0)}${word(0)}${word(1_800_000_000)}`;
    const unwrap = `49404b7c${word(0)}${word(1)}`;
    assert.deepEqual(v3PositionNumbers(`0x${collect(7)}`), ['7']);
    const calls = [lessen, collect(1386770), unwrap];
    let at = calls.length * 32;
    const heads = calls.map((call) => {
        const head = word(at);
        at += bytes(call).length / 2;
        return head;
    });
    const multicall = `0xac9650d8${word(32)}${word(calls.length)}${heads.join('')}${calls.map(bytes).join('')}`;
    assert.deepEqual(v3PositionNumbers(multicall), ['1386770']);
    // A mint and a burn name no position to read; nor does calldata cut short.
    assert.deepEqual(v3PositionNumbers(`0x88316456${word(0)}`), []);
    assert.deepEqual(v3PositionNumbers(`0x42966c68${word(9)}`), []);
    assert.deepEqual(v3PositionNumbers(multicall.slice(0, multicall.length - 200)), []);
    assert.deepEqual(v3PositionNumbers('0xfc6f7865'), []);

    // Read with `positions(uint256)`, whose third and fourth words are the tokens.
    const asked: { to: string; data: string }[] = [];
    const usdc = 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    const weth = 'c02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
    const holder = '83b4cff72fbfd50d115c3ed253675de014cc398d';
    let holderAnswers = true;
    globalThis.fetch = (async (_url: string, init: { body: string }) => {
        const call = JSON.parse(init.body).params[0] as { to: string; data: string };
        asked.push(call);
        // `ownerOf` answers one word; `positions`, the pool's tokens third and fourth.
        const owner = call.data.startsWith('0x6352211e');
        if (owner && !holderAnswers) return new Response('no', { status: 500 });
        const result = owner
            ? `0x${holder.padStart(64, '0')}`
            : `0x${word(0)}${word(0)}${usdc.padStart(64, '0')}${weth.padStart(64, '0')}${word(500)}`;
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }), { status: 200 });
    }) as typeof fetch;
    const manager = '0xc36442b4a4522e871399cd717abdd847ab11fe88';
    const config = { ethereumRpcUrl: 'https://ethereum.example', baseRpcUrl: 'https://base.example' };
    const positions = await positionsOf('eth_sendTransaction', [{ to: manager, data: multicall }], '0x1', config);
    // The v3 manager lets anyone add to any position: who holds it is asked too, and goes third.
    assert.deepEqual(positions, { [manager]: { '1386770': [`0x${usdc}`, `0x${weth}`, `0x${holder}`] } });
    assert.deepEqual(asked.map((call) => call.data).sort(), [`0x6352211e${word(1386770)}`, `0x99fbab88${word(1386770)}`]);
    // A holder the RPC does not answer for leaves the tokens, which need none to name what is collected.
    holderAnswers = false;
    const unheld = await positionsOf('eth_sendTransaction', [{ to: manager, data: multicall }], '0x1', config);
    assert.deepEqual(unheld, { [manager]: { '1386770': [`0x${usdc}`, `0x${weth}`] } });
    // Aerodrome's manager on Base is asked in the same way, and only there.
    holderAnswers = true;
    const aerodrome = '0x4857db576ee0e45f10525ec59527bfd10beec60b';
    const there = await positionsOf('eth_sendTransaction', [{ to: aerodrome, data: multicall }], '0x2105', config);
    assert.deepEqual(there, { [aerodrome]: { '1386770': [`0x${usdc}`, `0x${weth}`, `0x${holder}`] } });
    assert.deepEqual(await positionsOf('eth_sendTransaction', [{ to: aerodrome, data: multicall }], '0x1', config), {});
});

test('an address is one clean word, or nothing', () => {
    assert.equal(addressOf(`0x${'ab'.repeat(20).padStart(64, '0')}`), `0x${'ab'.repeat(20)}`);
    for (const bad of ['0x', `0x${'ab'.repeat(32)}`, `0x${'0'.repeat(64)}00`, 7, null]) assert.equal(addressOf(bad), null);
});
