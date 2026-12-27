// A page's request that may wait on the user, answered: a connect in watch
// mode (sites.ts), or transactions or a message explained (explain.ts),
// shown in the window and decided on when they must be (gate.ts), and
// kept for the popup (history.ts). Apart from the worker's listeners
// (background.ts), so that it runs in Node under test.

import { siteAllowed } from '../shared/consent.ts';
import { objectFields } from '../shared/json.ts';
import type {
    ChooseReply,
    ConnectReply,
    EvmPayload,
    ExplainPayload,
    MessagePayload,
    Reply,
    WaitingMessage,
    WalletsPayload,
} from '../shared/messages.ts';
import { type Entry, failed, failure, type HistoryEntry, type Outcome, refusal, requestError, type WalletChoice } from '../shared/model.ts';
import { addAddresses, ownKeysFor, parseAddresses, parseContacts, type Settings, settings, watched } from '../shared/settings.ts';
import { session } from '../shared/store.ts';
import { describe, logged, printable, withoutControls } from '../shared/text.ts';
import { hasHigh, worstVerdict } from '../shared/verdict.ts';
import { t } from '../shared/words.ts';
import { type EvmOwn, explainEvm, namedAccount } from './evm.ts';
import { explainTransactions, showMessage } from './explain.ts';
import * as gate from './gate.ts';
import { remember, showBadge } from './history.ts';
import { connectWatch } from './sites.ts';
import { isAddress } from './solana.ts';

/** What the history keeps of where a request came from, whatever became of it. */
function about(payload: ExplainPayload & MessagePayload, config: Settings, ethereum = false): Omit<HistoryEntry, 'rows'> {
    const method = printable(payload.method, 60);
    return {
        time: Date.now(),
        ...(payload.origin ? { origin: payload.origin } : {}),
        ...(method ? { method } : {}),
        mode: config.mode,
        // The wallet the settings name for this kind of request: what the window's button says.
        upstream: ethereum ? config.evmUpstream : config.upstream,
        // The page's word for its wallet, in plain ASCII: no character that could reorder or disguise the window's text.
        ...(config.mode === 'passthrough' && typeof payload.wallet === 'string' && printable(payload.wallet, 60).trim()
            ? { wallet: printable(payload.wallet, 60).trim() }
            : {}),
    };
}

/**
 * Why a request goes no further when the page would hand it to another
 * wallet than the one the settings name, whose name the window's button
 * has: `null` when it is the same, compared as the page finds it
 * (injected.ts), or when either names none. The page follows the settings
 * as they change, so this is one that missed a change: told to it only,
 * and never kept, as no one was asked anything.
 */
function otherWallet(payload: MessagePayload, config: Settings, ethereum: boolean): string | null {
    const chosen = (ethereum ? config.evmUpstream : config.upstream).trim();
    const { wallet } = payload;
    if (config.mode !== 'passthrough' || !chosen || typeof wallet !== 'string' || wallet.toLowerCase() === chosen.toLowerCase())
        return null;
    const quoted = (name: string) => JSON.stringify(printable(name, 60));
    return `the page would hand the request to ${quoted(wallet)}, and the settings name ${quoted(chosen)}; connect again`;
}

/** The addresses the page names as signing its request: the valid ones, a few at most. */
function named(payload: ExplainPayload): string[] {
    const accounts = Array.isArray(payload.accounts) ? payload.accounts : [];
    return [...new Set(accounts.filter((account): account is string => isAddress(account)))].slice(0, 16);
}

/**
 * Who "you" are in the explanation of a request to sign transactions, or
 * the answer to a request refused before anything is explained.
 *
 * A page names the addresses it signs with, but everything the page's
 * world hands SignLens can be the page's own: an impostor wallet under
 * your wallet's name, a replaced built-in. Called "you", an attacker's
 * address turns a drain into "You receive 50 SOL into Your wallet",
 * marked verified. So only addresses you put in the settings are "you": in
 * watch mode the watched one, which a page cannot change; in pass-through
 * mode your addresses. When the page names one your settings do not have
 * (or none is there yet), you are asked in a window of your own, before
 * the transaction is sent anywhere; a yes adds it to your addresses. When
 * it names more than one, it is refused: one yes is one address. With
 * asking first off, it is refused too: no window the user did not ask for.
 */
async function yours(
    payload: ExplainPayload & MessagePayload,
    config: Settings,
    flight: gate.InFlight,
): Promise<{ ownKeys: string[] } | { reply: Reply }> {
    const claimed = named(payload);
    const refuse = (decision: Outcome, others: string[]) => notYours(payload, config, flight, decision, others, false);
    if (config.mode === 'watch') {
        const address = watched(config)?.address;
        const others = claimed.filter((account) => account !== address);
        if (others.length === 0) return { ownKeys: address ? [address] : [] };
        // Watch mode connects as one address only: another can only be the page's doing.
        return refuse(refusal('worker-refused-not-watched'), others);
    }
    const mine = parseAddresses(config.myAddresses).solana;
    const others = claimed.filter((account) => !mine.includes(account));
    const [other] = others;
    if (other === undefined) return { ownKeys: ownKeysFor(claimed, mine) };
    // One yes is one address: a page that puts your own address beside its
    // own would otherwise have both made yours by the same click.
    if (others.length > 1) return refuse(refusal('worker-refused-several-not-yours'), others);
    const kept = await madeYours(payload, config, flight, other, mine, false);
    if (kept !== true) return kept;
    return { ownKeys: ownKeysFor(claimed, [...mine, other]) };
}

/**
 * A request refused for the addresses `others` it names, which are not
 * yours: kept for the popup with what became of it, the reason as the
 * interface words it too; the page is told the decision and the English.
 */
async function notYours(
    payload: ExplainPayload & MessagePayload,
    config: Settings,
    flight: gate.InFlight,
    decision: Outcome,
    others: string[],
    ethereum: boolean,
): Promise<{ reply: Reply }> {
    const reply: Reply = decision.refused ? { decision: 'reject', refused: decision.refused } : { decision: 'reject' };
    if (gate.withdrawn(flight)) return { reply };
    await showBadge('warning').catch(logged('show the badge'));
    await remember({ ...about(payload, config, ethereum), rows: [{ kind: 'address', claimed: others }], ...decision }).catch(
        logged('keep the request'),
    );
    return { reply };
}

/**
 * Asks whether `other`, which a page names as signing and your settings do
 * not have, is yours, showing `mine`, your addresses of its chain; a yes
 * adds it to your addresses. `true` once it is yours, else the answer to
 * the request, refused.
 */
async function madeYours(
    payload: ExplainPayload & MessagePayload,
    config: Settings,
    flight: gate.InFlight,
    other: string,
    mine: string[],
    ethereum: boolean,
): Promise<true | { reply: Reply }> {
    const refuse = (decision: Outcome) => notYours(payload, config, flight, decision, [other], ethereum);
    // With asking first off, no window opens unless SignLens would refuse: a
    // page is not to summon one by naming a fresh address, where a careless
    // click costs the most. Yours go in the settings first.
    if (!config.askFirst) return refuse(refusal('worker-refused-not-yours-ask-off'));
    let outcome: Outcome;
    try {
        outcome = await gate.ask('address.html', { origin: payload.origin, address: other, mine }, flight);
    } catch (error) {
        outcome = refusal('worker-refused-window-failed', { error: describe(error) });
    }
    if (outcome.decision !== 'continue') return refuse(outcome);
    try {
        await addAddresses([other]);
    } catch (error) {
        return refuse(refusal('worker-refused-address-not-kept', { error: describe(error) }));
    }
    return true;
}

/**
 * Who "you" are in the explanation of an Ethereum request, or the answer
 * to one refused before anything is explained: as `yours` for a Solana
 * one, and for the same reason. The address the request names as signing
 * it (evm.ts) is yours only when your settings have it; one they do not
 * have is asked about first, and a yes adds it. A request that names
 * none, and for which the wallet named none either, is explained with no
 * address called yours. In watch mode nothing is signed whatever is
 * answered, so nothing is asked: an address that is not yours is not
 * called yours, and the request is explained all the same.
 */
async function yoursEvm(
    payload: ExplainPayload & MessagePayload & EvmPayload,
    config: Settings,
    flight: gate.InFlight,
): Promise<EvmOwn | { reply: Reply }> {
    const claimed = namedAccount(payload);
    let mine = parseAddresses(config.myAddresses).ethereum;
    if (claimed !== null && !mine.includes(claimed)) {
        if (config.mode === 'watch') return { account: null, others: ownKeysFor([], mine) };
        const kept = await madeYours(payload, config, flight, claimed, mine, true);
        if (kept !== true) return kept;
        mine = [...mine, claimed];
    }
    if (claimed === null) return { account: null, others: ownKeysFor([], mine) };
    // The one that signs, then your others, as many as a request carries.
    return { account: claimed, others: ownKeysFor([claimed], mine).filter((address) => address !== claimed) };
}

/**
 * Answers a request to sign. Nothing in here fails open: an error anywhere
 * becomes an answer with the error, which goes through the window like any
 * refusal (`gate.mustAsk`), and the reply always carries a decision: the
 * user's, SignLens's refusal with its reason, or 'continue' where the
 * window is not to be asked and nothing stopped it (watch mode passes
 * nothing on).
 */
async function answer(
    type: 'explain' | 'message' | 'evm',
    payload: ExplainPayload & MessagePayload & EvmPayload,
    flight: gate.InFlight,
): Promise<Reply> {
    let config: Settings;
    try {
        config = await settings();
    } catch (error) {
        // Without settings nothing can be shown or trusted: refused.
        return { decision: 'reject', refused: `could not read its settings: ${describe(error)}` };
    }
    // An Ethereum request from a page that kept its provider after the setting went off: refused, not explained.
    if (type === 'evm' && !config.evm) return refusal('worker-refused-evm-off');
    const other = otherWallet(payload, config, type === 'evm');
    if (other !== null) return { decision: 'reject', refused: other };
    let ownKeys: string[] = [];
    let ownEvm: EvmOwn = { account: null, others: [] };
    if (type === 'explain') {
        const who = await yours(payload, config, flight);
        if ('reply' in who) return who.reply;
        ownKeys = who.ownKeys;
    } else if (type === 'evm') {
        const who = await yoursEvm(payload, config, flight);
        if ('reply' in who) return who.reply;
        ownEvm = who;
    }
    const explain = async (using: Settings, english = false): Promise<Entry> => {
        try {
            if (type === 'evm')
                return await explainEvm(
                    payload,
                    using,
                    ownEvm,
                    flight.signal,
                    english ? ['en'] : undefined,
                    await siteAllowed(),
                    parseContacts(using.contacts).ethereum,
                );
            return type === 'message'
                ? showMessage(payload)
                : await explainTransactions(
                      payload,
                      using,
                      parseContacts(using.contacts).contacts,
                      ownKeys,
                      flight.signal,
                      english ? ['en'] : undefined,
                  );
        } catch (error) {
            return failure(describe(error));
        }
    };
    let result = await explain(config);
    // A request its page withdrew before anything was shown is not worth keeping or flagging; no one is left to answer.
    if (gate.withdrawn(flight)) return { ...gate.GONE };
    const worst = worstVerdict(result.rows);
    await showBadge(worst).catch(logged('show the badge'));
    let entry: HistoryEntry = { ...about(payload, config, type === 'evm'), rows: result.rows };
    // "Try again" in the window: explained anew with the settings as they
    // are now (an RPC changed since, say), for the same "you"; where it goes
    // and how it is decided on stay as they were when it arrived. "Show in
    // English" is the same, the explanation asked for in English.
    const again = async (english: boolean): Promise<HistoryEntry> => {
        result = await explain(await settings().catch(() => config), english);
        await showBadge(worstVerdict(result.rows)).catch(logged('show the badge'));
        entry = { ...entry, rows: result.rows };
        return entry;
    };
    const asked = gate.mustAsk(config.askFirst, config.mode, worst, hasHigh(result.rows));
    let outcome: Outcome = { decision: config.mode === 'passthrough' ? 'continue' : 'reject' };
    if (asked) {
        try {
            outcome = await gate.askUser(entry, flight, again);
        } catch (error) {
            outcome = refusal('worker-refused-window-failed', { error: describe(error) });
        }
    }
    if (gate.withdrawn(flight)) return { ...gate.GONE };
    // Kept for the popup with what became of it; a failure to keep it changes nothing of the answer.
    const unasked = !asked && config.mode === 'passthrough' ? { unasked: true as const } : {};
    await remember({ ...entry, ...outcome, ...unasked }).catch(logged('keep the request'));
    const error = requestError(result);
    return { ...outcome, ...(error !== undefined ? { error } : {}) };
}

/** A wallet icon as Wallet Standard has one: an image of one of these types, in a base64 data URL. */
const ICON = /^data:image\/(?:svg\+xml|webp|png|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
/** An icon's size at most, in characters: far more than one needs, and the window's request stays small. */
const MAX_ICON = 128 * 1024;

/** `icon`, if it is one the wallet window may show: an image, never an address to fetch, nor a page. */
function walletIcon(icon: unknown): string | undefined {
    return typeof icon === 'string' && icon.length <= MAX_ICON && ICON.test(icon) ? icon : undefined;
}

/**
 * The wallets a page has, as the wallet window lists them: by name, in plain
 * ASCII, as the window says nothing in the page's words otherwise, beside
 * the name as the page has it where that is another (the settings keep it as
 * the popup's list has it), once each with the first's icon, as the page
 * connects the first of a name; a few at most.
 */
function walletChoices(payload: WalletsPayload): WalletChoice[] {
    const given = Array.isArray(payload.wallets) ? payload.wallets : [];
    const choices = new Map<string, WalletChoice>();
    for (const wallet of given) {
        const { name, icon } = objectFields(wallet) ?? {};
        const real = typeof name === 'string' ? withoutControls(name).slice(0, 60).trim() : '';
        if (!real || choices.has(real)) continue;
        const plain = printable(real, 60);
        const shown = walletIcon(icon);
        choices.set(real, {
            name: plain,
            ...(real !== plain ? { real } : {}),
            ...(shown !== undefined ? { icon: shown } : {}),
        });
    }
    return [...choices.values()].slice(0, 16);
}

/**
 * Which wallet SignLens passes requests to, asked in a window of its own
 * when a page that has several connects with none chosen (injected.ts). The
 * window keeps the choice in the settings, as the popup would; the answer is
 * that name, if it is one the page had, so the page connects to it.
 */
async function chooseWallet(payload: WalletsPayload, tabId: number): Promise<ChooseReply> {
    const wallets = walletChoices(payload);
    if (wallets.length < 2) return { error: 'fewer than two wallets to choose from' };
    // One request per tab at a time, as any that opens a window.
    const flight = gate.begin(tabId);
    if (!flight) return { error: gate.BUSY };
    try {
        // The page's Ethereum wallets are chosen among for the Ethereum wallet of the settings, apart from the Solana one.
        const ethereum = payload.ethereum === true;
        const outcome = await gate.ask('wallet.html', { origin: payload.origin, wallets, ...(ethereum ? { ethereum } : {}) }, flight);
        if (outcome.decision !== 'continue') return { error: 'no wallet was chosen' };
        const kept = await settings();
        const name = ethereum ? kept.evmUpstream : kept.upstream;
        return wallets.some((wallet) => (wallet.real ?? wallet.name) === name) ? { wallet: name } : { error: 'no wallet was chosen' };
    } catch (error) {
        return { error: `the SignLens window failed: ${describe(error)}` };
    } finally {
        gate.end(tabId, flight);
    }
}

/** What the page is told of `reply`: the decision and the reasons in English, never a reason as the interface words it (`said`). */
function toPage({ said: _said, ...told }: Reply): Reply {
    return told;
}

/** Answers a page's request that may wait on the user: a connect in watch mode, the wallet to pass requests to, or something to explain and decide on, from the tab `tabId`. */
export async function answerRequest(message: WaitingMessage, tabId: number): Promise<Reply | ConnectReply | ChooseReply> {
    if (message.type === 'choose') return chooseWallet(message.payload, tabId);
    if (message.type === 'connect') {
        try {
            return await connectWatch(message.payload, tabId, await settings());
        } catch (error) {
            return { approved: false, error: describe(error) };
        }
    }
    // One request per tab at a time: a page cannot stack up windows, or
    // calls to the RPC and the API, by asking again and again.
    const flight = gate.begin(tabId);
    if (!flight) return { decision: 'reject', refused: gate.BUSY };
    try {
        return toPage(await answer(message.type, message.payload, flight));
    } catch (error) {
        return { decision: 'reject', refused: `failed: ${describe(error)}` };
    } finally {
        gate.end(tabId, flight);
    }
}

/**
 * A connect from the page at `origin` that found no wallet to pass to, with
 * the `wallets` the page found: kept for the popup like a failed request,
 * in SignLens's words, the names the page gave quoted and in plain ASCII.
 * One row per site: a page can call connect in a loop, and would push the
 * real requests out. The same failure again changes nothing; another takes
 * the place of the last.
 */
export async function connectFailed(origin: string, wallets: string[]): Promise<void> {
    const config = await settings();
    const quoted = (name: string) => JSON.stringify(printable(name, 60));
    const wanted = config.upstream.trim();
    const names = wallets.slice(0, 32).map(quoted);
    const found = { count: names.length, found: names.join(t('worker-list-separator')) };
    const error = wanted ? t('worker-connect-failed-named', { wanted: quoted(wanted), ...found }) : t('worker-connect-failed', found);
    // This site's connects that found no wallet: not its consents, which are connects too.
    const here = (entry: HistoryEntry) =>
        entry.method === 'standard:connect' && (entry.origin ?? '') === origin && entry.rows[0]?.kind === 'failed';
    const { history = [] } = await session.get('history');
    if (history.some((entry) => here(entry) && entry.rows[0]?.kind === 'failed' && entry.rows[0].error === error)) return;
    await showBadge('error');
    await remember(
        {
            time: Date.now(),
            ...(origin ? { origin } : {}),
            method: 'standard:connect',
            mode: config.mode,
            upstream: config.upstream,
            rows: [{ kind: 'failed', scope: 'request', error }],
        },
        here,
    );
}

/**
 * A request of the page at `origin` for an Ethereum `method` SignLens does
 * not know, which the page's wallet refused (injected.ts): kept for the
 * popup, as the dapp may show nothing. One row per site, as for a connect
 * that failed: some dapps try such methods on every load, and the same one
 * again changes nothing.
 */
export async function methodUnknown(origin: string, method: unknown): Promise<void> {
    const config = await settings();
    const name = printable(method, 60);
    const here = (entry: HistoryEntry) => {
        const [row] = entry.rows;
        return (entry.origin ?? '') === origin && row?.kind === 'failed' && row.said?.id === 'worker-method-unknown';
    };
    const { history = [] } = await session.get('history');
    if (history.some((entry) => here(entry) && entry.method === name)) return;
    await showBadge('error');
    const { rows } = failed('worker-method-unknown', { method: JSON.stringify(name) });
    await remember({ ...about({ origin, method: name }, config, true), rows }, here);
}
