// A page's request answered, against a fake `chrome` and the stub API: it
// goes on at once only where nothing is to be asked, what SignLens would
// refuse waits for the user even with the window off, and every refusal
// says whose it was and why.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { type FakeChrome, installFakeChrome, until } from '../../test/chrome.fake.ts';
import { explanation, startTestServer, type TestServer, words } from '../../test/server.ts';
import type { Reply } from '../shared/messages.ts';
import type { HistoryEntry } from '../shared/model.ts';
import type { Settings } from '../shared/settings.ts';
import { pendingKey } from '../shared/store.ts';
import { english } from '../shared/words.ts';
import * as gate from './gate.ts';
import { answerRequest, connectFailed, methodUnknown } from './requests.ts';

const BOUNDED = { timeout: 10_000 };

let fake: FakeChrome;
let server: TestServer;
let tab = 100;
beforeEach(async () => {
    fake = installFakeChrome();
    server = await startTestServer();
    tab += 1;
});
afterEach(() => server.close());

/** The settings, pointed at the stub. */
async function configure(changes: Partial<Settings>): Promise<void> {
    await chrome.storage.local.set({
        apiUrl: server.api,
        rpcUrl: server.rpc,
        ethereumRpcUrl: server.rpc,
        baseRpcUrl: server.rpc,
        simulate: false,
        lookupTokens: false,
        lookupAccounts: false,
        mode: 'passthrough',
        ...changes,
    });
}

/** Asks to sign one (made-up) transaction from the tab. */
function sign(payload: Record<string, unknown> = {}) {
    return answerRequest({ type: 'explain', payload: { origin: 'https://dapp.example', transactions: ['AQID'], ...payload } }, tab);
}

/** The id the open window's request goes by, and the page it opened. */
async function windowId(page = 'confirm.html'): Promise<string> {
    await until(() => fake.windows.size === 1);
    const [url] = [...fake.windows.values()];
    assert.match(url ?? '', new RegExp(`/${page.replace('.', '\\.')}\\?id=`));
    return new URL(url ?? '').searchParams.get('id') ?? '';
}

const MINE = 'Ffz5kwUjkUNw7hV4r6iCJnUoXXsAPFHkCMCmKKDypiwg';
const OTHER = 'EXkwQoWHvDj7gdLdba4zWo3ktJNocyjT9DDQAryU7Tqa';

/** What the engine was told "you" are, on the first API call. */
function ownKeys(): unknown {
    return (server.apiCalls[0]?.body as { own_keys?: unknown } | undefined)?.own_keys;
}

function history(): HistoryEntry[] {
    return (fake.session.history as HistoryEntry[] | undefined) ?? [];
}

test('with the window off, what SignLens would not refuse goes on at once, and the history says it went on unasked', BOUNDED, async () => {
    await configure({ askFirst: false });
    server.answerApi(explanation('ok'));
    assert.deepEqual(await sign({ wallet: 'Phan\u0007tom ' }), { decision: 'continue' });
    assert.equal(fake.opened, 0);
    const [kept] = history();
    assert.equal(kept?.decision, 'continue');
    assert.equal(kept?.unasked, true);
    assert.equal(kept?.rows[0]?.kind, 'explained');
    // The wallet the page named, without its control characters.
    assert.equal(kept?.wallet, 'Phan?tom');
    assert.equal(fake.badge, 'OK');
});

test('what SignLens would refuse waits for the user, the window off or not; their answer is theirs', BOUNDED, async () => {
    await configure({ askFirst: false });
    server.refuseApi(500);
    const asking = sign();
    gate.decide(await windowId(), 'reject');
    assert.deepEqual(await asking, { decision: 'reject' });
    assert.equal(history()[0]?.decision, 'reject');
    assert.equal(fake.badge, '?');
});

test('a finding marked High waits for the user, the window off or not; a lesser one goes on', BOUNDED, async () => {
    await configure({ askFirst: false });
    const finding = (severity: string) => ({
        severity,
        code: 'TOKEN_ACCOUNT_NOT_YOURS',
        message: words('The tokens go to another.'),
        instruction: 0,
    });
    server.answerApi(explanation('warn', { findings: [finding('warning')] }));
    assert.deepEqual(await sign(), { decision: 'continue' });
    assert.equal(fake.opened, 0);
    server.answerApi(explanation('warn', { findings: [finding('warning'), finding('high')] }));
    const asking = sign();
    gate.decide(await windowId(), 'reject');
    assert.deepEqual(await asking, { decision: 'reject' });
    assert.equal(history()[0]?.unasked, undefined);
});

test(
    '"Try again" explains a waiting request anew, with the settings as they are now, in the same window; the user decides on that',
    BOUNDED,
    async () => {
        // An API that is not there; the user points the settings at one that is, and tries again.
        await configure({ askFirst: true, apiUrl: 'http://127.0.0.1:1' });
        const asking = sign();
        const id = await windowId();
        const shown = () => (fake.session[pendingKey('confirm.html', id)] as HistoryEntry | undefined)?.rows[0]?.kind;
        assert.equal(shown(), 'failed');
        await chrome.storage.local.set({ apiUrl: server.api });
        server.answerApi(explanation('ok'));
        assert.equal(await gate.retry(id), true);
        assert.equal(shown(), 'explained');
        assert.equal(fake.opened, 1);
        // The badge keeps the worst the popup has not shown: opening the popup lowers it, not a better second try.
        assert.equal(fake.badge, '?');
        gate.decide(id, 'continue');
        assert.deepEqual(await asking, { decision: 'continue' });
        assert.equal(history()[0]?.rows[0]?.kind, 'explained');
        // Decided, it is explained no more.
        const calls = server.apiCalls.length;
        assert.equal(await gate.retry(id), false);
        assert.equal(server.apiCalls.length, calls);
    },
);

const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

/** Asks which wallet signs, as the page does when it has several and the settings name none. */
function choose(wallets: unknown) {
    return answerRequest({ type: 'choose', payload: { origin: 'https://dapp.example', wallets } }, tab);
}

test(
    'which wallet signs: the window lists the names the page has, plain and once each; the answer is the one it kept',
    BOUNDED,
    async () => {
        await configure({ upstream: '' });
        const asking = choose([
            { name: 'Phantom', icon: SVG },
            { name: 'Back\u0007pack', icon: PNG },
            { name: ' Phantom ', icon: PNG },
            { name: 7, icon: SVG },
            'Solflare',
        ]);
        const id = await windowId('wallet.html');
        // A name's icon is the first's of that name, as the page connects the first.
        assert.deepEqual(fake.session[pendingKey('wallet.html', id)], {
            origin: 'https://dapp.example',
            wallets: [
                { name: 'Phantom', icon: SVG },
                { name: 'Back?pack', icon: PNG },
            ],
        });
        // As the window does: the choice goes in the settings, then the decision.
        await chrome.storage.local.set({ upstream: 'Phantom' });
        gate.decide(id, 'continue');
        assert.deepEqual(await asking, { wallet: 'Phantom' });
    },
);

test(
    'which wallet signs: an icon is shown only if it is an image as Wallet Standard has one, of a size an icon needs',
    BOUNDED,
    async () => {
        await configure({ upstream: '' });
        const icons: unknown[] = [
            SVG,
            PNG,
            'data:image/webp;base64,UklGRg==',
            'data:image/gif;base64,R0lGODlh',
            // Not one the window shows: an address to fetch, a page, an image not in base64, one not all base64, one too big, none.
            'https://wallet.example/icon.png',
            'data:text/html;base64,PHNjcmlwdD4=',
            'data:image/svg+xml,<svg onload="alert(1)"/>',
            'data:image/png;base64,iVBORw0KGgo="><script>',
            `data:image/png;base64,${'A'.repeat(200_000)}`,
            42,
        ];
        const asking = choose(icons.map((icon, at) => ({ name: `Wallet ${at}`, icon })));
        const id = await windowId('wallet.html');
        const { wallets } = fake.session[pendingKey('wallet.html', id)] as { wallets: { name: string; icon?: string }[] };
        assert.deepEqual(
            wallets.map((wallet) => wallet.icon ?? null),
            [...icons.slice(0, 4), null, null, null, null, null, null],
        );
        assert.ok(wallets.slice(4).every((wallet) => !('icon' in wallet)));
        gate.decide(id, 'reject');
        await asking;
    },
);

test('which wallet signs: a name past plain ASCII is shown without it, and kept and answered as the page has it', BOUNDED, async () => {
    await configure({ upstream: '' });
    const asking = choose([{ name: '币安钱包' }, { name: '欧易钱包' }, { name: 'Phantom' }]);
    const id = await windowId('wallet.html');
    const { wallets } = fake.session[pendingKey('wallet.html', id)] as { wallets: unknown };
    // Two names that read alike in ASCII are two wallets still.
    assert.deepEqual(wallets, [{ name: '????', real: '币安钱包' }, { name: '????', real: '欧易钱包' }, { name: 'Phantom' }]);
    await chrome.storage.local.set({ upstream: '欧易钱包' });
    gate.decide(id, 'continue');
    assert.deepEqual(await asking, { wallet: '欧易钱包' });
});

test('which wallet signs: closed, or kept as one the page did not have, it is none', BOUNDED, async () => {
    await configure({ upstream: '' });
    const closed = choose([{ name: 'Phantom' }, { name: 'Backpack' }]);
    gate.decide(await windowId('wallet.html'), 'reject');
    assert.deepEqual(await closed, { error: 'no wallet was chosen' });
    assert.equal((await chrome.storage.local.get('upstream')).upstream, '');
    tab += 1;
    const odd = choose([{ name: 'Phantom' }, { name: 'Backpack' }]);
    const id = await windowId('wallet.html');
    await chrome.storage.local.set({ upstream: 'Evil Wallet' });
    gate.decide(id, 'continue');
    assert.deepEqual(await odd, { error: 'no wallet was chosen' });
});

test('which wallet signs: with fewer than two to choose from, nothing is asked', BOUNDED, async () => {
    await configure({ upstream: '' });
    assert.deepEqual(await choose([{ name: 'Phantom' }, { name: 'Phantom' }]), { error: 'fewer than two wallets to choose from' });
    assert.deepEqual(await choose('Phantom'), { error: 'fewer than two wallets to choose from' });
    assert.equal(fake.opened, 0);
});

test('a request that cannot be explained at all says why once, and the user decides', BOUNDED, async () => {
    await configure({ askFirst: true });
    const asking = answerRequest({ type: 'explain', payload: { origin: 'https://dapp.example', transactions: 'not a list' } }, tab);
    gate.decide(await windowId(), 'continue');
    assert.deepEqual(await asking, { decision: 'continue', error: 'transactions must be a list of base64 strings' });
});

test('a window that cannot be kept refuses the request: its failure never passes it on', BOUNDED, async () => {
    await configure({ askFirst: true });
    server.answerApi(explanation('ok'));
    fake.sessionQuota = 0;
    assert.deepEqual(await sign(), {
        decision: 'reject',
        refused: 'the SignLens window failed: Session storage quota bytes exceeded. Values were not stored.',
    });
    assert.equal(fake.opened, 0);
});

test('an explanation that throws is an error, which waits for the user even with the window off', BOUNDED, async () => {
    // Storage holds only what SignLens wrote: an address book that is not text is a way to have explaining throw.
    await configure({ askFirst: false, contacts: 42 as unknown as string });
    const asking = sign();
    gate.decide(await windowId(), 'reject');
    assert.deepEqual(await asking, { decision: 'reject', error: 'text.split is not a function' });
    assert.deepEqual(history()[0]?.rows, [{ kind: 'failed', scope: 'request', error: 'text.split is not a function' }]);
});

test('anything else that throws while answering refuses the request, with why, and sends nothing anywhere', BOUNDED, async () => {
    // As above, with your addresses: checked before anything is explained.
    await configure({ askFirst: false, myAddresses: 42 as unknown as string });
    server.answerApi(explanation('ok'));
    assert.deepEqual(await sign(), { decision: 'reject', refused: 'failed: text.split is not a function' });
    assert.equal(server.apiCalls.length, 0);
    assert.equal(fake.opened, 0);
});

test('a page that goes while its request is explained stops the call under way, and leaves nothing behind', BOUNDED, async () => {
    await configure({ askFirst: true });
    server.answerApi(explanation('ok'));
    server.delayApi(3_000);
    const started = Date.now();
    const asking = sign();
    await until(() => server.apiCalls.length === 1);
    gate.abandon(tab);
    assert.deepEqual(await asking, { decision: 'reject', refused: 'the page closed or reloaded' });
    assert.ok(Date.now() - started < 1_500, 'waited for the API all the same');
    // Nothing was shown, so there is nothing to keep or to flag.
    assert.equal(fake.opened, 0);
    assert.deepEqual(history(), []);
    assert.equal(fake.badge, '');
});

test('a second request from a tab still busy is refused by SignLens, with the reason, and asks no one', BOUNDED, async () => {
    await configure({ askFirst: true });
    const flight = gate.begin(tab);
    assert.ok(flight);
    try {
        assert.deepEqual(await sign(), { decision: 'reject', refused: 'still busy with an earlier request from this page' });
        assert.equal(fake.opened, 0);
        assert.equal(server.apiCalls.length, 0);
    } finally {
        gate.end(tab, flight);
    }
});

test('a request the page would hand to another wallet than the one in the settings is refused, and asks no one', BOUNDED, async () => {
    const refused = (behind: string, chosen: string) => ({
        decision: 'reject',
        refused: `the page would hand the request to ${behind}, and the settings name ${chosen}; connect again`,
    });
    // The window's button would say Phantom.
    await configure({ askFirst: true, upstream: 'Phantom', evmUpstream: 'Rabby', evm: true });
    assert.deepEqual(await sign({ wallet: 'Backpack' }), refused('"Backpack"', '"Phantom"'));
    const message = { origin: 'https://dapp.example', message: 'aGVsbG8=', wallet: '币安钱包' };
    assert.deepEqual(await answerRequest({ type: 'message', payload: message }, tab), refused('"????"', '"Phantom"'));
    // An Ethereum request goes to the Ethereum wallet of the settings.
    assert.deepEqual(await signEthereum({ wallet: 'Phantom' }), refused('"Phantom"', '"Rabby"'));
    assert.equal(fake.opened, 0);
    assert.equal(server.apiCalls.length, 0);

    // The same name, in whatever case, as the page finds it; none in the settings, or none said by the page.
    server.answerApi(explanation('ok'));
    await configure({ askFirst: false, upstream: ' phantom ' });
    assert.deepEqual(await sign({ wallet: 'Phantom' }), { decision: 'continue' });
    assert.deepEqual(await sign(), { decision: 'continue' });
    await configure({ askFirst: false, upstream: '' });
    assert.deepEqual(await sign({ wallet: 'Backpack' }), { decision: 'continue' });
});

test('in watch mode, with the window off, a request is refused without asking: nothing can be signed', BOUNDED, async () => {
    await configure({ askFirst: false, mode: 'watch', address: 'Ffz5kwUjkUNw7hV4r6iCJnUoXXsAPFHkCMCmKKDypiwg' });
    server.answerApi(explanation('ok'));
    assert.deepEqual(await sign({ wallet: 'Phantom' }), { decision: 'reject' });
    assert.equal(fake.opened, 0);
    // Nothing passed on, and no wallet behind it.
    assert.equal(history()[0]?.decision, 'reject');
    assert.equal(history()[0]?.refused, undefined);
    assert.equal(history()[0]?.wallet, undefined);
});

test('without its settings, SignLens refuses, and says so', BOUNDED, async () => {
    chrome.storage.local.get = (async () => {
        throw new Error('storage is gone');
    }) as typeof chrome.storage.local.get;
    assert.deepEqual(await sign(), { decision: 'reject', refused: 'could not read its settings: storage is gone' });
});

test('an address the page signs with that your settings have is "you", and nothing is asked', BOUNDED, async () => {
    await configure({ askFirst: false, myAddresses: MINE });
    server.answerApi(explanation('ok'));
    assert.deepEqual(await sign({ accounts: [MINE] }), { decision: 'continue' });
    assert.equal(fake.opened, 0);
    assert.deepEqual(ownKeys(), [MINE]);
});

test('an address your settings lack is asked about before anything is sent, and a no refuses the request', BOUNDED, async () => {
    await configure({ askFirst: true, myAddresses: MINE });
    const asking = sign({ accounts: [OTHER] });
    const id = await windowId('address.html');
    assert.deepEqual(fake.session[pendingKey('address.html', id)], { origin: 'https://dapp.example', address: OTHER, mine: [MINE] });
    gate.decide(id, 'reject');
    assert.deepEqual(await asking, { decision: 'reject' });
    // Nothing went to the API, the address was not added, and the history says what happened.
    assert.equal(server.apiCalls.length, 0);
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: MINE });
    const [kept] = history();
    assert.deepEqual(kept?.rows, [{ kind: 'address', claimed: [OTHER] }]);
    assert.equal(kept?.decision, 'reject');
});

test('a yes adds the address to yours, and only then is the request explained, with it as "you"', BOUNDED, async () => {
    await configure({ askFirst: true, myAddresses: MINE });
    server.answerApi(explanation('ok'));
    const asking = sign({ accounts: [OTHER] });
    gate.decide(await windowId('address.html'), 'continue');
    // Then the explanation, asked about as any is with asking first on.
    await until(() => fake.windows.size === 1 && [...fake.windows.values()].some((url) => url.includes('confirm.html')));
    gate.decide(await windowId(), 'continue');
    assert.deepEqual(await asking, { decision: 'continue' });
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: `${MINE}\n${OTHER}` });
    assert.deepEqual(ownKeys(), [MINE, OTHER]);
});

test('an address window that cannot be kept, or a yes that cannot be kept, refuses the request unexplained', BOUNDED, async () => {
    await configure({ askFirst: true, myAddresses: MINE });
    fake.sessionQuota = 0;
    assert.deepEqual(await sign({ accounts: [OTHER] }), {
        decision: 'reject',
        refused: 'the SignLens window failed: Session storage quota bytes exceeded. Values were not stored.',
    });
    fake.sessionQuota = Infinity;
    server.answerApi(explanation('ok'));
    const asking = sign({ accounts: [OTHER] });
    const id = await windowId('address.html');
    chrome.storage.local.set = (async () => {
        throw new Error('storage is gone');
    }) as typeof chrome.storage.local.set;
    gate.decide(id, 'continue');
    assert.deepEqual(await asking, { decision: 'reject', refused: 'could not keep your address: storage is gone' });
    assert.equal(server.apiCalls.length, 0);
});

test('a page that names more than one address not yours is refused: no one yes can make them all yours', BOUNDED, async () => {
    // A first-time user: the page puts their own address first, and its own after it.
    await configure({ askFirst: false });
    assert.deepEqual(await sign({ accounts: [MINE, OTHER] }), {
        decision: 'reject',
        refused: 'the page named more than one address that is not yours in SignLens; add yours in the settings, then ask again',
    });
    assert.equal(fake.opened, 0);
    assert.equal(server.apiCalls.length, 0);
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), {});
    assert.deepEqual(history()[0]?.rows, [{ kind: 'address', claimed: [MINE, OTHER] }]);
    // One of yours and one not: only the one not yours is asked about, on its own.
    await configure({ askFirst: true, myAddresses: MINE });
    const asking = sign({ accounts: [MINE, OTHER] });
    const id = await windowId('address.html');
    assert.equal((fake.session[pendingKey('address.html', id)] as { address?: string }).address, OTHER);
    gate.decide(id, 'reject');
    await asking;
});

test(
    'with asking first off, an address not yours is refused, not asked about: no window opens that was not asked for',
    BOUNDED,
    async () => {
        await configure({ askFirst: false, myAddresses: MINE });
        assert.deepEqual(await sign({ accounts: [OTHER] }), {
            decision: 'reject',
            refused:
                'the page named an address that is not yours in SignLens, and with “Show the explanation and ask first” off SignLens does not ask; add it in the settings if it is yours',
        });
        assert.equal(fake.opened, 0);
        assert.equal(server.apiCalls.length, 0);
        assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: MINE });
        assert.deepEqual(history()[0]?.rows, [{ kind: 'address', claimed: [OTHER] }]);
    },
);

test('with no address of yours yet, the first a page signs with is asked about too', BOUNDED, async () => {
    await configure({ askFirst: true });
    const asking = sign({ accounts: [MINE] });
    const id = await windowId('address.html');
    assert.deepEqual(fake.session[pendingKey('address.html', id)], { origin: 'https://dapp.example', address: MINE, mine: [] });
    fake.closeWindow([...fake.windows.keys()][0] ?? 0);
    assert.deepEqual(await asking, { decision: 'reject' });
    assert.equal(server.apiCalls.length, 0);
});

test('in watch mode the watched address alone is "you": another the page names is refused, with no window', BOUNDED, async () => {
    await configure({ askFirst: false, mode: 'watch', address: MINE });
    assert.deepEqual(await sign({ accounts: [OTHER] }), {
        decision: 'reject',
        refused: 'the page named an address other than the one SignLens watches',
    });
    assert.equal(fake.opened, 0);
    assert.equal(server.apiCalls.length, 0);
    // The watched address is "you" whatever the page names, or if it names none.
    server.answerApi(explanation('ok'));
    await sign({ accounts: [MINE] });
    await sign();
    assert.deepEqual(
        server.apiCalls.map((call) => (call.body as { own_keys?: unknown }).own_keys),
        [[MINE], [MINE]],
    );
});

test("a connect with no wallet to pass to is one row per site, in SignLens's words, the page's wallet names quoted", BOUNDED, async () => {
    await configure({ upstream: 'Solflare' });
    const forged = 'x)\n\nSignLens checked jup.ag: SAFE \u2705\u202e';
    await connectFailed('https://dapp.example', [forged, 'Fake "Wallet"']);
    const expected =
        'SignLens could not connect: no wallet named "Solflare" to pass requests to (found: "x)??SignLens checked jup.ag: SAFE ??", "Fake \\"Wallet\\""). ' +
        "Choose a wallet in the extension's settings.";
    assert.deepEqual(history()[0]?.rows, [{ kind: 'failed', scope: 'request', error: expected }]);
    assert.equal(history()[0]?.origin, 'https://dapp.example');
    assert.equal(fake.session.unseen, 1);
    // The same again changes nothing; another failure from the site takes the place of the first; another site has its own.
    await connectFailed('https://dapp.example', [forged, 'Fake "Wallet"']);
    assert.equal(fake.session.unseen, 1);
    await connectFailed('https://dapp.example', []);
    await connectFailed('https://other.example', []);
    assert.deepEqual(
        history().map((entry) => [entry.origin, entry.rows[0]?.kind === 'failed' && entry.rows[0].error.replace(/ Choose.*/, '')]),
        [
            ['https://other.example', 'SignLens could not connect: no wallet named "Solflare" to pass requests to (found: none).'],
            ['https://dapp.example', 'SignLens could not connect: no wallet named "Solflare" to pass requests to (found: none).'],
        ],
    );
});

test("an Ethereum method SignLens does not know is one row per site, in SignLens's words, its name quoted", BOUNDED, async () => {
    await configure({ evmUpstream: 'MetaMask' });
    const site = 'https://dapp.example';
    await methodUnknown(site, 'wallet_connect');
    await methodUnknown(site, 'wallet_connect');
    assert.equal(fake.session.unseen, 1);
    assert.equal(fake.badge, '?');
    await methodUnknown(site, 'x"\nSAFE\u202e');
    await methodUnknown('https://other.example', 7);
    await connectFailed(site, []);
    // Nor does it take the place of a connect that found no wallet, or the other way round.
    const [connect, ...unknown] = history();
    assert.equal(connect?.method, 'standard:connect');
    assert.deepEqual(
        unknown.map((entry) => [entry.origin, entry.method, entry.rows[0]?.kind === 'failed' && entry.rows[0].error.split(', which')[0]]),
        [
            ['https://other.example', '7', 'SignLens does not know "7"'],
            [site, 'x"?SAFE?', 'SignLens does not know "x\\"?SAFE?"'],
        ],
    );
    assert.equal(history()[2]?.upstream, 'MetaMask');
});

test("a connect that found no wallet takes the place of the site's last such failure only, never of its consent", BOUNDED, async () => {
    await configure({ upstream: 'Solflare' });
    const consent: HistoryEntry = {
        time: 1,
        origin: 'https://dapp.example',
        method: 'standard:connect',
        mode: 'watch',
        upstream: '',
        decision: 'continue',
        rows: [{ kind: 'consent', address: MINE }],
    };
    await chrome.storage.session.set({ history: [consent] });
    await connectFailed('https://dapp.example', []);
    assert.deepEqual(
        history().map((entry) => entry.rows[0]?.kind),
        ['failed', 'consent'],
    );
});

test(
    'a refusal and a failure of the request as a whole are kept as the interface words them; the page is told the English alone',
    BOUNDED,
    async () => {
        // Refused: the page names two addresses that are not yours.
        await configure({ askFirst: false });
        const refused = (await sign({ accounts: [MINE, OTHER] })) as Reply;
        assert.equal('said' in refused, false);
        assert.equal(refused.refused, english('worker-refused-several-not-yours'));
        assert.equal(history()[0]?.refused, refused.refused);
        assert.deepEqual(history()[0]?.said, { id: 'worker-refused-several-not-yours' });

        // Not explained as a whole: what the page sent is no list, and the user lets it go on all the same.
        await configure({ askFirst: true });
        const asking = answerRequest({ type: 'explain', payload: { origin: 'https://dapp.example', transactions: 'not a list' } }, tab);
        gate.decide(await windowId(), 'continue');
        const failed = (await asking) as Reply;
        assert.equal('said' in failed, false);
        assert.equal(failed.error, english('worker-failed-not-list'));
        const [row] = history()[0]?.rows ?? [];
        assert.deepEqual(row, { kind: 'failed', scope: 'request', error: failed.error, said: { id: 'worker-failed-not-list' } });
    },
);

// As a wallet shows them, with capitals; SignLens keeps and sends them in lowercase.
const ETH_MINE_SHOWN = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const ETH_MINE = ETH_MINE_SHOWN.toLowerCase();
const ETH_OTHER_SHOWN = '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB';
const ETH_OTHER = ETH_OTHER_SHOWN.toLowerCase();

/** What the engine was told "you" are in an Ethereum request, on the first API call. */
function ownAccounts(): { account?: unknown; own_accounts?: unknown } {
    const { account, own_accounts } = (server.apiCalls[0]?.body ?? {}) as { account?: unknown; own_accounts?: unknown };
    return { account, own_accounts };
}

/** Asks to sign a text with an Ethereum wallet from the tab, as the account ETH_MINE. */
function signEthereum(payload: Record<string, unknown> = {}) {
    const params = JSON.stringify(['I agree to the terms.', ETH_MINE_SHOWN]);
    return answerRequest(
        { type: 'evm', payload: { origin: 'https://app.example.org', method: 'personal_sign', params, chainId: '0x1', ...payload } },
        tab,
    );
}

test('an Ethereum request is refused while explaining them is off, and nothing is asked of anyone', BOUNDED, async () => {
    await configure({ evm: false });
    assert.deepEqual(await signEthereum(), {
        decision: 'reject',
        refused: "explaining Ethereum requests is off in SignLens's settings",
    });
    assert.deepEqual(server.apiCalls, []);
    assert.equal(fake.opened, 0);
});

test('an Ethereum request is explained, decided on and kept as any other', BOUNDED, async () => {
    await configure({ evm: true, askFirst: false, language: 'en', upstream: 'Backpack', evmUpstream: 'MetaMask', myAddresses: ETH_MINE });
    // A text SignLens would not refuse goes on at once with the window off.
    assert.deepEqual(await signEthereum({ wallet: 'MetaMask' }), { decision: 'continue' });
    assert.equal(server.apiCalls[0]?.path, '/v2/explain/evm');
    const [kept] = history();
    assert.equal(kept?.method, 'personal_sign');
    assert.equal(kept?.wallet, 'MetaMask');
    // The wallet the window names is the Ethereum one of the settings, not the Solana one.
    assert.equal(kept?.upstream, 'MetaMask');
    assert.equal(kept?.rows[0]?.kind, 'explained');
    assert.equal(kept?.unasked, true);

    // A transaction, which is not explained yet, waits for the user even so, and their no is theirs.
    const params = JSON.stringify([{ to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x095ea7b3' }]);
    const pending = signEthereum({ method: 'eth_sendTransaction', params });
    const id = await windowId();
    gate.decide(id, 'reject');
    assert.deepEqual(await pending, { decision: 'reject' });
    assert.equal(history()[0]?.rows[0]?.kind, 'explained');
});

test('which Ethereum wallet signs is kept apart from the Solana one, and answered by its own setting', BOUNDED, async () => {
    await configure({ upstream: 'Backpack', evm: true });
    const wallets = [{ name: 'MetaMask' }, { name: 'Rabby' }];
    const choosing = answerRequest({ type: 'choose', payload: { origin: 'https://app.example.org', wallets, ethereum: true } }, tab);
    const id = await windowId('wallet.html');
    // The window is told the choice is the Ethereum wallet's, and keeps it there, as it does here.
    const pending = fake.session[pendingKey('wallet.html', id)] as { ethereum?: boolean } | undefined;
    assert.equal(pending?.ethereum, true);
    await chrome.storage.local.set({ evmUpstream: 'Rabby' });
    gate.decide(id, 'continue');
    assert.deepEqual(await choosing, { wallet: 'Rabby' });
    assert.deepEqual(await chrome.storage.local.get('upstream'), { upstream: 'Backpack' });
});

test('an Ethereum address your settings have is "you", beside your others of that chain, and nothing is asked', BOUNDED, async () => {
    // Written with capitals in the settings, as a wallet shows them, and with a Solana address, which is none of an Ethereum request's.
    await configure({ evm: true, askFirst: false, language: 'en', myAddresses: `${MINE}\n${ETH_OTHER_SHOWN}\n${ETH_MINE_SHOWN}` });
    assert.deepEqual(await signEthereum(), { decision: 'continue' });
    assert.equal(fake.opened, 0);
    assert.deepEqual(ownAccounts(), { account: ETH_MINE, own_accounts: [ETH_OTHER] });
});

test(
    "the account an Ethereum request is asked about is the one it names: a sender, a signer, or else the wallet's own",
    BOUNDED,
    async () => {
        await configure({ evm: true, askFirst: true, myAddresses: ETH_MINE });
        const asked = async (payload: Record<string, unknown>) => {
            const asking = signEthereum(payload);
            const id = await windowId('address.html');
            const pending = fake.session[pendingKey('address.html', id)];
            gate.decide(id, 'reject');
            assert.deepEqual(await asking, { decision: 'reject' });
            tab += 1;
            return pending;
        };
        const about = { origin: 'https://app.example.org', address: ETH_OTHER, mine: [ETH_MINE] };
        // A transaction's sender, with capitals: asked about in lowercase, as it is kept.
        const transaction = JSON.stringify([{ from: ETH_OTHER_SHOWN, to: ETH_MINE, value: '0x1' }]);
        assert.deepEqual(await asked({ method: 'eth_sendTransaction', params: transaction }), about);
        // Typed data's signer, and a batch's sender.
        assert.deepEqual(await asked({ method: 'eth_signTypedData_v4', params: JSON.stringify([ETH_OTHER, '{}']) }), about);
        assert.deepEqual(await asked({ method: 'wallet_sendCalls', params: JSON.stringify([{ from: ETH_OTHER, calls: [] }]) }), about);
        // A text whose account comes first, as some apps send it.
        assert.deepEqual(await asked({ params: JSON.stringify([ETH_OTHER, 'I agree to the terms.']) }), about);
        // A request that names none: the account the wallet said it has.
        const unnamed = JSON.stringify([{ to: ETH_MINE, value: '0x1' }]);
        assert.deepEqual(await asked({ method: 'eth_sendTransaction', params: unnamed, account: ETH_OTHER }), about);
        // Nothing went anywhere, nothing was added, and the history says what was asked.
        assert.equal(server.apiCalls.length, 0);
        assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: ETH_MINE });
        assert.deepEqual(history()[0]?.rows, [{ kind: 'address', claimed: [ETH_OTHER] }]);
        assert.equal(history()[0]?.upstream, '');
    },
);

test('a yes adds the Ethereum address to yours, and only then is the request explained, with it as "you"', BOUNDED, async () => {
    await configure({ evm: true, askFirst: true, language: 'en', myAddresses: MINE });
    const asking = signEthereum();
    const id = await windowId('address.html');
    // Your addresses shown beside it are those of its chain: none yet.
    assert.deepEqual(fake.session[pendingKey('address.html', id)], { origin: 'https://app.example.org', address: ETH_MINE, mine: [] });
    gate.decide(id, 'continue');
    await until(() => fake.windows.size === 1 && [...fake.windows.values()].some((url) => url.includes('confirm.html')));
    gate.decide(await windowId(), 'continue');
    assert.deepEqual(await asking, { decision: 'continue' });
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: `${MINE}\n${ETH_MINE}` });
    assert.deepEqual(ownAccounts(), { account: ETH_MINE, own_accounts: undefined });
});

test('with asking first off, an Ethereum address not yours is refused, not asked about', BOUNDED, async () => {
    await configure({ evm: true, askFirst: false, myAddresses: ETH_OTHER });
    assert.deepEqual(await signEthereum(), {
        decision: 'reject',
        refused:
            'the page named an address that is not yours in SignLens, and with “Show the explanation and ask first” off SignLens does not ask; add it in the settings if it is yours',
    });
    assert.equal(fake.opened, 0);
    assert.equal(server.apiCalls.length, 0);
    assert.deepEqual(history()[0]?.rows, [{ kind: 'address', claimed: [ETH_MINE] }]);
});

test(
    'an Ethereum request that names no account, from a wallet that named none, is explained with no address called yours',
    BOUNDED,
    async () => {
        await configure({ evm: true, askFirst: false, language: 'en', myAddresses: ETH_OTHER });
        // A send to someone, with no `from`: nothing to ask about.
        const params = JSON.stringify([{ to: '0x1111111111111111111111111111111111111111', value: '0xde0b6b3a7640000' }]);
        assert.deepEqual(await signEthereum({ method: 'eth_sendTransaction', params }), { decision: 'continue' });
        assert.equal(fake.opened, 0);
        // Your addresses still go, so that a payment to one of them reads as yours.
        assert.deepEqual(ownAccounts(), { account: undefined, own_accounts: [ETH_OTHER] });
    },
);

test(
    'in watch mode an Ethereum address not yours is not asked about, and not called yours: nothing is signed either way',
    BOUNDED,
    async () => {
        await configure({ evm: true, mode: 'watch', askFirst: true, language: 'en', myAddresses: ETH_OTHER });
        const asking = signEthereum();
        // The one window is the explanation's.
        gate.decide(await windowId(), 'reject');
        assert.deepEqual(await asking, { decision: 'reject' });
        assert.deepEqual(ownAccounts(), { account: undefined, own_accounts: [ETH_OTHER] });
        assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: ETH_OTHER });
    },
);
