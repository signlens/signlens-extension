// An Ethereum wallet request a page made, explained, in Node: the worker's
// pipeline with the API answering what a running one answered (recorded
// under test/fixtures/api). What goes out, what never does, and what the
// window gets.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, test } from 'node:test';
import { startTestServer, type TestServer } from '../../test/server.ts';
import { MAX_EVM_REQUEST } from '../shared/messages.ts';
import { type Entry, type Row, requestError } from '../shared/model.ts';
import { DEFAULTS, type Settings } from '../shared/settings.ts';
import type { Contact } from '../shared/types.ts';
import { facetSlot } from './diamonds.ts';
import { asksToSignIn, EVM_SIGNING, type EvmOwn, explainEvm, namedAccount } from './evm.ts';
import { IMPLEMENTATION_SLOT } from './proxies.ts';

const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const PAGE = { origin: 'https://app.example.org' };
const SIGN_IN = `app.example.org wants you to sign in with your Ethereum account:\n${ACCOUNT}\n\nSign in to Example\n\nURI: https://app.example.org/login\nVersion: 1\nChain ID: 1\nNonce: 32891756\nIssued At: 2026-11-10T16:25:24Z`;
const PERMIT = {
    types: {
        EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' },
        ],
        Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' },
        ],
    },
    primaryType: 'Permit',
    domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
    message: {
        owner: ACCOUNT,
        spender: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
        value: '115792089237316195423570985008687907853269984665640564039457584007913129639935',
        nonce: 0,
        deadline: '1794268800',
    },
};

let server: TestServer;
beforeEach(async () => {
    server = await startTestServer();
});
afterEach(() => server.close());

function config(): Settings {
    // The RPCs are the test's own: nothing here reaches a public node.
    return { ...DEFAULTS, apiUrl: server.api, evm: true, ethereumRpcUrl: server.rpc, baseRpcUrl: server.rpc };
}

function rowOf<K extends Row['kind']>(entry: Entry, kind: K): Extract<Row, { kind: K }> {
    const row = entry.rows[0];
    assert.equal(row?.kind, kind, JSON.stringify(row));
    return row as Extract<Row, { kind: K }>;
}

/** What the API was sent in its call number `index`, from 0. */
function sent(index: number): Record<string, unknown> {
    const body = server.apiCalls[index]?.body;
    assert.ok(typeof body === 'object' && body !== null, `no call ${index}`);
    return body as Record<string, unknown>;
}

/** Explains `method` with `params`, in English, as the page at PAGE asked it on mainnet. */
function explain(method: string, params: unknown, page = PAGE, own: EvmOwn = { account: null, others: [] }): Promise<Entry> {
    return explainEvm({ ...page, method, params: JSON.stringify(params), chainId: '0x1' }, config(), own, undefined, ['en']);
}

test('a request that is not a method that signs with a JSON list within bounds is refused before anyone is asked', async () => {
    const refused: { method?: unknown; params?: unknown }[] = [
        { params: '[]' },
        { method: 'eth_call', params: '[]' },
        { method: 7, params: '[]' },
        { method: 'personal_sign' },
        { method: 'personal_sign', params: ['hi'] },
        { method: 'personal_sign', params: '{"0":"hi"}' },
        { method: 'personal_sign', params: '[' },
        { method: 'personal_sign', params: `["${'a'.repeat(MAX_EVM_REQUEST)}"]` },
    ];
    for (const payload of refused) {
        const entry = await explainEvm({ ...PAGE, ...payload }, config());
        assert.match(
            requestError(entry) ?? '',
            /not a request to sign or send|must be a JSON list|longer than 60000 characters/,
            JSON.stringify(payload).slice(0, 80),
        );
    }
    assert.deepEqual(server.apiCalls, []);
});

test('a text to sign goes to the API as the page asked it, with the chain and without the site or any address of yours', async () => {
    const row = rowOf(await explain('personal_sign', ['I agree to the terms.', ACCOUNT]), 'explained');
    assert.equal(row.verdict, 'ok');
    assert.equal(row.summary.text, 'Sign a text message');
    assert.deepEqual(
        row.sections.map((section) => section.kind.type),
        ['message'],
    );
    // What a rating names it by: the digest that is signed, as the API's feedback takes one; never the message.
    assert.match(row.digest ?? '', /^[0-9a-f]{64}$/);
    assert.equal(row.transaction, '');
    // To save: the request as it was asked, with where and when; never the wording it was asked in.
    const { captured, ...asked } = JSON.parse(row.capture);
    assert.deepEqual(asked, { method: 'personal_sign', params: ['I agree to the terms.', ACCOUNT], chain_id: '0x1' });
    assert.deepEqual(Object.keys(captured), ['by', 'at', 'site']);
    assert.equal(captured.site, PAGE.origin);
    assert.match(captured.at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    assert.deepEqual(server.apiCalls, [
        {
            method: 'POST',
            path: '/v2/explain/evm',
            body: { method: 'personal_sign', params: ['I agree to the terms.', ACCOUNT], chain_id: '0x1', render: true, locale: ['en'] },
        },
    ]);
});

test('a sign-in is the one request the site goes with, and a sign-in to another site is blocked', async () => {
    const hex = `0x${Buffer.from(SIGN_IN).toString('hex')}`;
    const here = rowOf(await explain('personal_sign', [hex, ACCOUNT]), 'explained');
    assert.equal(here.verdict, 'ok');
    assert.equal(here.summary.text, 'Sign in to app.example.org');
    assert.equal(sent(0).origin, 'https://app.example.org');

    const elsewhere = rowOf(await explain('personal_sign', [hex, ACCOUNT], { origin: 'https://app.example.org.claims.io' }), 'explained');
    assert.equal(elsewhere.verdict, 'blocked');
    assert.deepEqual(
        elsewhere.findings.map((finding) => finding.code),
        ['SIGN_IN_OTHER_SITE'],
    );
    // A page with no origin to speak of sends none, and the engine says the site was not checked.
    const nowhere = rowOf(await explain('personal_sign', [hex, ACCOUNT], { origin: 'null' }), 'explained');
    assert.equal('origin' in sent(2), false);
    assert.deepEqual(
        nowhere.findings.map((finding) => finding.code),
        ['SIGN_IN_SITE_UNCHECKED'],
    );
});

test('a sign-in goes without its site where the user has not allowed it, and the site is then unchecked', async () => {
    const hex = `0x${Buffer.from(SIGN_IN).toString('hex')}`;
    const entry = await explainEvm(
        { ...PAGE, method: 'personal_sign', params: JSON.stringify([hex, ACCOUNT]), chainId: '0x1' },
        config(),
        { account: null, others: [] },
        undefined,
        ['en'],
        false,
    );
    const row = rowOf(entry, 'explained');
    assert.equal('origin' in sent(0), false);
    assert.deepEqual(
        row.findings.map((finding) => finding.code),
        ['SIGN_IN_SITE_UNCHECKED'],
    );
});

/** A transfer of WBTC to `to`, explained with `contacts`: the one that lost 1,155 WBTC in May 2024 (0x3374abc5…) went to LOOKALIKE. */
function sendWbtc(to: string, contacts: Contact[]): Promise<Entry> {
    const data = `0xa9059cbb${to.slice(2).toLowerCase().padStart(64, '0')}${115528802767n.toString(16).padStart(64, '0')}`;
    const params = JSON.stringify([{ from: ACCOUNT, to: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', data }]);
    const payload = { ...PAGE, method: 'eth_sendTransaction', params, chainId: '0x1' };
    return explainEvm(payload, config(), undefined, undefined, ['en'], true, contacts);
}
const GENUINE = '0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91';
const LOOKALIKE = '0xd9A1C3788D81257612E2581A6ea0aDa244853a91';

test('your contacts go with a request under stand-ins, their names come back, and a lookalike of one is flagged', async () => {
    const contacts = [{ name: 'Bob', address: GENUINE.toLowerCase() }];
    const poisoned = rowOf(await sendWbtc(LOOKALIKE, contacts), 'explained');
    assert.equal(poisoned.verdict, 'warning');
    const finding = poisoned.findings.find((each) => each.code === 'LOOKALIKE_ADDRESS');
    assert.equal(finding?.severity, 'high');
    assert.match(finding?.message.text ?? '', /Bob/);
    const [stand] = sent(0).contacts as Contact[];
    assert.equal(stand?.address, GENUINE.toLowerCase());
    assert.match(stand?.name ?? '', /^\[\[contact-1-[0-9a-f]{16}\]\]$/);

    const genuine = rowOf(await sendWbtc(GENUINE, contacts), 'explained');
    assert.equal(genuine.verdict, 'ok');
    assert.equal(genuine.summary.text, 'Send 1,155.28802767 WBTC to Bob (0xd9A1…3a91)');
    // A rating reports no name, and nothing the window keeps has a stand-in.
    assert.equal(genuine.reportedSummary, 'Send 1,155.28802767 WBTC to a contact (0xd9A1…3a91)');
    assert.doesNotMatch(JSON.stringify([poisoned, genuine]), /\[\[contact-/);
    // The saved request has no address book: it is the user's, not the site's.
    assert.equal('contacts' in JSON.parse(genuine.capture), false);
    // No name in anything sent, and a tag of its own for each request.
    assert.doesNotMatch(JSON.stringify(server.apiCalls), /Bob/);
    assert.notEqual((sent(1).contacts as Contact[])[0]?.name, stand?.name);
});

test('which requests are sign-ins is read as the engine reads the parameters', () => {
    const hex = `0x${Buffer.from(SIGN_IN).toString('hex')}`;
    assert.equal(asksToSignIn('personal_sign', [SIGN_IN, ACCOUNT]), true);
    assert.equal(asksToSignIn('personal_sign', [hex, ACCOUNT]), true);
    // The account first, as some dapps send it.
    assert.equal(asksToSignIn('personal_sign', [ACCOUNT, hex]), true);
    assert.equal(asksToSignIn('personal_sign', ['Please sign in', ACCOUNT]), false);
    assert.equal(asksToSignIn('personal_sign', [`${SIGN_IN.split('\n')[0]} and more\nrest`, ACCOUNT]), false);
    assert.equal(asksToSignIn('personal_sign', [7, ACCOUNT]), false);
    assert.equal(asksToSignIn('personal_sign', []), false);
    assert.equal(asksToSignIn('eth_signTypedData_v4', [ACCOUNT, SIGN_IN]), false);
});

test('a permit is explained as the approval it is, typed data given as text or as an object', async () => {
    const asText = rowOf(await explain('eth_signTypedData_v4', [ACCOUNT, JSON.stringify(PERMIT)]), 'explained');
    assert.equal(asText.verdict, 'warning');
    assert.deepEqual(
        asText.findings.map((finding) => finding.code),
        ['PERMIT_UNLIMITED'],
    );
    assert.match(asText.summary.text, /^Let 0x0000…8BA3 spend UNLIMITED USDC from your account$/);
    assert.equal(asText.effects[0]?.type, 'delegate');
    // The site is not sent with it.
    assert.equal('origin' in sent(0), false);
    const asObject = rowOf(await explain('eth_signTypedData_v4', [ACCOUNT, PERMIT]), 'explained');
    assert.equal(asObject.digest, asText.digest);
});

// What Morpho asks for before a deposit of USDT: approve(spender, the largest number).
const APPROVE_ALL = `0x095ea7b3${'38b0c12ab81976e9417d4ebfe2a34db6df22e6ad'.padStart(64, '0')}${'f'.repeat(64)}`;
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';

test('a transaction that is a token approval or a send comes back explained', async () => {
    const approval = rowOf(await explain('eth_sendTransaction', [{ from: ACCOUNT, to: USDT, data: APPROVE_ALL }]), 'explained');
    assert.equal(approval.verdict, 'warning');
    assert.deepEqual(
        approval.findings.map((finding) => finding.code),
        ['APPROVAL_UNLIMITED'],
    );
    assert.equal(approval.summary.text, 'Let 0x38B0…e6AD spend UNLIMITED USDT from your account');
    assert.equal(approval.effects[0]?.type, 'delegate');
    assert.equal(approval.digest, null);
    // The account the page names is not sent as the user's own.
    assert.equal('account' in sent(0), false);
    assert.deepEqual(JSON.parse(approval.capture).params, [{ from: ACCOUNT, to: USDT, data: APPROVE_ALL }]);
    const send = rowOf(
        await explain('eth_sendTransaction', [
            { from: ACCOUNT, to: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB', value: '0xde0b6b3a7640000' },
        ]),
        'explained',
    );
    assert.equal(send.verdict, 'ok');
    assert.equal(send.summary.text, 'Send 1 ETH to 0xbBbB…BBbB');
    assert.equal(send.effects[0]?.type, 'transfer');
});

test("a trade through Uniswap's router comes back as what is given for at least what", async () => {
    // A swap that went through on mainnet (0x711e2ad3…), as the dapp asked for it.
    const swap = JSON.parse(readFileSync(new URL('../../test/fixtures/uniswap_usdt_for_token.transaction.json', import.meta.url), 'utf8'));
    const trade = rowOf(await explain('eth_sendTransaction', [swap]), 'explained');
    assert.equal(trade.verdict, 'warning');
    assert.equal(trade.summary.text, 'Swap 48.494261 USDT for ≥ 4,560,778 raw units of unverified token 0x349f…7898 through Uniswap');
    assert.deepEqual(
        trade.findings.map((finding) => finding.code),
        ['OUTPUT_BEFORE_TOKEN_FEES', 'TOKEN_UNVERIFIED'],
    );
    assert.deepEqual(
        trade.effects.map((effect) => effect.type),
        ['transfer', 'transfer'],
    );
});

test('any other transaction, a bare hash and old typed data come back explained as blocked', async () => {
    const transaction = rowOf(
        await explain('eth_sendTransaction', [{ from: ACCOUNT, to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x095ea7b3' }]),
        'explained',
    );
    assert.equal(transaction.verdict, 'blocked');
    assert.deepEqual(
        transaction.findings.map((finding) => finding.code),
        ['TRANSACTION_NOT_EXPLAINED'],
    );
    // The wallet builds what is signed: there is no digest to rate it by.
    assert.equal(transaction.digest, null);
    const hash = rowOf(await explain('eth_sign', [ACCOUNT, `0x${'ab'.repeat(32)}`]), 'explained');
    assert.deepEqual([hash.verdict, hash.findings[0]?.code], ['blocked', 'RAW_HASH']);
    const old = rowOf(await explain('eth_signTypedData_v3', [ACCOUNT, '{}']), 'explained');
    assert.deepEqual([old.verdict, old.findings[0]?.code], ['blocked', 'TYPED_DATA_OLD_FORMAT']);
});

test('what the API refuses, or does not serve, is a request not explained, never one passed as fine', async () => {
    const malformed = rowOf(await explain('eth_signTypedData_v4', [ACCOUNT, '{}']), 'failed');
    assert.equal(malformed.scope, 'transaction');
    assert.match(malformed.error, /has no `types`/);
    // Not explained, and still there to save, as it was asked.
    assert.deepEqual(JSON.parse(malformed.capture ?? '').params, [ACCOUNT, '{}']);
    server.refuseApi(404, '{"schema":"signlens-api-error/1","error":{"code":"path","message":"no such path"}}');
    const old = rowOf(await explain('personal_sign', ['hi', ACCOUNT]), 'failed');
    assert.match(old.error, /does not explain Ethereum requests yet/);
});

test('what is kept to save of a request grows with its length alone, however deep its lists nest', async () => {
    server.refuseApi(400);
    // Indented a step for each list, ten thousand characters would take fifty million.
    const deep = JSON.stringify(JSON.parse(`${'['.repeat(5_000)}${']'.repeat(5_000)}`));
    const row = rowOf(
        await explainEvm({ ...PAGE, method: 'eth_signTypedData_v4', params: deep, chainId: '0x1', account: null }, config()),
        'failed',
    );
    assert.ok(row.capture && row.capture.length < deep.length + 500, `${row.capture?.length} characters`);
    assert.equal(JSON.stringify(JSON.parse(row.capture).params), deep);
    // Each part on a line of its own, for a person to find.
    assert.match(
        row.capture,
        /^\{\n {2}"captured": \{.*\},\n {2}"method": "eth_signTypedData_v4",\n {2}"params": \[.*\],\n {2}"chain_id": "0x1"\n\}\n$/,
    );
});

test('the methods SignLens stands before are the ones the engine answers', () => {
    assert.deepEqual([...EVM_SIGNING].sort(), [
        'eth_sendTransaction',
        'eth_sign',
        'eth_signTransaction',
        'eth_signTypedData',
        'eth_signTypedData_v1',
        'eth_signTypedData_v3',
        'eth_signTypedData_v4',
        'personal_sign',
        'wallet_sendCalls',
    ]);
});

test('your Ethereum addresses go with the request, and the explanation says "you" for them', async () => {
    const [mine, other] = [ACCOUNT.toLowerCase(), '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'];
    const send = [{ from: ACCOUNT, to: other, value: '0xde0b6b3a7640000' }];
    const yours = rowOf(await explain('eth_sendTransaction', send, PAGE, { account: mine, others: [other] }), 'explained');
    assert.deepEqual([sent(0).account, sent(0).own_accounts], [mine, [other]]);
    // The engine writes them with their checksum, whatever case they were sent in.
    assert.match(yours.text, /Transfer 1 ETH from Your account \(0xd8dA…6045\) to Your other account \(0xbBbB…BBbB\)/);
    // With none of yours, neither member is sent, and no address is called yours.
    const unknown = rowOf(await explain('eth_sendTransaction', send), 'explained');
    assert.equal('account' in sent(1) || 'own_accounts' in sent(1), false);
    assert.doesNotMatch(unknown.text, /Your (other )?account/);
});

test('the account a request names is read from where each method has it, in lowercase', () => {
    const [mine, other] = [ACCOUNT.toLowerCase(), '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'];
    const named = (method: string, params: unknown, account?: unknown) =>
        namedAccount({ ...PAGE, method, params: JSON.stringify(params), ...(account === undefined ? {} : { account }) });
    assert.equal(named('eth_sendTransaction', [{ from: ACCOUNT, to: other }]), mine);
    assert.equal(named('eth_signTransaction', [{ from: mine }]), mine);
    assert.equal(named('wallet_sendCalls', [{ from: ACCOUNT, calls: [] }]), mine);
    assert.equal(named('personal_sign', ['0x68656c6c6f', ACCOUNT]), mine);
    assert.equal(named('personal_sign', [ACCOUNT, 'hello']), mine);
    // Two addresses: the first is the message, as the engine reads it.
    assert.equal(named('personal_sign', [other, ACCOUNT]), mine);
    assert.equal(named('eth_signTypedData_v4', [ACCOUNT, '{}']), mine);
    assert.equal(named('eth_sign', [ACCOUNT, `0x${'ab'.repeat(32)}`]), mine);
    // None named, or one that is no address: the wallet's own word for its account, if it gave one.
    assert.equal(named('eth_sendTransaction', [{ to: other }]), null);
    assert.equal(named('eth_sendTransaction', [{ to: other }], ACCOUNT), mine);
    assert.equal(named('eth_sendTransaction', [{ from: '0x1234', to: other }], other), other);
    assert.equal(named('eth_sendTransaction', ['not an object'], 7), null);
    // A method that does not sign names no one, and text that is not JSON is read as nothing.
    assert.equal(named('eth_call', [{ from: ACCOUNT }]), null);
    assert.equal(namedAccount({ ...PAGE, method: 'eth_sendTransaction', params: '[{' }), null);
});

// Aave v3's pool, a proxy, and the implementation SignLens's description of it was reviewed for.
const POOL = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
const REVIEWED = '0x4295fe69b3e978eb511e4558b4407ad871612fcb';
// supply(USDT, 1 USDT, the account, no referral code).
const SUPPLY = `0x617ba037${'dac17f958d2ee523a2206206994597c13d831ec7'.padStart(64, '0')}${'f4240'.padStart(64, '0')}${ACCOUNT.slice(2).toLowerCase().padStart(64, '0')}${'0'.repeat(64)}`;

/** Makes the test's RPC say the pool points to `implementation`, or to nothing. */
function pointsTo(implementation: string | null): void {
    const word = implementation === null ? `0x${'0'.repeat(64)}` : `0x${'0'.repeat(24)}${implementation.slice(2)}`;
    server.ethStorage(POOL, IMPLEMENTATION_SLOT, word);
}

test('the facet that runs a function of a diamond goes with the request', async () => {
    const facet = '0x02db8a1c2170aee6cd17715ecd1c567c9b296e2c';
    const lifi = '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae';
    server.ethStorage(lifi, facetSlot('0x5fd9ae2e'), `0x${'3'.padStart(24, '0')}${facet.slice(2)}`);
    const params = JSON.stringify([{ from: ACCOUNT, to: lifi, data: '0x5fd9ae2e' }]);
    await explainEvm({ ...PAGE, method: 'eth_sendTransaction', params, chainId: '0x1' }, config());
    assert.deepEqual(sent(0).facets, { [lifi]: { '0x5fd9ae2e': facet } });
    assert.equal('implementations' in sent(0), false);
});

test('a batch that names its chain is read on that chain, whichever the wallet is on', async () => {
    const lifi = '0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae';
    const [onEthereum, onBase] = [`0x${'e'.repeat(40)}`, `0x${'b'.repeat(40)}`];
    const base = await startTestServer();
    try {
        // The same contract on both chains, a diamond and behind a proxy, each run by other code there.
        for (const [chain, code] of [
            [server, onEthereum],
            [base, onBase],
        ] as const) {
            chain.ethStorage(lifi, facetSlot('0x5fd9ae2e'), `0x${code.slice(2).padStart(64, '0')}`);
            chain.ethStorage(lifi, IMPLEMENTATION_SLOT, `0x${code.slice(2).padStart(64, '0')}`);
        }
        /** The code read for a batch on the wallet's chain `wallet` that names `batch`, its call `call`, and what the row says it was explained for. */
        const read = async (wallet: string | null, batch?: unknown, call?: unknown) => {
            const before = server.apiCalls.length;
            const params = [{ chainId: batch, calls: [{ to: lifi, data: '0x5fd9ae2e', chainId: call }] }];
            const payload = { ...PAGE, method: 'wallet_sendCalls', params: JSON.stringify(params), chainId: wallet };
            const entry = await explainEvm(payload, { ...config(), baseRpcUrl: base.rpc });
            const { chain_id, facets, implementations } = sent(before) as {
                chain_id?: string;
                facets?: Record<string, Record<string, string>>;
                implementations?: Record<string, string>;
            };
            // The API is told the wallet's chain, to hold it against the one named.
            assert.equal(chain_id, wallet ?? undefined);
            const facet = facets?.[lifi]?.['0x5fd9ae2e'];
            assert.equal(implementations?.[lifi], facet);
            return [facet, rowOf(entry, 'explained').network];
        };
        const file = new URL('../../test/fixtures/deposit__usdc_into_kamino_lend.explanation.json', import.meta.url);
        // The engine's word for the chain of a batch is the wallet's.
        server.answerApi({ ...JSON.parse(readFileSync(file, 'utf8')), chain: 'eip155:1' });
        for (const named of ['0x2105', '0x02105', 8453]) assert.deepEqual(await read('0x1', named), [onBase, '8453'], String(named));
        for (const named of ['0x1', 1]) assert.deepEqual(await read('0x2105', named), [onEthereum, '1'], String(named));
        // None named: the wallet's. No chain said by the wallet: the one named.
        assert.deepEqual(await read('0x2105'), [onBase, '8453']);
        assert.deepEqual(await read('0x2105', null, '0x2105'), [onBase, '8453']);
        assert.deepEqual(await read(null, '0x2105'), [onBase, '8453']);
        // A chain the settings have no RPC for: nothing is read, on the wallet's chain or another.
        const asked = server.calls.length + base.calls.length;
        assert.deepEqual(await read('0x1', '0x89'), [undefined, '137']);
        // What is no chain's number is not taken for the wallet's, nor a call for another chain than its batch: the engine refuses both.
        for (const named of ['8453', 'base', '0x', '', 1.5, -1, true, [8453], '0x10000000000000000'])
            assert.deepEqual(await read('0x1', named), [undefined, undefined], String(named));
        assert.deepEqual(await read('0x1', '0x2105', '0x1'), [undefined, undefined]);
        assert.deepEqual(await read('0x1', '0x1', 'base'), [undefined, undefined]);
        assert.equal(server.calls.length + base.calls.length, asked);
    } finally {
        await base.close();
    }
});

test('a contract behind a proxy is explained for the code reviewed, and refused for any other or for none told', async () => {
    const mine = ACCOUNT.toLowerCase();
    const supply = (implementation: string | null) => {
        pointsTo(implementation);
        return explainEvm(
            {
                ...PAGE,
                method: 'eth_sendTransaction',
                params: JSON.stringify([{ from: ACCOUNT, to: POOL, data: SUPPLY }]),
                chainId: '0x1',
            },
            config(),
            { account: mine, others: [] },
            undefined,
            ['en'],
        );
    };
    const explained = rowOf(await supply(REVIEWED), 'explained');
    // A transaction is what it is on one chain: the row says which it was explained for.
    assert.equal(explained.network, '1');
    // Read from the RPC of the settings, by the worker: the standard slot, and a diamond's for the function, at the latest block.
    assert.deepEqual(
        server.calls.filter((call) => call.method === 'eth_getStorageAt').map((call) => call.params),
        [
            [POOL.toLowerCase(), IMPLEMENTATION_SLOT, 'latest'],
            [POOL.toLowerCase(), facetSlot('0x617ba037'), 'latest'],
        ],
    );
    // The pool is no diamond, and nothing is said of one.
    assert.equal('facets' in sent(0), false);
    assert.deepEqual(sent(0).implementations, { [POOL.toLowerCase()]: REVIEWED });
    assert.equal(explained.verdict, 'ok');
    assert.equal(explained.summary.text, 'Supply 1 USDT to Aave for Your account (0xd8dA…6045)');
    assert.equal(explained.effects[0]?.type, 'transfer');
    // What the app's own file says of the call comes with it, folded: its claims, apart from what was checked.
    const folded = explained.sections.find((section) => section.kind.type === 'claims');
    assert.deepEqual([folded?.title.text, folded?.subtitle?.text, folded?.collapsed], ["The app's own description", 'Supply', true]);
    // Upgraded since the review.
    const upgraded = rowOf(await supply('0x1111111111111111111111111111111111111111'), 'explained');
    assert.deepEqual([upgraded.verdict, upgraded.findings[0]?.code], ['blocked', 'CONTRACT_UPGRADED_SINCE_REVIEW']);
    // Nothing in the slot: the member is not sent, and the engine refuses.
    const untold = rowOf(await supply(null), 'explained');
    assert.equal('implementations' in sent(2), false);
    assert.deepEqual([untold.verdict, untold.findings[0]?.code], ['blocked', 'CONTRACT_CODE_NOT_KNOWN']);
});

test("a function its app describes and no one reviewed is shown in the app's words, warned of and not blocked", async () => {
    const mine = ACCOUNT.toLowerCase();
    // setUserUseReserveAsCollateralOnBehalfOf(WBTC, true, the account) on Aave v3's pool: described by Aave's file, not reviewed.
    const data = `0x972b35fa${['2260fac5e5542a773aa44fbcfedf7c193bc2c599', '1', 'd8da6bf26964af9d7eed9e03e53415d37aa96045']
        .map((word) => word.padStart(64, '0'))
        .join('')}`;
    pointsTo(REVIEWED);
    const entry = await explainEvm(
        {
            ...PAGE,
            method: 'eth_sendTransaction',
            params: JSON.stringify([{ from: ACCOUNT, to: POOL, data }]),
            chainId: '0x1',
        },
        config(),
        { account: mine, others: [] },
        undefined,
        ['en'],
    );
    const row = rowOf(entry, 'explained');
    assert.equal(row.verdict, 'warning');
    assert.equal(row.summary.text, 'Manage collateral with Aave v3 Pool, as its app describes it');
    assert.deepEqual(
        row.findings.map((finding) => finding.code),
        ['APP_DESCRIPTION_NOT_CHECKED'],
    );
    // Nothing is said of what it does; the app's description is open, every value it names marked as its claim.
    assert.deepEqual(row.effects, []);
    const claims = row.sections.find((section) => section.kind.type === 'claims');
    assert.deepEqual([claims?.title.id, claims?.subtitle?.text, claims?.collapsed], ['evm-described-title', 'Manage collateral', false]);
    assert.deepEqual(
        claims?.fields.map((field) => [field.label.text, field.trust]),
        [
            ['For asset', 'claimed'],
            ['Use as collateral', 'claimed'],
            ['Debtor', 'claimed'],
        ],
    );
});

test('what the RPC says a transaction would do goes to the API beside it, and the row says that it ran', async () => {
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    const topic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, '0')}`;
    const transfer = {
        address: usdc,
        topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', topic(ACCOUNT), topic(POOL)],
        data: `0x${(5).toString(16).padStart(64, '0')}`,
    };
    const file = new URL('../../test/fixtures/deposit__usdc_into_kamino_lend.explanation.json', import.meta.url);
    server.answerApi({ ...JSON.parse(readFileSync(file, 'utf8')), chain: 'eip155:1' });
    const mine: EvmOwn = { account: ACCOUNT.toLowerCase(), others: [] };
    const row = async (settings: Partial<Settings> = {}, own = mine, data = '0xa9059cbb') => {
        const params = JSON.stringify([{ from: ACCOUNT, to: usdc, data }]);
        const payload = { ...PAGE, method: 'eth_sendTransaction', params, chainId: '0x1' };
        return rowOf(await explainEvm(payload, { ...config(), ...settings }, own), 'explained');
    };
    // A node without the method: explained all the same, and the row says why there is no preview.
    assert.match((await row()).simulation ?? '', /^not run \(.*does not exist/);
    assert.equal('simulation' in sent(0), false);
    server.ethSimulation({ status: '0x1', logs: [transfer] });
    const previewed = await row();
    assert.equal(previewed.simulation, '1 balance change(s), unverified');
    const simulation = { failure: null, changes: [{ token: usdc, delta: '-5' }], items: [], allowances: [], omitted: 0 };
    assert.deepEqual(sent(1).simulation, simulation);
    // It is saved with the request, which explains the same again.
    assert.deepEqual(JSON.parse(previewed.capture ?? '').simulation, simulation);
    server.ethSimulation({ status: '0x0', logs: [], error: { message: 'execution reverted' } });
    assert.equal((await row()).simulation, 'failed');
    assert.deepEqual(sent(2).simulation, { failure: 'execution reverted' });
    // A permission is counted beside the balances.
    const approval = {
        ...transfer,
        topics: ['0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925', ...transfer.topics.slice(1)],
    };
    server.ethSimulation({ status: '0x1', logs: [approval] });
    assert.equal((await row()).simulation, '1 change(s) to balances and permissions, unverified');
    // Where the API would refuse the whole for its length, the explanation goes without.
    const token = (at: number) => `0x${at.toString(16).padStart(40, '0')}`;
    server.ethSimulation({ status: '0x1', logs: Array.from({ length: 32 }, (_, at) => ({ ...transfer, address: token(at + 1) })) });
    const long = await row({}, mine, `0x${'00'.repeat(29_900)}`);
    assert.equal(long.simulation, '32 balance change(s), unverified');
    server.ethSimulation({
        status: '0x1',
        logs: Array.from({ length: 32 }, (_, at) => [
            { ...transfer, address: token(at + 1), data: `0x${'f'.repeat(64)}` },
            { ...approval, address: token(at + 1), data: `0x${'f'.repeat(64)}` },
        ]).flat(),
    });
    const longer = await row({}, mine, `0x${'00'.repeat(29_900)}`);
    assert.equal(longer.simulation, 'not run (the request is too long)');
    assert.equal('simulation' in sent(4), true);
    assert.equal('simulation' in sent(5), false);
    // Off in the settings: not asked.
    const asked = server.calls.filter((call) => call.method === 'eth_simulateV1').length;
    assert.equal((await row({ simulate: false })).simulation, null);
    // Nor for an account that is not yours, as the page says one while you only watch.
    assert.equal((await row({}, { account: null, others: [] })).simulation, null);
    assert.equal(server.calls.filter((call) => call.method === 'eth_simulateV1').length, asked);
});
