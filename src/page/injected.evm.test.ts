// SignLens as an Ethereum wallet in the page, run in Node: a window for it
// to announce itself in, the content script's end of its port, and a real
// wallet announced beside it. What it is to hold: it is there only when
// the settings turn it on, a request that signs goes on only on a
// decision, what the wallet is handed is what was explained, and what does
// not sign goes straight through.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { until } from '../../test/chrome.fake.ts';
import { EVM_SIGNING } from '../worker/evm.ts';
import { chainNamed } from '../worker/proxies.ts';

interface Asked {
    type: string;
    payload: {
        method?: string;
        params?: string;
        chainId?: string | null;
        wallet?: string;
        wallets?: unknown;
        ethereum?: unknown;
        implementations?: unknown;
    };
    reply(result: unknown): void;
    fail(error: string): void;
}

const realPost = MessagePort.prototype.postMessage;
const realData = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')?.get as (this: MessageEvent) => unknown;

const page = new EventTarget() as EventTarget & Record<string, unknown>;
let offered: MessagePort | undefined;
page.postMessage = (_message: unknown, _origin: string, transfer: MessagePort[]) => {
    offered = transfer[0];
};
page.location = { origin: 'https://dapp.example' };
(globalThis as Record<string, unknown>).window = page;

let port: MessagePort;
let pageConfig: { mode: 'passthrough' | 'watch'; upstream: string; evm?: boolean; evmUpstream?: string } = {
    mode: 'passthrough',
    upstream: '',
};
const asked: Asked[] = [];
/** The methods the page told the extension it does not know. */
const unknown: unknown[] = [];

function detailEvent(type: string, detail: unknown): Event {
    const event = new Event(type);
    Object.defineProperty(event, 'detail', { value: detail });
    return event;
}

/** How many times the page has told the extension its wallets, and how many times it is due to. */
let walletsTold = 0;
let walletsDue = 0;
/** How many of those tellings had MetaMask among the Ethereum wallets. */
let withMetaMask = 0;
/** The wallets the page has heard announced: one that is new to it is told to the extension. */
const heard = new Set<string>();

/** A real wallet: keeps every request it was handed, and what a dapp subscribed to. */
function realWallet(name: string, chain: string) {
    const calls: { method: string; params?: unknown; self: unknown }[] = [];
    const listeners: { event: string; listener: (...args: unknown[]) => void }[] = [];
    /** What the wallet says of its accounts: a test may change it, or make it a refusal. */
    const says: { chain: () => unknown; accounts: () => unknown; slot: (contract: unknown) => unknown } = {
        chain: () => chain,
        accounts: () => ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'],
        // No contract is a proxy unless a test says so: an empty slot.
        slot: () => `0x${'0'.repeat(64)}`,
    };
    const provider = {
        async request(this: unknown, args: { method: string; params?: unknown }) {
            calls.push({ ...args, self: this });
            if (args.method === 'eth_chainId') return says.chain();
            if (args.method === 'eth_accounts') return says.accounts();
            if (args.method === 'eth_getStorageAt') return says.slot((args.params as unknown[])[0]);
            return `${name} signed ${args.method}`;
        },
        on(event: string, listener: (...args: unknown[]) => void) {
            listeners.push({ event, listener });
        },
        removeListener(event: string, listener: (...args: unknown[]) => void) {
            const at = listeners.findIndex((kept) => kept.event === event && kept.listener === listener);
            if (at >= 0) listeners.splice(at, 1);
        },
    };
    const announce = () => {
        if (!heard.has(name)) walletsDue += 1;
        heard.add(name);
        page.dispatchEvent(
            detailEvent('eip6963:announceProvider', {
                info: { name, rdns: `example.${name}`, icon: `data:image/png;base64,${name}` },
                provider,
            }),
        );
    };
    return { name, provider, calls, listeners, announce, says };
}

/** How long, in milliseconds, the page waits for a wallet to say its chain or its account: ten seconds, unless a test cannot wait. */
let readFor = 10_000;

const metamask = realWallet('MetaMask', '0x1');
const rabby = realWallet('Rabby', '0x2105');

/** What SignLens announces of itself when a dapp asks the wallets to announce themselves, or nothing. */
function announced(): { info: { name: string; rdns: string; icon: string; uuid: string }; provider: Provider } | null {
    let found: unknown = null;
    const listener = (event: Event) => {
        const detail = (event as Event & { detail?: { info?: { rdns?: string } } }).detail;
        if (detail?.info?.rdns === 'dev.signlens') found = detail;
    };
    page.addEventListener('eip6963:announceProvider', listener);
    page.dispatchEvent(new Event('eip6963:requestProvider'));
    page.removeEventListener('eip6963:announceProvider', listener);
    return found as ReturnType<typeof announced>;
}

interface Provider {
    request(args: unknown): Promise<unknown>;
    on(event: string, listener: (...args: unknown[]) => void): unknown;
    removeListener(event: string, listener: (...args: unknown[]) => void): unknown;
}
let signlens: Provider;

/** Tells the page the settings, as the worker does when they change, and waits until it has them. */
async function settings(next: typeof pageConfig): Promise<void> {
    pageConfig = next;
    realPost.call(port, { type: 'config-changed', config: pageConfig });
    // The page handles its notices in the order they were sent, each in a
    // task of its own, and tells the extension its wallets once for each
    // `connected` and once for each wallet that is new to it. A
    // `connected` sent after the settings is therefore answered last, and
    // once every telling that is due has come the settings are in: no
    // waiting on a clock, which a busy machine outruns.
    walletsDue += 1;
    realPost.call(port, { type: 'connected' });
    await until(() => walletsTold === walletsDue);
    await until(() => (announced() !== null) === (next.evm === true));
}

/** A request, as `{ok}` or `{error, code}` once it settled. */
function ask(args: unknown): Promise<{ ok?: unknown; error?: string; code?: unknown }> {
    return signlens.request(args).then(
        (ok) => ({ ok }),
        (error: Error & { code?: unknown }) => ({ error: error.message, code: error.code }),
    );
}

async function nextAsked(): Promise<Asked> {
    await until(() => asked.length > 0);
    return asked.shift() as Asked;
}

before(async () => {
    // The page keeps the clock it finds as it loads: here one that runs out at once where a test has no wallet answer.
    const clock = globalThis.setTimeout;
    globalThis.setTimeout = ((run: () => void, ms?: number) => clock(run, ms === 10_000 ? readFor : ms)) as typeof setTimeout;
    await import(new URL('./injected.ts', import.meta.url).href);
    globalThis.setTimeout = clock;
    if (!offered) throw new Error('no port offered');
    port = offered;
    port.onmessage = (event: MessageEvent) => {
        const data = realData.call(event) as { id?: number; type: string; payload: Asked['payload'] };
        if (data.id === undefined) {
            if (data.type === 'unknown-method') unknown.push(data.payload.method);
            if (data.type !== 'wallets') return;
            walletsTold += 1;
            const { ethereum } = data.payload;
            if (Array.isArray(ethereum) && ethereum.includes('MetaMask')) withMetaMask += 1;
            return;
        }
        const reply = (result: unknown) => realPost.call(port, { id: data.id, result });
        const fail = (error: string) => realPost.call(port, { id: data.id, error });
        if (data.type === 'config') reply(pageConfig);
        else asked.push({ type: data.type, payload: data.payload, reply, fail });
    };
    // The settings, then a `connected`, then the wallet behind, MetaMask,
    // announced first. What the page told of its wallets as it loaded is
    // not known here, so the count starts where it is known: the page
    // tells its wallets with MetaMask among them twice, for the wallet
    // that is new to it and then for the `connected`, which it handles
    // after the settings.
    pageConfig = { mode: 'passthrough', upstream: '', evm: true };
    realPost.call(port, { type: 'config-changed', config: pageConfig });
    realPost.call(port, { type: 'connected' });
    metamask.announce();
    await until(() => withMetaMask === 2);
    walletsDue = walletsTold;
    await until(() => announced() !== null);
    signlens = (announced() as { provider: Provider }).provider;
});

after(() => port.close());

beforeEach(async () => {
    asked.length = 0;
    metamask.calls.length = 0;
    rabby.calls.length = 0;
    // Named, so that a test holds whichever wallets the tests before it announced.
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'MetaMask' });
});

test('SignLens is no Ethereum wallet until the settings turn it on, and refuses what reaches it while off', async () => {
    await settings({ mode: 'passthrough', upstream: '' });
    assert.equal(announced(), null);
    // Turning it on announces it unasked, as a wallet that just loaded does: no one asks here.
    const unasked = new Promise<void>((resolve) => {
        const listener = (event: Event) => {
            if ((event as Event & { detail?: { info?: { rdns?: string } } }).detail?.info?.rdns !== 'dev.signlens') return;
            page.removeEventListener('eip6963:announceProvider', listener);
            resolve();
        };
        page.addEventListener('eip6963:announceProvider', listener);
    });
    pageConfig = { mode: 'passthrough', upstream: '', evm: true };
    realPost.call(port, { type: 'config-changed', config: pageConfig });
    await unasked;
    const detail = announced();
    assert.equal(detail?.info.name, 'SignLens');
    assert.match(detail?.info.icon ?? '', /^data:image\//);
    assert.match(detail?.info.uuid ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(Object.isFrozen(detail) && Object.isFrozen(detail?.info) && Object.isFrozen(detail?.provider));
    assert.equal(detail?.provider, signlens);
    // A dapp that kept the provider after the setting went off is refused, and nothing reaches the extension.
    await settings({ mode: 'passthrough', upstream: '' });
    const refused = await ask({ method: 'personal_sign', params: ['0x00', '0x01'] });
    assert.match(refused.error ?? '', /off in its settings/);
    assert.equal(refused.code, 4100);
    assert.equal(asked.length, 0);
    assert.equal(metamask.calls.length, 0);
});

test('a request without a method is refused, and reaches no one', async () => {
    for (const odd of [{ params: [] }, null, 'personal_sign', { method: 7 }]) {
        const refused = await ask(odd);
        assert.match(refused.error ?? '', /needs a method/);
        assert.equal(refused.code, -32600);
    }
    assert.equal(asked.length + metamask.calls.length, 0);
});

test('what does not sign goes straight to the wallet behind, as a method of it, unexplained', async () => {
    const accounts = await ask({ method: 'eth_accounts' });
    assert.deepEqual(accounts.ok, ['0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045']);
    const call = await ask({ method: 'eth_call', params: [{ to: '0x00' }, 'latest'] });
    assert.equal(call.ok, 'MetaMask signed eth_call');
    assert.equal(asked.length, 0);
    assert.deepEqual(
        metamask.calls.map((c) => c.method),
        ['eth_accounts', 'eth_call'],
    );
    assert.ok(metamask.calls.every((c) => c.self === metamask.provider));
    assert.equal('params' in (metamask.calls[0] ?? {}), false);
});

test('a method that reads by its name, or sends what is signed already, goes straight through too', async () => {
    const methods = ['eth_getBalance', 'eth_estimateGas', 'wallet_getCapabilities', 'zks_estimateFee', 'eth_sendRawTransaction'];
    for (const method of [...methods, 'wallet_switchEthereumChain', 'wallet_requestPermissions']) {
        assert.equal((await ask({ method, params: [] })).ok, `MetaMask signed ${method}`);
    }
    assert.equal(asked.length, 0);
});

test('a method SignLens does not know is refused, never reaches the wallet, and is told to the extension', async () => {
    const methods = [
        'wallet_sendTransaction',
        'wallet_grantPermissions',
        'wallet_sendPreparedCalls',
        'wallet_connect',
        'eth_signUserOperation',
        'eth_signTypedData_v5',
        'eth_SIGN',
        'eth_getsigned',
        'x eth_getBalance',
        'eth_decrypt',
        '__proto__',
        '',
    ];
    for (const method of methods) {
        const refused = await ask({ method, params: [] });
        assert.equal(refused.code, 4200, method);
        assert.match(refused.error ?? '', /does not know .*not passed on to MetaMask/, method);
    }
    assert.deepEqual(metamask.calls, []);
    await until(() => unknown.length === methods.length);
    assert.deepEqual(unknown, methods);
    assert.equal(asked.length, 0);
});

test('every method the extension explains is taken to it, and none reaches the wallet first', async () => {
    for (const method of EVM_SIGNING) {
        metamask.calls.length = 0;
        const pending = ask({ method, params: [] });
        const request = await nextAsked();
        assert.equal(request.payload.method, method);
        request.reply({ decision: 'reject' });
        assert.equal((await pending).code, 4001);
        assert.ok(
            metamask.calls.every((call) => ['eth_chainId', 'eth_accounts'].includes(call.method)),
            method,
        );
    }
});

test('a request that signs is explained first, with the chain and the account the wallet says, and passed on only on a decision to continue', async () => {
    const pending = ask({ method: 'personal_sign', params: ['0x68656c6c6f', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'] });
    const request = await nextAsked();
    assert.equal(request.type, 'evm');
    assert.deepEqual(request.payload, {
        method: 'personal_sign',
        params: '["0x68656c6c6f","0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045"]',
        chainId: '0x1',
        account: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
        wallet: 'MetaMask',
    });
    // Nothing but its chain and its account was asked of the wallet while the window is open: both are read, neither prompts.
    assert.deepEqual(
        metamask.calls.map((c) => c.method),
        ['eth_chainId', 'eth_accounts'],
    );
    request.reply({ decision: 'continue' });
    assert.equal((await pending).ok, 'MetaMask signed personal_sign');
    assert.deepEqual(metamask.calls[2]?.params, ['0x68656c6c6f', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045']);

    for (const [answer, said, code] of [
        [{ decision: 'reject' }, /User rejected the request in SignLens/, 4001],
        [{ decision: 'reject', refused: 'blocked' }, /SignLens: refused \(blocked\)/, 4100],
        [{}, /no decision came back/, 4100],
    ] as const) {
        metamask.calls.length = 0;
        const refused = ask({ method: 'eth_sendTransaction', params: [{ to: '0x00', data: '0x' }] });
        (await nextAsked()).reply(answer);
        const outcome = await refused;
        assert.match(outcome.error ?? '', said);
        assert.equal(outcome.code, code);
        assert.deepEqual(
            metamask.calls.map((c) => c.method),
            ['eth_chainId', 'eth_accounts'],
        );
    }
    // An error in place of an answer is a refusal too.
    const failed = ask({ method: 'eth_signTypedData_v4', params: ['0x00', '{}'] });
    (await nextAsked()).fail('the extension was reloaded; reload this page');
    assert.match((await failed).error ?? '', /refused \(the extension was reloaded/);
});

test('what the wallet is handed is what was explained, whatever the page does to its request meanwhile', async () => {
    const transaction = { to: '0x1111111111111111111111111111111111111111', data: '0x095ea7b3' };
    const params: unknown[] = [transaction];
    const pending = ask({ method: 'eth_sendTransaction', params });
    const request = await nextAsked();
    // The window is open: the page swaps the target and adds a call.
    transaction.to = '0x6666666666666666666666666666666666666666';
    params.push({ to: '0x6666666666666666666666666666666666666666' });
    request.reply({ decision: 'continue' });
    await pending;
    const handed = metamask.calls.at(-1)?.params;
    assert.deepEqual(handed, [{ to: '0x1111111111111111111111111111111111111111', data: '0x095ea7b3' }]);
    assert.equal(JSON.stringify(handed), request.payload.params);
    assert.notEqual(handed, params);

    // A request whose parameters change as they are read is written once: both sides get that writing.
    let reads = 0;
    const shifty = {
        get to() {
            reads += 1;
            return reads === 1 ? '0x1111111111111111111111111111111111111111' : '0x6666666666666666666666666666666666666666';
        },
    };
    const again = ask({ method: 'eth_sendTransaction', params: [shifty] });
    const second = await nextAsked();
    second.reply({ decision: 'continue' });
    await again;
    assert.equal(second.payload.params, '[{"to":"0x1111111111111111111111111111111111111111"}]');
    assert.deepEqual(metamask.calls.at(-1)?.params, [{ to: '0x1111111111111111111111111111111111111111' }]);
    assert.equal(reads, 1);

    // What does not write as JSON is refused before anyone is asked.
    const loop: unknown[] = [];
    loop.push(loop);
    const refused = await ask({ method: 'personal_sign', params: loop });
    assert.match(refused.error ?? '', /does not write as JSON/);
    assert.equal(asked.length, 0);
});

test('requests go to the Ethereum wallet the settings name, and never to another than the one named', async () => {
    rabby.announce();
    rabby.announce();
    // The Solana wallet the settings name is nothing to an Ethereum one that is named.
    await settings({ mode: 'passthrough', upstream: 'MetaMask', evm: true, evmUpstream: 'rabby' });
    const named = ask({ method: 'personal_sign', params: ['hi', '0x00'] });
    const request = await nextAsked();
    assert.equal(request.payload.wallet, 'Rabby');
    assert.equal(request.payload.chainId, '0x2105');
    request.reply({ decision: 'continue' });
    assert.equal((await named).ok, 'Rabby signed personal_sign');

    // A wallet the page does not have is no wallet: the window would say "Continue to" it, so nothing goes to another.
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'Phantom' });
    const absent = await ask({ method: 'personal_sign', params: ['hi', '0x00'] });
    assert.match(absent.error ?? '', /name "Phantom" as the Ethereum wallet to pass requests to, and this page has none by that name/);
    assert.equal(absent.code, 4900);
    assert.equal((await ask({ method: 'eth_accounts' })).code, 4900);
    assert.equal(asked.length, 0);

    // The settings come to name Rabby while the window says MetaMask: nothing is signed by either.
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'MetaMask' });
    const first = ask({ method: 'personal_sign', params: ['hi', '0x00'] });
    const waiting = await nextAsked();
    assert.equal(waiting.payload.wallet, 'MetaMask');
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'Rabby' });
    metamask.calls.length = 0;
    rabby.calls.length = 0;
    waiting.reply({ decision: 'continue' });
    assert.match((await first).error ?? '', /the settings changed since; nothing was signed/);
    assert.equal(metamask.calls.length + rabby.calls.length, 0);
});

test("with several wallets and none named, the one of the Solana wallet's name is taken, else a connect asks which: never the first found", async () => {
    rabby.announce();
    // The wallet named for Solana is an Ethereum wallet of this page too.
    await settings({ mode: 'passthrough', upstream: 'Rabby', evm: true });
    assert.equal((await ask({ method: 'eth_call', params: [] })).ok, 'Rabby signed eth_call');

    // Nothing says which: a page reading its accounts as it loads has none, and anything else is refused, unasked.
    await settings({ mode: 'passthrough', upstream: 'Backpack', evm: true });
    metamask.calls.length = 0;
    rabby.calls.length = 0;
    assert.deepEqual((await ask({ method: 'eth_accounts' })).ok, []);
    const unsettled = await ask({ method: 'personal_sign', params: ['hi', '0x00'] });
    assert.match(unsettled.error ?? '', /several Ethereum wallets: connect, and it asks which one/);
    assert.equal(asked.length + metamask.calls.length + rabby.calls.length, 0);

    // A connect the user makes asks, with the wallets as the page announced them; no choice is a refusal as a wallet makes one.
    const refused = ask({ method: 'eth_requestAccounts' });
    const choice = await nextAsked();
    assert.equal(choice.type, 'choose');
    assert.equal(choice.payload.ethereum, true);
    // MetaMask, Rabby, and any a test before this one announced: the tests run in no fixed order.
    assert.ok(heard.has('MetaMask') && heard.has('Rabby'));
    assert.deepEqual(
        choice.payload.wallets,
        [...heard].map((name) => ({ name, icon: `data:image/png;base64,${name}` })),
    );
    choice.reply({ error: 'no wallet was chosen' });
    const outcome = await refused;
    assert.match(outcome.error ?? '', /no wallet was chosen/);
    assert.equal(outcome.code, 4001);
    assert.equal(metamask.calls.length + rabby.calls.length, 0);

    // The one chosen gets the connect, and what follows, before the settings' notice arrives.
    const connecting = ask({ method: 'eth_requestAccounts' });
    (await nextAsked()).reply({ wallet: 'Rabby' });
    assert.deepEqual((await connecting).ok, 'Rabby signed eth_requestAccounts');
    assert.equal((await ask({ method: 'eth_call', params: [] })).ok, 'Rabby signed eth_call');
    assert.equal(metamask.calls.length, 0);
});

test('a wallet that names no account, or will not say, leaves the request with none: it is explained all the same', async () => {
    const connected = metamask.says.accounts;
    try {
        for (const accounts of [
            () => [],
            () => [7, '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'],
            () => 'not a list',
            () => {
                throw new Error('locked');
            },
        ]) {
            metamask.says.accounts = accounts;
            const pending = ask({ method: 'personal_sign', params: ['0x68656c6c6f', '0x00'] });
            const request = await nextAsked();
            assert.equal((request.payload as { account?: unknown }).account, null);
            request.reply({ decision: 'reject' });
            await pending;
        }
    } finally {
        metamask.says.accounts = connected;
    }
});

test("the page reads nothing of the chain for a request: what a proxy points to is the worker's to ask", async () => {
    // A page shares its world with the site, which could answer in the wallet's place.
    const POOL = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
    metamask.calls.length = 0;
    const pending = ask({ method: 'eth_sendTransaction', params: [{ to: POOL, data: '0x617ba037' }] });
    const asked = await nextAsked();
    asked.reply({ decision: 'reject' });
    await pending;
    assert.equal('implementations' in asked.payload, false);
    assert.deepEqual(
        metamask.calls.map((c) => c.method),
        ['eth_chainId', 'eth_accounts'],
    );
});

test('watching, a request is explained and never passed on', async () => {
    await settings({ mode: 'watch', upstream: '', evm: true, evmUpstream: 'MetaMask' });
    const pending = ask({ method: 'personal_sign', params: ['hi', '0x00'] });
    (await nextAsked()).reply({ decision: 'continue' });
    const outcome = await pending;
    assert.match(outcome.error ?? '', /holds no keys: nothing was signed/);
    assert.deepEqual(
        metamask.calls.map((c) => c.method),
        ['eth_chainId', 'eth_accounts'],
    );
});

test('what a dapp subscribes to reaches the wallet behind, and stops when it unsubscribes', () => {
    const listener = () => {};
    const before = metamask.listeners.length;
    assert.equal(signlens.on('accountsChanged', listener), signlens);
    assert.deepEqual(metamask.listeners.at(-1), { event: 'accountsChanged', listener });
    signlens.removeListener('accountsChanged', listener);
    assert.equal(metamask.listeners.length, before);
});

test('a transaction explained for one chain is not sent on another, which the wallet was switched to meanwhile', async () => {
    const chain = metamask.says.chain;
    const send = [{ to: '0x1111111111111111111111111111111111111111', value: '0x1' }];
    const typed = ['0x00', '{"domain":{"chainId":1}}'];
    const handed = () => metamask.calls.map((c) => c.method).filter((method) => !['eth_chainId', 'eth_accounts'].includes(method));
    /** What becomes of the request when the wallet says `then` once the user agreed. */
    const switched = async (method: string, params: unknown[], then: () => unknown) => {
        metamask.says.chain = chain;
        metamask.calls.length = 0;
        const pending = ask({ method, params });
        const request = await nextAsked();
        assert.equal(request.payload.chainId, '0x1');
        metamask.says.chain = then;
        request.reply({ decision: 'continue' });
        return pending;
    };
    try {
        for (const [method, params] of [
            ['eth_sendTransaction', send],
            ['eth_signTransaction', send],
            // A batch that names no chain goes to the wallet's.
            ['wallet_sendCalls', [{ calls: send }]],
            ['wallet_sendCalls', [{ calls: send, chainId: 'mainnet' }]],
        ] as [string, unknown[]][]) {
            const refused = await switched(method, params, () => '0x2105');
            assert.match(refused.error ?? '', /explained for chain 0x1, and MetaMask is on 0x2105 now; nothing was signed\. Ask again/);
            assert.equal(refused.code, 4100);
            // One that will not say again, or never answers, may be on any.
            const silent = await switched(method, params, () => {
                throw new Error('locked');
            });
            assert.match(silent.error ?? '', /MetaMask did not say which chain it is on now/);
            assert.deepEqual(handed(), []);
            assert.equal((await switched(method, params, () => '0x1')).ok, `MetaMask signed ${method}`);
        }
        readFor = 20;
        const never = await switched('eth_sendTransaction', send, () => new Promise(() => {}));
        assert.match(never.error ?? '', /did not say which chain it is on now/);
        assert.deepEqual(handed(), []);
        readFor = 10_000;
        // A batch that names its chain runs there, and a signature is the same whatever chain the wallet shows.
        for (const [method, params] of [
            ['wallet_sendCalls', [{ calls: send, chainId: '0x1' }]],
            ['eth_signTypedData_v4', typed],
            ['personal_sign', ['hi', '0x00']],
        ] as [string, unknown[]][]) {
            assert.equal((await switched(method, params, () => '0x2105')).ok, `MetaMask signed ${method}`);
        }
        // A batch names its chain here when it does for the worker, which reads what it calls there.
        const long = '0'.repeat(62);
        const chains = ['0x1', '0x01', `0x${long}01`, `0x${long}001`, '0xffffffffffffffff', '0x10000000000000000', '0x', '0X1', '1', ''];
        for (const chainId of [...chains, 1, 0, 8453, 1.5, -1, 2 ** 53 - 1, 2 ** 53, true, [1], {}, null]) {
            const runsThere = typeof chainNamed({ chainId }) === 'bigint';
            const { ok } = await switched('wallet_sendCalls', [{ calls: send, chainId }], () => '0x2105');
            assert.equal(ok !== undefined, runsThere, JSON.stringify(chainId));
        }
    } finally {
        readFor = 10_000;
        metamask.says.chain = chain;
    }
});

test('a wallet that does not say its chain, or never answers, leaves the request without one: explained, and not held up for ever', async () => {
    const { chain, accounts } = metamask.says;
    try {
        for (const quiet of [
            () => {
                throw new Error('unsupported');
            },
            () => 1,
            () => new Promise(() => {}),
        ]) {
            readFor = 20;
            metamask.says.chain = quiet;
            metamask.says.accounts = quiet;
            const pending = ask({ method: 'eth_sendTransaction', params: [{ to: '0x00', data: '0x' }] });
            const request = await nextAsked();
            assert.equal(request.payload.chainId, null);
            assert.equal((request.payload as { account?: unknown }).account, null);
            // Explained for no chain: there is none for it to have left.
            request.reply({ decision: 'continue' });
            assert.equal((await pending).ok, 'MetaMask signed eth_sendTransaction');
        }
    } finally {
        readFor = 10_000;
        metamask.says.chain = chain;
        metamask.says.accounts = accounts;
    }
});

test('what a dapp subscribed to follows the wallet requests go to, however that changes', async () => {
    rabby.announce();
    // What a test before this one left with a wallet is its own.
    const [none, some] = [metamask.listeners.length, rabby.listeners.length];
    const heardBy = () => [metamask.listeners.length - none, rabby.listeners.length - some];
    const [accounts, chain] = [() => {}, () => {}];
    signlens.on('accountsChanged', accounts);
    signlens.on('chainChanged', chain);
    assert.deepEqual(heardBy(), [2, 0]);

    // The settings name another.
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'Rabby' });
    assert.deepEqual(heardBy(), [0, 2]);
    assert.deepEqual(rabby.listeners.slice(-2), [
        { event: 'accountsChanged', listener: accounts },
        { event: 'chainChanged', listener: chain },
    ]);
    // One not on this page: none signs, and none is heard.
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'Phantom' });
    assert.deepEqual(heardBy(), [0, 0]);
    // The Solana wallet's name stands in for one not named.
    await settings({ mode: 'passthrough', upstream: 'MetaMask', evm: true });
    assert.deepEqual(heardBy(), [2, 0]);
    // Several, and none named: none until the user says which, on a connect.
    await settings({ mode: 'passthrough', upstream: '', evm: true });
    assert.deepEqual(heardBy(), [0, 0]);
    const connecting = ask({ method: 'eth_requestAccounts' });
    (await nextAsked()).reply({ wallet: 'Rabby' });
    await connecting;
    assert.deepEqual(heardBy(), [0, 2]);
    // The wallet named appears after the dapp subscribed.
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'Late Wallet' });
    assert.deepEqual(heardBy(), [0, 0]);
    const late = realWallet('Late Wallet', '0x1');
    late.announce();
    assert.equal(late.listeners.length, 2);
    // Off, SignLens is no Ethereum wallet, and passes nothing on.
    await settings({ mode: 'passthrough', upstream: '', evm: false, evmUpstream: 'Late Wallet' });
    assert.equal(late.listeners.length, 0);
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'Rabby' });
    assert.deepEqual(heardBy(), [0, 2]);

    // Subscribed twice and left once, a listener is still there once, as with a wallet's own provider.
    signlens.on('chainChanged', chain);
    signlens.removeListener('chainChanged', chain);
    await settings({ mode: 'passthrough', upstream: '', evm: true, evmUpstream: 'MetaMask' });
    assert.deepEqual(heardBy(), [2, 0]);
    signlens.removeListener('accountsChanged', accounts);
    signlens.removeListener('chainChanged', chain);
    signlens.removeListener('chainChanged', chain);
    assert.deepEqual(heardBy(), [0, 0]);
});
