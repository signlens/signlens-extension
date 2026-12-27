// Runs in the page itself: registers "SignLens" as a Wallet Standard
// wallet, so every dapp lists it next to the real ones. It holds no keys.
// What a dapp asks it to sign goes to the extension, which explains it and
// shows the explanation; then the request is refused (watch mode) or, once
// the user agrees, handed to a real wallet (pass-through mode). A classic
// script in the page's main world: no imports.
//
// It shares that world with the page, which may replace any built-in,
// before a call or during one. Against that it holds two things:
// - The bytes. What is explained and what the wallet is handed are the
//   same copies, made when the dapp asked (`snapshot`) through built-ins
//   taken before any page script ran (below): nothing the page does after
//   the call changes the bytes between the explanation and the wallet.
// - The port. The channel to the extension is a MessagePort kept in this
//   closure and offered to the content script once, before any page
//   listener exists (`offer`). It is used only through the built-ins taken
//   at start-up, and no page code runs while its message event is the
//   current one (`port.onmessage`), so `window.event` does not reach it.
// It does not hold the rest: a page that replaces what this script uses
// at run time (Map, Promise, setTimeout, the array methods) can tamper
// with the answers to its own requests, and so skip the window. That
// gains it nothing it could not get by asking the real wallet directly,
// which asks the user all the same.

(() => {
    const NAME = 'SignLens';
    const CHANNEL: SignLensPage.Offer['channel'] = 'signlens';
    const REQUEST_TIMEOUT_MS = 30_000;
    // A request that waits for the user's decision in the SignLens window;
    // past this it is refused, not passed on.
    const DECISION_TIMEOUT_MS = 10 * 60_000;
    // Taken before any page script runs: the port, the copies of the bytes
    // and their encoding are only ever touched through these.
    const post = MessagePort.prototype.postMessage;
    const apply = Reflect.apply;
    const defineProperty = Reflect.defineProperty;
    const create = Object.create;
    const freeze = Object.freeze;
    const hasOwn = Object.hasOwn;
    const ByteArray = Uint8Array;
    const fromCharCode = String.fromCharCode;
    const encodeBase64 = btoa;
    const schedule = setTimeout;
    const toJson = JSON.stringify;
    const fromJson = JSON.parse;
    // These getters read internal slots, so they answer for a real typed
    // array or message event only, whatever an object claims to be.
    const TYPED_ARRAY = Object.getPrototypeOf(Uint8Array.prototype) as object;
    const typedArrayName = Object.getOwnPropertyDescriptor(TYPED_ARRAY, Symbol.toStringTag)?.get;
    const typedArrayLength = Object.getOwnPropertyDescriptor(TYPED_ARRAY, 'length')?.get;
    const messageData = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data')?.get;
    const CHAINS = Object.freeze(['solana:mainnet', 'solana:devnet', 'solana:testnet', 'solana:localnet']);
    const CONNECT = 'standard:connect';
    const DISCONNECT = 'standard:disconnect';
    const EVENTS = 'standard:events';
    const SIGN_TRANSACTION = 'solana:signTransaction';
    const SIGN_AND_SEND_TRANSACTION = 'solana:signAndSendTransaction';
    const SIGN_MESSAGE = 'solana:signMessage';
    const ICON =
        'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PGcgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMDBkNGZmIiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwb2x5Z29uIHBvaW50cz0iMjYsOCA0MS42LDE3IDQxLjYsMzUgMjYsNDQgMTAuNCwzNSAxMC40LDE3IiBzdHJva2Utd2lkdGg9IjUuNSIvPjxwYXRoIGQ9Ik0zOCAzOCA1NSA1NSIgc3Ryb2tlLXdpZHRoPSI1LjUiLz48cGF0aCBkPSJNNDUgNDUgNDAgNTBNNTEgNTEgNDYgNTYiIHN0cm9rZS13aWR0aD0iNC41Ii8+PC9nPjxwb2x5Z29uIHBvaW50cz0iMjYsMTYgMzQuNywyMSAyNiwyNiAxNy4zLDIxIiBmaWxsPSIjZmZmZmZmIi8+PHBvbHlnb24gcG9pbnRzPSIxNy4zLDIxIDI2LDI2IDI2LDM2IDE3LjMsMzEiIGZpbGw9IiNkYmVhZmUiLz48cG9seWdvbiBwb2ludHM9IjI2LDI2IDM0LjcsMjEgMzQuNywzMSAyNiwzNiIgZmlsbD0iIzkzYzVmZCIvPjwvc3ZnPg==';

    // ---- Wallet Standard, the little of it this file needs ----

    interface WalletAccount {
        readonly address: string;
        readonly publicKey: Uint8Array;
        readonly chains: readonly string[];
        readonly features: readonly string[];
        readonly label?: string;
    }

    type Feature = Record<string, unknown> & { version: string };

    interface Wallet {
        readonly version: string;
        readonly name: string;
        readonly icon: string;
        readonly chains: readonly string[];
        readonly features: Readonly<Record<string, Feature | undefined>>;
        readonly accounts: readonly WalletAccount[];
    }

    interface WalletsApi {
        register(...wallets: Wallet[]): () => void;
    }

    interface ConnectFeature extends Feature {
        connect(input?: unknown): Promise<{ accounts: readonly WalletAccount[] }>;
    }

    interface DisconnectFeature extends Feature {
        disconnect(): Promise<void>;
    }

    interface EventsFeature extends Feature {
        on(event: string, listener: (properties: { accounts?: readonly WalletAccount[] }) => void): () => void;
    }

    /** What a change event tells a dapp: what changed of the accounts and the features. */
    type ChangeListener = (properties: { accounts?: readonly WalletAccount[]; features?: Wallet['features'] }) => void;

    /** A transaction version a dapp may build for: legacy, or a versioned message's number. */
    type TransactionVersion = 'legacy' | 0 | 1;

    /** The versions each way to sign lists. */
    interface Versions {
        readonly sign: readonly TransactionVersion[];
        readonly send: readonly TransactionVersion[];
    }

    interface SignInput {
        account?: WalletAccount;
        transaction?: Uint8Array;
        message?: Uint8Array;
        chain?: unknown;
        options?: unknown;
    }

    type SignFunction = (...inputs: SignInput[]) => Promise<unknown>;

    // ---- The extension, reached through the content script ----
    //
    // One MessageChannel: this side keeps one port in its closure and
    // offers the other to the content script in a single window message,
    // which that script consumes before any page listener runs. From then
    // on nothing on the window is listened to. What this holds, and what
    // not, is in the header.

    interface Waiting {
        resolve: (value: unknown) => void;
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    }

    interface PortMessage {
        id?: number;
        type?: string;
        config?: unknown;
        result?: unknown;
        error?: string;
    }

    /**
     * What `askExtension` makes of the extension's answer: whether the request goes
     * on, and if not, who stopped it: the user ('rejected', with where the
     * explanation is or why there is none), or SignLens ('refused', with
     * why). One line for the dapp, without a prefix: `finish` adds it.
     */
    type Shown = { passOn: true } | { passOn: false; by: 'user' | 'signlens'; why: string };

    /** `object[key]` when it is the object's own: a page cannot answer for a missing key through the prototypes it can change. */
    function own(object: unknown, key: string): unknown {
        return typeof object === 'object' && object !== null && hasOwn(object, key) ? (object as Record<string, unknown>)[key] : undefined;
    }

    /**
     * Sets `key` of `object` as its own property, past any setter a page put
     * on a prototype. The descriptor has no prototype of its own: one
     * inheriting from Object.prototype would also read a `get` or `set` the
     * page put there, and defineProperty refuses a value with an accessor,
     * so the page could make every request fail.
     */
    function put(object: object, key: PropertyKey, value: unknown): void {
        const descriptor = create(null) as PropertyDescriptor;
        descriptor.value = value;
        descriptor.writable = true;
        descriptor.enumerable = true;
        descriptor.configurable = true;
        if (!defineProperty(object, key, descriptor)) throw new Error(`${NAME}: could not keep a copy of the request`);
    }

    /** Appends `value` to `list` as its own element, past any setter a page put on the array prototype. */
    function append<T>(list: T[], value: T): void {
        put(list, list.length, value);
    }

    let nextId = 0;
    const pending = new Map<number, Waiting>();
    const channel = new MessageChannel();
    const port = channel.port1;

    // While this listener runs, `window.event` is the port's message event,
    // and its target this port; so is it in the microtasks run as the
    // listener returns. Whatever an answer settles runs the page's code (a
    // dapp's change listener, its code after an `await`), so the listener
    // only takes the data, through what was captured, and an answer is
    // handled in a task of its own, where there is no event to read.
    port.onmessage = (event: MessageEvent<PortMessage>) => {
        if (messageData === undefined) return;
        const data: unknown = apply(messageData, event, []);
        schedule(() => receive(data), 0);
    };

    /** An answer or a notice from the extension. */
    function receive(data: unknown): void {
        // A notice, by its type; else an answer, by its id.
        const type = own(data, 'type') as SignLensPage.Notice['type'] | undefined;
        if (type === 'connected') {
            announceWallets();
            return;
        }
        if (type === 'config-changed') {
            const next = own(data, 'config');
            const read = readConfig(next);
            if (read) applyConfig(read);
            void recheck();
            return;
        }
        const id = own(data, 'id');
        if (typeof id !== 'number') return;
        const waiting = pending.get(id);
        if (!waiting) return;
        pending.delete(id);
        clearTimeout(waiting.timer);
        const error = own(data, 'error');
        if (error === undefined) waiting.resolve(own(data, 'result'));
        else waiting.reject(new Error(String(error)));
    }

    /**
     * Offers the other port to the content script. Both scripts run at
     * document_start, before any page script, and a posted message is
     * dispatched only after that, so the content script's listener is in
     * place by then whatever the order, and no page listener exists yet to
     * see the offer; the content script stops its propagation besides.
     * The transfer can happen once.
     */
    function offer(): void {
        window.postMessage({ channel: CHANNEL, to: 'extension', type: 'port' } satisfies SignLensPage.Offer, window.location.origin, [
            channel.port2,
        ]);
    }

    /** Tells the extension something it does not answer: the wallets found here, a failed connect. */
    function notify(type: string, payload?: unknown): void {
        apply(post, port, [{ type, payload }]);
    }

    function request(type: string, payload?: unknown): Promise<unknown> {
        return new Promise((resolve, reject) => {
            nextId += 1;
            const id = nextId;
            const timeout = type === 'config' ? REQUEST_TIMEOUT_MS : DECISION_TIMEOUT_MS;
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(
                    new Error(
                        type === 'config'
                            ? 'the extension did not answer; reload the page'
                            : `no decision within ${DECISION_TIMEOUT_MS / 60_000} minutes`,
                    ),
                );
            }, timeout);
            pending.set(id, { resolve, reject, timer });
            apply(post, port, [{ id, type, payload }]);
        });
    }

    offer();

    // ---- State ----

    // What the extension tells every page: never the watched address, which a site gets only once allowed (`askToWatch`).
    let config: SignLensPage.Config = { mode: 'passthrough', upstream: '', evm: false, evmUpstream: '' };
    let accounts: readonly WalletAccount[] = Object.freeze([]);
    // null until connected; then the mode, and for pass-through the wallet behind it.
    let session: { mode: 'watch' } | { mode: 'passthrough'; upstream: Wallet; stopWatching: (() => void) | undefined } | null = null;
    const changeListeners = new Set<ChangeListener>();
    // Every other Wallet Standard wallet in the page.
    const otherWallets = new Set<Wallet>();

    /** An EIP-1193 provider, the little of it this file calls. */
    interface EthereumProvider {
        request(args: { method: string; params?: unknown }): Promise<unknown>;
        on?(event: string, listener: (...args: unknown[]) => void): unknown;
        removeListener?(event: string, listener: (...args: unknown[]) => void): unknown;
    }

    /** An Ethereum wallet the page announced: its name, its icon if it gave one, and its provider. */
    interface EthereumWallet {
        name: string;
        icon: string;
        provider: EthereumProvider;
    }

    // The Ethereum wallets the page announced, by name, the first of a name kept: as the Solana ones are.
    const evmWallets: EthereumWallet[] = [];
    // What the dapp subscribed to on SignLens's provider, and the wallet those subscriptions are with (`evmFollow`).
    const evmListeners: { event: string; listener: (...args: unknown[]) => void }[] = [];
    let evmFollowed: EthereumWallet | null = null;
    // (Declared here, with the rest of the state: a wallet that registers while this script starts is told of both kinds.)

    // The transaction versions a dapp is told each way to sign takes. It
    // builds for them (jup.ag builds v1 only for a wallet that lists it),
    // and the bytes go on unchanged, so SignLens lists only what the
    // extension reads and the wallet behind it takes (`listedBy`).
    // Before a session: legacy and v0, which every wallet took before v1
    // (SIMD-0385) went live.
    const BEFORE_V1: readonly TransactionVersion[] = freeze<TransactionVersion[]>(['legacy', 0]);
    // What the extension reads (shared/transaction.ts): the most it lists.
    const READ: readonly TransactionVersion[] = freeze<TransactionVersion[]>(['legacy', 0, 1]);
    const NO_SESSION: Versions = freeze({ sign: BEFORE_V1, send: BEFORE_V1 });
    // Watching, nothing is signed: all the extension reads.
    const WATCHING: Versions = freeze({ sign: READ, send: READ });
    let versions = NO_SESSION;

    /**
     * Takes up the session's accounts, the versions each way to sign
     * lists, or both, and tells the dapp in one change event: the accounts
     * whenever given, the features only when the versions differ.
     */
    function update(next: { accounts?: readonly WalletAccount[]; versions?: Versions }): void {
        const given = next.accounts;
        if (given !== undefined) accounts = Object.freeze([...given]);
        const listed = next.versions !== undefined && !sameVersions(next.versions, versions) ? next.versions : undefined;
        if (listed !== undefined) {
            versions = listed;
            features = walletFeatures(listed);
        }
        if (given === undefined && listed === undefined) return;
        for (const listener of changeListeners) {
            try {
                listener(given === undefined ? { features } : listed === undefined ? { accounts } : { accounts, features });
            } catch (error) {
                console.error(error);
            }
        }
    }

    function sameVersions(a: Versions, b: Versions): boolean {
        const same = (x: readonly TransactionVersion[], y: readonly TransactionVersion[]) =>
            x.length === y.length && x.every((version, i) => version === y[i]);
        return same(a.sign, b.sign) && same(a.send, b.send);
    }

    /**
     * The versions each way to sign lists in pass-through: of those the
     * extension reads, the ones `upstream` lists for the same way, in one
     * order. A way it does not have, or a list that is not one, leaves
     * legacy and v0, as SignLens listed before it asked.
     */
    function listedBy(upstream: Wallet): Versions {
        const takes = (method: string): readonly TransactionVersion[] => {
            let listed: unknown;
            try {
                listed = upstream.features?.[method]?.supportedTransactionVersions;
            } catch {
                return BEFORE_V1;
            }
            if (!Array.isArray(listed)) return BEFORE_V1;
            return freeze(READ.filter((version) => listed.includes(version)));
        };
        return freeze({ sign: takes(SIGN_TRANSACTION), send: takes(SIGN_AND_SEND_TRANSACTION) });
    }

    function watchAccount(address: string, publicKey: readonly number[]): WalletAccount {
        return Object.freeze({
            address,
            publicKey: new Uint8Array(publicKey),
            chains: CHAINS,
            features: Object.freeze([SIGN_TRANSACTION, SIGN_AND_SEND_TRANSACTION, SIGN_MESSAGE]),
            label: 'Watch-only',
        });
    }

    function endSession(): void {
        if (session?.mode === 'passthrough') session.stopWatching?.();
        session = null;
        update({ accounts: [], versions: NO_SESSION });
    }

    /** The settings the extension answered with, or `null` for anything else (it answers `null` when it cannot read them). */
    function readConfig(value: unknown): SignLensPage.Config | null {
        const mode = own(value, 'mode');
        const upstream = own(value, 'upstream');
        // An extension from before the setting says nothing of it: off.
        const evm = own(value, 'evm') === true;
        const named = own(value, 'evmUpstream');
        const evmUpstream = typeof named === 'string' ? named : '';
        return (mode === 'passthrough' || mode === 'watch') && typeof upstream === 'string' ? { mode, upstream, evm, evmUpstream } : null;
    }

    /** Whether `wallet` is the one the settings name to pass requests to; with none named, any is. */
    function chosen(wallet: Wallet): boolean {
        const wanted = config.upstream.trim().toLowerCase();
        return !wanted || (typeof wallet.name === 'string' && wallet.name.toLowerCase() === wanted);
    }

    /** Whether the settings still have requests go to `upstream`, or, for `null`, nowhere (watch-only): they may change while a connect waits. */
    function stillSet(upstream: Wallet | null): boolean {
        return upstream === null ? config.mode === 'watch' : config.mode === 'passthrough' && chosen(upstream);
    }

    function applyConfig(next: SignLensPage.Config): void {
        const announce = next.evm && !config.evm;
        config = next;
        evmFollow();
        // Standing before Ethereum wallets was turned on, or is on as the page loads: say so to the dapp.
        if (announce) announceEvm();
        // The dapp connected to a different kind of wallet, or to another
        // wallet than the window would name; make it reconnect.
        if (session && (session.mode !== config.mode || (session.mode === 'passthrough' && !chosen(session.upstream)))) endSession();
    }

    /**
     * The watched account, from the extension: it answers once the user has
     * allowed this site to see the address, asking them first unless
     * `silent`. `null` for a silent ask that nothing allowed; a refusal
     * with its reason is thrown.
     */
    async function askToWatch(silent: boolean): Promise<WalletAccount | null> {
        const answer = await request('connect', { silent });
        const address = own(answer, 'address');
        const publicKey = own(answer, 'publicKey');
        if (own(answer, 'approved') === true && typeof address === 'string' && Array.isArray(publicKey)) {
            return watchAccount(address, publicKey as number[]);
        }
        const error = own(answer, 'error');
        if (typeof error === 'string') throw new Error(`${NAME}: ${error}`);
        return null;
    }

    /** A watch session lasts while the site may see the address: asked again, without a window, when the settings change. */
    async function recheck(): Promise<void> {
        if (session?.mode !== 'watch') return;
        const account = await askToWatch(true).catch(() => null);
        if (session?.mode !== 'watch') return;
        if (!account) endSession();
        else if (account.address !== accounts[0]?.address) update({ accounts: [account] });
    }

    /**
     * The wallet requests are passed to in pass-through mode: the one the
     * settings name; with none named, the user's choice, asked in a window of
     * the extension's when the page has several and the connect is the
     * user's (`silent` is a dapp reconnecting as it loads, which opens no
     * window), else the first found. Another SignLens (the store's beside a
     * developer's copy) is never one: the two would pass requests to each
     * other.
     */
    async function upstreamWallet(silent: boolean): Promise<Wallet> {
        const usable = [...otherWallets].filter(
            (wallet) =>
                typeof wallet.name === 'string' &&
                wallet.name !== NAME &&
                wallet.features?.[CONNECT] &&
                (wallet.features[SIGN_TRANSACTION] || wallet.features[SIGN_AND_SEND_TRANSACTION]),
        );
        const distinct = [...new Set(usable.map((wallet) => wallet.name))];
        if (!config.upstream.trim() && distinct.length > 1 && !silent) {
            // Each with the icon of the first of its name, the one a choice connects; one that is not text goes as none.
            const wallets = distinct.map((name) => {
                const icon = usable.find((wallet) => wallet.name === name)?.icon;
                return { name, icon: typeof icon === 'string' ? icon : '' };
            });
            const answer = await request('choose', { wallets });
            const name = own(answer, 'wallet');
            const error = own(answer, 'error');
            // The first of that name: a page cannot put its own ahead of the wallet it imitates.
            const picked = typeof name === 'string' ? usable.find((wallet) => wallet.name === name) : undefined;
            if (picked) return picked;
            throw new Error(`${NAME}: ${typeof error === 'string' ? error : 'no wallet was chosen'}`);
        }
        const found = usable.find(chosen);
        if (found) return found;
        const names = usable.map((wallet) => wallet.name);
        const wanted = config.upstream.trim();
        const message = `no wallet${wanted ? ` named "${wanted}"` : ''} to pass requests to (found: ${names.join(', ') || 'none'})`;
        notify('connect-failed', { wallets: names });
        throw new Error(`${NAME}: ${message}`);
    }

    // ---- The extension ----

    /** A copy of `value`, which must be a real Uint8Array, made from its internal slots rather than anything a page can override. */
    function copyBytes(value: unknown, what: string): Uint8Array {
        if (typedArrayName === undefined || apply(typedArrayName, value, []) !== 'Uint8Array') {
            throw new Error(`${NAME}: the ${what} must be a Uint8Array`);
        }
        return new ByteArray(value as Uint8Array);
    }

    /** The base64 of `bytes`, one of this file's own copies. */
    function toBase64(bytes: Uint8Array): string {
        if (typedArrayLength === undefined) throw new Error(`${NAME}: cannot read the bytes`);
        const length = apply(typedArrayLength, bytes, []) as number;
        let binary = '';
        for (let i = 0; i < length; i += 1) binary += fromCharCode(bytes[i] as number);
        return encodeBase64(binary);
    }

    /**
     * The inputs as this wallet keeps them: each field read once and the
     * bytes copied out of the page's array, in fresh frozen objects. What is
     * explained is encoded from these copies and what is passed on is these
     * same copies, so nothing the page does after the call (writing into its
     * array, a getter that answers differently the second time, replacing a
     * built-in) changes the bytes between the explanation and the wallet.
     */
    function snapshot(inputs: SignInput[], field: 'transaction' | 'message'): SignInput[] {
        const copies: SignInput[] = [];
        for (let i = 0; i < inputs.length; i += 1) {
            const input: unknown = inputs[i];
            if (typeof input !== 'object' || input === null) throw new Error(`${NAME}: each input must be an object`);
            const given = input as SignInput;
            // An ordinary object, as a wallet expects one (it may call its
            // methods), with every field its own, as no prototype can fake.
            const copy: SignInput = {};
            put(copy, field, copyBytes(given[field], field));
            const account = given.account;
            if (account !== undefined) put(copy, 'account', account);
            if (field === 'transaction') {
                const chain = given.chain;
                const options = given.options;
                if (chain !== undefined) put(copy, 'chain', chain);
                if (options !== undefined) put(copy, 'options', options);
            }
            append(copies, freeze(copy));
        }
        return copies;
    }

    /** The addresses of `list`, for the explanation to call "you". */
    function addresses(list: readonly WalletAccount[]): string[] {
        const out: string[] = [];
        for (let i = 0; i < list.length; i += 1) {
            const address = list[i]?.address;
            if (typeof address === 'string') append(out, address);
        }
        return out;
    }

    /**
     * Sends what was asked to the extension, which explains it, shows the
     * explanation and waits for the user's decision when the window is on.
     * The request goes on only on a decision to continue: the user's, or,
     * with the window off, the extension's word that nothing stopped it.
     * Anything else (no answer, a reload, the clock, an answer without a
     * decision) is a refusal: the request is never passed on unexplained.
     * The answer never says what the explanation found, since that depends
     * on the user's address book; it stays in the extension.
     */
    async function askExtension(type: 'explain' | 'message' | 'evm', method: string, payload: Record<string, unknown>): Promise<Shown> {
        let answer: unknown;
        try {
            answer = await request(type, { method, ...payload });
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.warn(`[${NAME}] ${method}: refused, ${reason}`);
            return { passOn: false, by: 'signlens', why: reason };
        }
        const decision = own(answer, 'decision');
        const refused = own(answer, 'refused');
        const error = own(answer, 'error');
        if (typeof error === 'string') console.warn(`[${NAME}] ${method}: ${error}`);
        if (decision === 'continue') return { passOn: true };
        if (decision !== 'reject') return { passOn: false, by: 'signlens', why: 'no decision came back' };
        if (typeof refused === 'string') return { passOn: false, by: 'signlens', why: refused };
        const why =
            typeof error === 'string'
                ? `SignLens could not explain it: ${error}`
                : `The ${type === 'message' ? 'message' : 'request'} is in the SignLens popup.`;
        return { passOn: false, by: 'user', why };
    }

    /** Whether `a` and `b` hold the same addresses, in the same order. */
    function sameAddresses(a: readonly WalletAccount[], b: readonly WalletAccount[]): boolean {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i += 1) if (a[i]?.address !== b[i]?.address) return false;
        return true;
    }

    /**
     * The accounts of the wallet behind SignLens, asked for again, silently,
     * if it dropped its connection to the page since (see the change
     * listener in `connect`). Asked just before it is handed a request: a
     * site that disconnects the wallet whenever it connects (jup.ag with
     * Backpack) gets no turn in between. A wallet that will not reconnect
     * without asking the user has left: the session ends, and the dapp is
     * told to connect again.
     */
    async function reconnected(upstream: Wallet): Promise<readonly WalletAccount[]> {
        if (upstream.accounts.length > 0) return upstream.accounts;
        let granted: readonly WalletAccount[] = [];
        try {
            granted = (await (upstream.features[CONNECT] as ConnectFeature).connect({ silent: true })).accounts;
        } catch {
            granted = [];
        }
        if (granted.length > 0) return granted;
        if (session?.mode === 'passthrough' && session.upstream === upstream) endSession();
        throw new Error(`${NAME}: ${upstream.name} is no longer connected to this site; connect again`);
    }

    /**
     * `copies` with each input's account replaced by the wallet's own
     * account of that address. A wallet may compare the account it is
     * handed with its own, and one that dropped its connection and took it
     * up again holds a new object, where the dapp still has the one it was
     * given. The bytes are the same copies; an address the wallet does not
     * hold is left for it to refuse.
     */
    function withAccounts(copies: SignInput[], current: readonly WalletAccount[], field: 'transaction' | 'message'): SignInput[] {
        const out: SignInput[] = [];
        for (let i = 0; i < copies.length; i += 1) {
            const copy = copies[i] as SignInput;
            const given = copy.account;
            let match: WalletAccount | undefined;
            for (let j = 0; given !== undefined && j < current.length; j += 1) {
                if (current[j]?.address === given.address) match = current[j];
            }
            if (given === undefined || match === undefined || match === given) {
                append(out, copy);
                continue;
            }
            const next: SignInput = {};
            put(next, field, copy[field]);
            put(next, 'account', match);
            if (hasOwn(copy, 'chain')) put(next, 'chain', copy.chain);
            if (hasOwn(copy, 'options')) put(next, 'options', copy.options);
            append(out, freeze(next));
        }
        return out;
    }

    /**
     * The user's refusal as a wallet makes one, so a dapp tells it from a
     * failure: EIP-1193's code 4001, which Solana wallets keep, and "User
     * rejected" in the message, which is what many dapps look for.
     */
    function rejection(why: string): Error {
        const error = new Error(`User rejected the request in ${NAME}. ${why}`);
        put(error, 'code', 4001);
        return error;
    }

    /**
     * Hands the copies to the real wallet, or refuses them, saying once who
     * refused and why. `behind` is the wallet the window named, the
     * session's when the request was made: it goes to that one or none.
     */
    async function finish(method: string, name: string, copies: SignInput[], shown: Shown, behind: Wallet | null): Promise<unknown> {
        if (session?.mode === 'watch') {
            const why = shown.passOn ? '' : shown.by === 'signlens' ? ` Refused by SignLens (${shown.why}).` : ` ${shown.why}`;
            throw new Error(`${NAME} holds no keys: nothing was signed.${why}`);
        }
        if (!shown.passOn) throw shown.by === 'signlens' ? new Error(`${NAME}: refused (${shown.why}).`) : rejection(shown.why);
        // The dapp disconnected, or the settings changed, while the window was open.
        if (!session) throw new Error(`${NAME}: disconnected while the request waited; nothing was signed. Connect again.`);
        // A session taken up since with another wallet (the settings naming
        // it, the dapp connecting again) is not the one the user agreed to.
        if (session.upstream !== behind) {
            const was = behind === null ? 'the request was made watch-only' : `the request was for ${behind.name}`;
            throw new Error(
                `${NAME}: ${was}, and ${session.upstream.name} is the wallet behind SignLens now; nothing was signed. Ask again.`,
            );
        }
        const upstream = session.upstream;
        const current = await reconnected(upstream);
        const feature = upstream.features[method];
        const sign = feature?.[name];
        if (typeof sign !== 'function') throw new Error(`${NAME}: ${upstream.name} does not support ${method}`);
        const field = method === SIGN_MESSAGE ? 'message' : 'transaction';
        return apply(sign, feature, withAccounts(copies, current, field)) as Promise<unknown>;
    }

    /** The wallet a request made now goes to on Continue: the session's, `null` watching. */
    function walletBehind(): Wallet | null {
        return session?.mode === 'passthrough' ? session.upstream : null;
    }

    /** `behind`, the wallet a request goes to on Continue, by the name it registered with, for the window to say so. */
    function handedTo(behind: Wallet | null): { wallet?: string } {
        return behind !== null && typeof behind.name === 'string' ? { wallet: behind.name } : {};
    }

    /**
     * The addresses a request is signed with, as the dapp names one for each
     * input, or the session's when it names none. The page's word: the
     * extension checks them against the addresses you gave it (requests.ts).
     */
    function signedWith(copies: SignInput[]): string[] {
        const out: string[] = [];
        for (let i = 0; i < copies.length; i += 1) {
            const address = copies[i]?.account?.address;
            if (typeof address === 'string') append(out, address);
        }
        return out.length > 0 ? out : addresses(accounts);
    }

    function transactionFeature(method: string, name: string): SignFunction {
        return async (...inputs) => {
            if (!session) throw new Error(`${NAME}: not connected; connect first`);
            const behind = walletBehind();
            const copies = snapshot(inputs, 'transaction');
            const transactions: string[] = [];
            const chains: (string | null)[] = [];
            for (let i = 0; i < copies.length; i += 1) {
                const copy = copies[i] as SignInput;
                append(transactions, toBase64(copy.transaction as Uint8Array));
                append(chains, typeof copy.chain === 'string' ? copy.chain : null);
            }
            const shown = await askExtension('explain', method, {
                accounts: signedWith(copies),
                transactions,
                chains,
                ...handedTo(behind),
            });
            return finish(method, name, copies, shown, behind);
        };
    }

    const signMessage: SignFunction = async (...inputs) => {
        if (!session) throw new Error(`${NAME}: not connected; connect first`);
        const behind = walletBehind();
        const copies = snapshot(inputs, 'message');
        let shown: Shown = { passOn: false, by: 'signlens', why: 'nothing to sign' };
        for (let i = 0; i < copies.length; i += 1) {
            const copy = copies[i] as SignInput;
            shown = await askExtension('message', SIGN_MESSAGE, {
                message: toBase64(copy.message as Uint8Array),
                ...handedTo(behind),
            });
            if (!shown.passOn) break;
        }
        return finish(SIGN_MESSAGE, 'signMessage', copies, shown, behind);
    };

    // ---- The wallet ----

    async function connect(input?: unknown): Promise<{ accounts: readonly WalletAccount[] }> {
        const settings = readConfig(await request('config'));
        if (!settings) throw new Error(`${NAME}: the extension did not answer with its settings; reload the page`);
        applyConfig(settings);
        if (config.mode === 'passthrough') {
            const upstream = await upstreamWallet(own(input, 'silent') === true);
            const granted = await (upstream.features[CONNECT] as ConnectFeature).connect(input);
            // The settings may have changed while it connected (a wallet may
            // wait on the user, or on being unlocked): one they no longer
            // name does not take the session from the one they do.
            if (!stillSet(upstream)) throw new Error(`${NAME}: the settings changed while ${upstream.name} was connecting; connect again`);
            if (session?.mode === 'passthrough') session.stopWatching?.();
            const stopWatching = (upstream.features[EVENTS] as EventsFeature | undefined)?.on('change', (properties) => {
                if (session?.mode !== 'passthrough' || session.upstream !== upstream) return;
                // What it takes may change too (an update that brings v1):
                // read again whatever the event names, told only if it differs.
                const listed = listedBy(upstream);
                // The wallet behind dropping its connection to the page is
                // not the user leaving SignLens: a site may disconnect a
                // wallet it does not see in use (jup.ag does Backpack's
                // whenever another wallet is connected), and a wallet may
                // drop and take it up again by itself. The session stays,
                // and the wallet is asked again when a request needs it
                // (`reconnected`). The same addresses, perhaps as new
                // objects, are nothing for the dapp either.
                const given = properties.accounts;
                const moved = given !== undefined && given.length > 0 && !sameAddresses(given, accounts);
                update(moved ? { accounts: given, versions: listed } : { versions: listed });
            });
            session = { mode: 'passthrough', upstream, stopWatching };
            update({ accounts: granted.accounts, versions: listedBy(upstream) });
        } else {
            // No wallet behind SignLens asks the user here, so SignLens does: a
            // silent connect (a dapp reconnecting as it loads) gets the address
            // only where it was allowed before, and never an error.
            const silent = own(input, 'silent') === true;
            const account = silent ? await askToWatch(true).catch(() => null) : await askToWatch(false);
            if (!account) {
                if (session?.mode === 'watch') endSession();
                return { accounts: [] };
            }
            // Likewise, the settings may have left watch-only mode while the user was asked.
            if (!stillSet(null)) throw new Error(`${NAME}: the settings changed while connecting; connect again`);
            if (session?.mode === 'passthrough') session.stopWatching?.();
            session = { mode: 'watch' };
            update({ accounts: [account], versions: WATCHING });
        }
        return { accounts };
    }

    async function disconnect(): Promise<void> {
        const upstream = session?.mode === 'passthrough' ? session.upstream : null;
        endSession();
        await (upstream?.features[DISCONNECT] as DisconnectFeature | undefined)?.disconnect();
    }

    const connectFeature = Object.freeze({ version: '1.0.0', connect });
    const disconnectFeature = Object.freeze({ version: '1.0.0', disconnect });
    const eventsFeature = Object.freeze({
        version: '1.0.0',
        on(event: string, listener: ChangeListener) {
            if (event !== 'change') return () => {};
            changeListeners.add(listener);
            return () => changeListeners.delete(listener);
        },
    });
    const signTransaction = transactionFeature(SIGN_TRANSACTION, 'signTransaction');
    const signAndSendTransaction = transactionFeature(SIGN_AND_SEND_TRANSACTION, 'signAndSendTransaction');
    const signMessageFeature = Object.freeze({ version: '1.0.0', signMessage });

    /**
     * The wallet's features, each way to sign listing `listed`: made anew
     * when the versions change, and told in the change event, where
     * a dapp reads them again. The functions are the same throughout.
     */
    function walletFeatures(listed: Versions): Wallet['features'] {
        return Object.freeze({
            [CONNECT]: connectFeature,
            [DISCONNECT]: disconnectFeature,
            [EVENTS]: eventsFeature,
            [SIGN_TRANSACTION]: Object.freeze({ version: '1.0.0', supportedTransactionVersions: listed.sign, signTransaction }),
            [SIGN_AND_SEND_TRANSACTION]: Object.freeze({
                version: '1.0.0',
                supportedTransactionVersions: listed.send,
                signAndSendTransaction,
            }),
            [SIGN_MESSAGE]: signMessageFeature,
        });
    }

    let features = walletFeatures(versions);
    const wallet: Wallet = Object.freeze({
        version: '1.0.0',
        name: NAME,
        icon: ICON,
        chains: CHAINS,
        get features() {
            return features;
        },
        get accounts() {
            return accounts;
        },
    });

    // ---- Wallet Standard registration, both sides of it ----

    class DetailEvent<T> extends Event {
        readonly #detail: T;

        constructor(type: string, detail: T) {
            super(type, { bubbles: false, cancelable: false, composed: false });
            this.#detail = detail;
        }

        get detail(): T {
            return this.#detail;
        }
    }

    /** The wallets requests could be passed to, by name, for the popup's list. */
    function announceWallets(): void {
        const names = [...otherWallets].filter((w) => typeof w.name === 'string' && w.features?.[CONNECT]).map((w) => w.name);
        const ethereum: string[] = [];
        for (let i = 0; i < evmWallets.length; i += 1) append(ethereum, (evmWallets[i] as { name: string }).name);
        notify('wallets', { wallets: names, ethereum });
    }

    // As an app: learn of the other wallets, to pass requests to.
    const app: WalletsApi = Object.freeze({
        register(...wallets: Wallet[]) {
            // As @wallet-standard/app does: a wallet already known is not added
            // again, and the function returned takes back only what this call
            // added, so a page cannot take out the wallet you sign with.
            const added: Wallet[] = [];
            for (const other of wallets) {
                if (other === wallet || otherWallets.has(other)) continue;
                otherWallets.add(other);
                added.push(other);
            }
            announceWallets();
            return () => {
                for (const other of added) otherWallets.delete(other);
                announceWallets();
            };
        },
    });
    window.addEventListener('wallet-standard:register-wallet', (event) => {
        try {
            const callback = (event as Event & { detail?: unknown }).detail;
            if (typeof callback === 'function') (callback as (api: WalletsApi) => void)(app);
        } catch (error) {
            console.error(error);
        }
    });
    window.dispatchEvent(new DetailEvent('wallet-standard:app-ready', app));

    // As a wallet: announce this one to the dapp, whichever loads first.
    const register = (api: unknown) => {
        try {
            (api as Partial<WalletsApi> | undefined)?.register?.(wallet);
        } catch (error) {
            console.error(error);
        }
    };
    window.addEventListener('wallet-standard:app-ready', (event) => register((event as Event & { detail?: unknown }).detail));
    window.dispatchEvent(new DetailEvent('wallet-standard:register-wallet', register));

    // ---- Ethereum (unless the settings turn it off) ----
    //
    // The same place as for Solana: SignLens is a wallet the dapp lists,
    // announced as EIP-6963 has every wallet announce itself, and behind it
    // is a real one, found the same way. A request that signs or sends goes
    // to the extension first, which explains it and waits for the user;
    // what is known to sign nothing (reading the chain, the accounts,
    // switching chains) goes straight to the wallet behind; a method
    // SignLens does not know is refused, as it may sign unexplained.
    // SignLens changes no other
    // wallet's provider: a dapp that picks the real wallet from its list
    // is not seen, as one that picks the real Solana wallet is not.
    //
    // What is explained and what the wallet is handed are one text: the
    // parameters are written as JSON once, when the dapp asks, the
    // extension gets that text and the wallet a value read back from it.

    /** The methods that sign or send, which go to the extension first: as the extension has them (worker/evm.ts). */
    const EVM_SIGNING: readonly string[] = freeze([
        'personal_sign',
        'eth_sign',
        'eth_signTypedData',
        'eth_signTypedData_v1',
        'eth_signTypedData_v3',
        'eth_signTypedData_v4',
        'eth_sendTransaction',
        'eth_signTransaction',
        'wallet_sendCalls',
    ]);
    /**
     * The methods that sign and send nothing of the wallet's, which go
     * straight to it, beside those that read by their name (`_get…`,
     * `_estimate…`). `eth_sendRawTransaction` sends what is signed already.
     * Any other method is refused: wallets add new ways to sign, and a list
     * of what signs would let through each one it does not have yet.
     */
    const EVM_PASSED: readonly string[] = freeze([
        'eth_requestAccounts',
        'eth_accounts',
        'eth_coinbase',
        'eth_chainId',
        'eth_blockNumber',
        'eth_blobBaseFee',
        'eth_call',
        'eth_config',
        'eth_createAccessList',
        'eth_feeHistory',
        'eth_gasPrice',
        'eth_hashrate',
        'eth_maxPriorityFeePerGas',
        'eth_mining',
        'eth_newBlockFilter',
        'eth_newFilter',
        'eth_newPendingTransactionFilter',
        'eth_protocolVersion',
        'eth_sendRawTransaction',
        'eth_sendRawTransactionSync',
        'eth_simulateV1',
        'eth_subscribe',
        'eth_syncing',
        'eth_uninstallFilter',
        'eth_unsubscribe',
        'net_listening',
        'net_peerCount',
        'net_version',
        'personal_ecRecover',
        'web3_clientVersion',
        'web3_sha3',
        'wallet_addEthereumChain',
        'wallet_disconnect',
        'wallet_registerOnboarding',
        'wallet_requestPermissions',
        'wallet_revokePermissions',
        'wallet_scanQRCode',
        'wallet_showCallsStatus',
        'wallet_switchEthereumChain',
        'wallet_watchAsset',
    ]);
    const EVM_RDNS = 'dev.signlens';
    // How long a wallet may take to say its chain or its accounts, which it knows; past this the request goes on without.
    const EVM_READ_TIMEOUT_MS = 10_000;

    /** Whether `list` has `method`, by operators alone: what a page made of the array methods has no say. */
    function among(list: readonly string[], method: string): boolean {
        for (let i = 0; i < list.length; i += 1) if (list[i] === method) return true;
        return false;
    }

    /** An error as EIP-1193 has a provider throw one: a message and a code. */
    function providerError(code: number, message: string): Error {
        const error = new Error(`${NAME}: ${message}`);
        put(error, 'code', code);
        return error;
    }

    /** The Ethereum wallet the page announced under `name`, whatever its case; `null` for none, or for no name. */
    function evmNamed(name: string): EthereumWallet | null {
        const wanted = name.trim().toLowerCase();
        for (let i = 0; wanted && i < evmWallets.length; i += 1) {
            const candidate = evmWallets[i];
            if (candidate && candidate.name.toLowerCase() === wanted) return candidate;
        }
        return null;
    }

    /**
     * The Ethereum wallet requests go to, or `null` when that is not
     * settled. The one the settings name for Ethereum, and never another: a
     * wallet named there that the page does not have is none, since the
     * window says "Continue to" the one named. With none named: the one of
     * the same name as the Solana wallet of the settings, if the page has
     * it; else the only one the page announced. Several and none of these:
     * not settled until the user says which (`evmChosen`). Never "the first
     * found": wallets announce themselves in an order that changes from
     * one load of a page to the next.
     */
    function evmBehind(): EthereumWallet | null {
        if (config.evmUpstream.trim()) return evmNamed(config.evmUpstream);
        return evmNamed(config.upstream) ?? (evmWallets.length === 1 ? (evmWallets[0] ?? null) : null);
    }

    /** Subscribes `listener` to `event` of `wallet`, or takes it back; a wallet that fails at it is its own business. */
    function evmListen(
        wallet: EthereumWallet | null,
        how: 'on' | 'removeListener',
        event: string,
        listener: (...args: unknown[]) => void,
    ): void {
        try {
            wallet?.provider[how]?.(event, listener);
        } catch (error) {
            console.error(error);
        }
    }

    /**
     * Moves what the dapp subscribed to over to the wallet requests go to
     * now, so that it hears of the accounts and the chain of the one that
     * signs, and of no other. Called wherever that wallet may have changed:
     * the settings, the user's choice, a wallet that announced itself.
     */
    function evmFollow(): void {
        const now = config.evm ? evmBehind() : null;
        const before = evmFollowed;
        if (now === before) return;
        evmFollowed = now;
        // As they are now: a wallet that calls a listener at once may have the dapp subscribe to more.
        const kept = [...evmListeners];
        for (let i = 0; i < kept.length; i += 1) {
            const { event, listener } = kept[i] as (typeof evmListeners)[number];
            evmListen(before, 'removeListener', event, listener);
            evmListen(now, 'on', event, listener);
        }
    }

    /** Whether the page has several Ethereum wallets and nothing says which one requests go to. */
    function evmUnsettled(): boolean {
        return !config.evmUpstream.trim() && evmWallets.length > 1 && evmBehind() === null;
    }

    /**
     * Asks the user which of the page's Ethereum wallets SignLens passes
     * requests to, in a window of the extension's, as a Solana connect
     * does; the choice is kept in the settings. Only on a connect the user
     * makes: a page reading its accounts as it loads asks nothing.
     */
    async function evmChosen(): Promise<EthereumWallet> {
        const wallets: { name: string; icon: string }[] = [];
        for (let i = 0; i < evmWallets.length; i += 1) {
            const candidate = evmWallets[i] as EthereumWallet;
            append(wallets, { name: candidate.name, icon: candidate.icon });
        }
        const answer = await request('choose', { wallets, ethereum: true });
        const name = own(answer, 'wallet');
        const error = own(answer, 'error');
        // The first of that name: a page cannot put its own ahead of the wallet it imitates.
        const picked = typeof name === 'string' ? evmNamed(name) : null;
        if (!picked) throw providerError(4001, typeof error === 'string' ? error : 'no wallet was chosen');
        // The settings now name it; the notice that says so may come after the next request.
        config = { mode: config.mode, upstream: config.upstream, evm: config.evm, evmUpstream: picked.name };
        evmFollow();
        return picked;
    }

    /** What the wallet `behind` answers to `method`, one that reads and asks the user nothing; `null` for a refusal, or for no answer in time. */
    function evmRead(behind: EthereumWallet, method: 'eth_chainId' | 'eth_accounts'): Promise<unknown> {
        return new Promise((resolve) => {
            const timer = schedule(() => resolve(null), EVM_READ_TIMEOUT_MS);
            const answer = (value: unknown) => {
                clearTimeout(timer);
                resolve(value);
            };
            const reading = async () => apply(behind.provider.request, behind.provider, [{ method }]) as Promise<unknown>;
            reading().then(answer, () => answer(null));
        });
    }

    /**
     * Whether what `method` asks for happens on the chain the wallet is on
     * at that moment, so that it is what was explained only while the wallet
     * stays there: a transaction, and a batch of calls that names no chain
     * (read as `chainNamed` in worker/proxies.ts reads it). Not a batch that names one, which runs
     * there, nor a message or typed data: the bytes signed, with the chain
     * they name or without one, are the same whatever the wallet shows.
     */
    function evmSentWhereTheWalletIs(method: string, params: unknown): boolean {
        if (method === 'eth_sendTransaction' || method === 'eth_signTransaction') return true;
        if (method !== 'wallet_sendCalls') return false;
        const named = own(Array.isArray(params) ? params[0] : null, 'chainId');
        // By operators alone: `Number` is the page's.
        if (typeof named === 'number') return !(named >= 0 && named <= 9_007_199_254_740_991 && named % 1 === 0);
        return typeof named !== 'string' || !/^0x(?=.{1,64}$)0*[0-9a-fA-F]{1,16}$/.test(named);
    }

    async function evmRequest(args: unknown): Promise<unknown> {
        const method = own(args, 'method');
        if (typeof method !== 'string') throw providerError(-32600, 'a request needs a method');
        if (!config.evm) throw providerError(4100, 'explaining Ethereum requests is off in its settings');
        let found = evmBehind();
        if (!found && evmUnsettled()) {
            // Several wallets and none chosen: a connect asks which; a page reading its accounts is told it has none yet.
            if (method === 'eth_requestAccounts' || method === 'wallet_requestPermissions') found = await evmChosen();
            else if (method === 'eth_accounts') return [];
            else throw providerError(4100, 'this page has several Ethereum wallets: connect, and it asks which one to pass requests to');
        }
        if (!found) {
            const wanted = config.evmUpstream.trim();
            throw providerError(
                4900,
                wanted
                    ? `its settings name ${toJson(wanted)} as the Ethereum wallet to pass requests to, and this page has none by that name`
                    : 'found no Ethereum wallet on this page to pass requests to',
            );
        }
        const behind = found;
        const forward = (params: unknown) => {
            const passed: { method: string; params?: unknown } = { method };
            if (params !== undefined) put(passed, 'params', params);
            return apply(behind.provider.request, behind.provider, [passed]) as Promise<unknown>;
        };
        if (!among(EVM_SIGNING, method)) {
            if (among(EVM_PASSED, method) || /^[a-z][a-zA-Z0-9]*_(?:get|estimate)[A-Z]/.test(method)) return forward(own(args, 'params'));
            // The popup's history says it too: the dapp may show the user nothing.
            notify('unknown-method', { method });
            throw providerError(
                4200,
                `it does not know ${toJson(method)}, which may sign something it cannot explain; not passed on to ${behind.name}.`,
            );
        }
        // The one writing of the parameters: what the extension explains and what the wallet gets are both read from it.
        let text: unknown;
        try {
            text = toJson(own(args, 'params') ?? []);
        } catch {
            text = undefined;
        }
        if (typeof text !== 'string') throw providerError(-32602, 'the request does not write as JSON');
        // The account is the one the wallet would sign with, for a request that names none: read, never asked for, so a wallet that is not connected says it has none.
        const reading = [evmRead(behind, 'eth_chainId'), evmRead(behind, 'eth_accounts')] as const;
        const said = await reading[0];
        // The explanation says what it can without the chain, and calls no address yours without an account.
        const chainId = typeof said === 'string' ? said : null;
        const accounts = await reading[1];
        const account: unknown = Array.isArray(accounts) ? accounts[0] : null;
        const shown = await askExtension('evm', method, {
            params: text,
            chainId,
            account: typeof account === 'string' ? account : null,
            wallet: behind.name,
        });
        if (config.mode === 'watch') {
            const why = shown.passOn ? '' : shown.by === 'signlens' ? ` Refused by SignLens (${shown.why}).` : ` ${shown.why}`;
            throw providerError(4100, `holds no keys: nothing was signed.${why}`);
        }
        if (!shown.passOn) throw shown.by === 'signlens' ? providerError(4100, `refused (${shown.why}).`) : rejection(shown.why);
        const params = fromJson(text) as unknown;
        // The wallet was switched to another chain while the window was open: the same address may be another contract there.
        if (chainId !== null && evmSentWhereTheWalletIs(method, params)) {
            const now = await evmRead(behind, 'eth_chainId');
            if (typeof now !== 'string' || now.toLowerCase() !== chainId.toLowerCase()) {
                const where =
                    typeof now === 'string' ? `${behind.name} is on ${now} now` : `${behind.name} did not say which chain it is on now`;
                throw providerError(4100, `the request was explained for chain ${chainId}, and ${where}; nothing was signed. Ask again.`);
            }
        }
        // The settings changed while the window was open: the wallet the window named is not the one behind any more.
        if (!config.evm || evmBehind() !== behind) {
            throw providerError(4100, `the request was for ${behind.name}, and the settings changed since; nothing was signed. Ask again.`);
        }
        return forward(params);
    }

    const evmProvider: EthereumProvider & { isSignLens: true } = freeze({
        isSignLens: true as const,
        request: evmRequest,
        on(event: string, listener: (...args: unknown[]) => void) {
            if (typeof event !== 'string' || typeof listener !== 'function') return evmProvider;
            append(evmListeners, { event, listener });
            evmListen(evmFollowed, 'on', event, listener);
            return evmProvider;
        },
        removeListener(event: string, listener: (...args: unknown[]) => void) {
            // One subscription for one call, as a provider does it: a listener subscribed twice is still there once.
            for (let i = evmListeners.length - 1; i >= 0; i -= 1) {
                const kept = evmListeners[i];
                if (kept?.event !== event || kept.listener !== listener) continue;
                evmListeners.splice(i, 1);
                break;
            }
            evmListen(evmFollowed, 'removeListener', event, listener);
            return evmProvider;
        },
    });
    const evmAnnouncement = freeze({
        info: freeze({ uuid: 'b3b1c7d2-5a0e-4c53-9d1e-51676e4c656e', name: NAME, icon: ICON, rdns: EVM_RDNS }),
        provider: evmProvider,
    });

    /** Announces SignLens to the dapp as an Ethereum wallet, when the settings have it stand before one. */
    function announceEvm(): void {
        if (!config.evm) return;
        window.dispatchEvent(new DetailEvent('eip6963:announceProvider', evmAnnouncement));
    }

    window.addEventListener('eip6963:announceProvider', (event) => {
        const detail = (event as Event & { detail?: unknown }).detail;
        const info = own(detail, 'info');
        const provider = own(detail, 'provider') as EthereumProvider | undefined;
        const name = own(info, 'name');
        if (provider === evmProvider || own(info, 'rdns') === EVM_RDNS) return;
        if (typeof name !== 'string' || name.length === 0 || typeof provider !== 'object' || provider === null) return;
        if (typeof provider.request !== 'function') return;
        for (let i = 0; i < evmWallets.length; i += 1) if (evmWallets[i]?.name === name) return;
        const icon = own(info, 'icon');
        append(evmWallets, { name, icon: typeof icon === 'string' ? icon : '', provider });
        // For the popup's list of this page's wallets.
        announceWallets();
        // It may be the one requests go to, or leave open which one is.
        evmFollow();
    });
    window.addEventListener('eip6963:requestProvider', announceEvm);
    // Has the wallets already in the page announce themselves again, to this listener.
    window.dispatchEvent(new Event('eip6963:requestProvider'));

    // Have the settings by the time a dapp connects.
    request('config').then(
        (next) => {
            const read = readConfig(next);
            if (read) applyConfig(read);
        },
        () => {},
    );
})();
