// What a page asked its Ethereum wallet to sign or send, explained: the
// request as the page made it, its method and parameters, sent to the
// SignLens API with the chain the wallet said it is on, and the answer
// kept as a row for the window and the popup. Needs `fetch` and nothing of
// the browser's, so it runs in Node under test as it does in the worker.
//
// What leaves the browser is the request itself, the chain, your
// Ethereum addresses, so that the explanation can say "you", those of
// your address book, with stand-ins for their names (contacts.ts), so
// that it can tell a contact from a lookalike, your languages, and what the
// worker read from the RPC in the settings, never through the page: the
// code each contract the request calls points to, if it is a proxy
// (proxies.ts), the code that runs the function called, if it is a
// diamond (diamonds.ts), the tokens and the holder of a liquidity
// position it names by number (positions.ts), and what the RPC says the
// transaction would do (preview.ts). The page's
// origin goes only with a sign-in message, whose whole point is the site
// it names, which the engine checks against it, and in Firefox only once
// the user allowed the site to leave the browser (consent.ts). An address is yours when
// your settings have it, never because a request names it: that is the
// page's word (requests.ts says why that matters).

import { evmAddress } from '../shared/evm-address.ts';
import { objectFields } from '../shared/json.ts';
import { type EvmPayload, MAX_EVM_REQUEST } from '../shared/messages.ts';
import { type Entry, failed } from '../shared/model.ts';
import type { Settings } from '../shared/settings.ts';
import { withoutControls } from '../shared/text.ts';
import { type Contact, isError } from '../shared/types.ts';
import { verdictOf } from '../shared/verdict.ts';
import { t } from '../shared/words.ts';
import { type EvmRequest, explainEvmRemotely } from './api.ts';
import { eachString, standIns } from './contacts.ts';
import { facetsOf } from './diamonds.ts';
import { stopped } from './explain.ts';
import { readerLocales } from './locale.ts';
import { positionsOf } from './positions.ts';
import { type Preview, previewOf } from './preview.ts';
import { chainOf, implementationsOf } from './proxies.ts';

/** The wallet methods that ask for transactions: one, or a batch of calls. */
const EVM_TRANSACTIONS: readonly string[] = ['eth_sendTransaction', 'eth_signTransaction', 'wallet_sendCalls'];

/**
 * The wallet methods that sign or send, which SignLens stands before: as the
 * engine has them (`signlens-evm-decode`). injected.ts, which imports
 * nothing, has a copy, held to this one by its test.
 */
export const EVM_SIGNING: readonly string[] = [
    'personal_sign',
    'eth_sign',
    'eth_signTypedData',
    'eth_signTypedData_v1',
    'eth_signTypedData_v3',
    'eth_signTypedData_v4',
    ...EVM_TRANSACTIONS,
];

/** How every sign-in message (ERC-4361) ends its first line. */
const SIGN_IN = ' wants you to sign in with your Ethereum account:';
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * Whether a `personal_sign` asks for a sign-in message to be signed: the
 * one request whose explanation needs the page's origin. Read as the
 * engine reads the parameters: the message first, unless an address is
 * there and none is second; hexadecimal as bytes, anything else as text.
 */
export function asksToSignIn(method: string, params: readonly unknown[]): boolean {
    if (method !== 'personal_sign') return false;
    const [first, second] = params;
    const swapped = typeof first === 'string' && ADDRESS.test(first) && !(typeof second === 'string' && ADDRESS.test(second));
    const message = swapped ? second : first;
    if (typeof message !== 'string') return false;
    let text = message;
    if (/^0x(?:[0-9a-fA-F]{2})*$/.test(message)) {
        const bytes = new Uint8Array((message.length - 2) / 2);
        for (let i = 0; i < bytes.length; i += 1) bytes[i] = Number.parseInt(message.slice(2 + 2 * i, 4 + 2 * i), 16);
        text = new TextDecoder().decode(bytes);
    }
    return (text.split('\n', 1)[0] ?? '').endsWith(SIGN_IN);
}

/** The request's parameters as a list, or `null` when its text is not one within bounds. */
function parameters(payload: EvmPayload): unknown[] | null {
    if (typeof payload.params !== 'string' || payload.params.length > MAX_EVM_REQUEST) return null;
    try {
        const params: unknown = JSON.parse(payload.params);
        return Array.isArray(params) ? params : null;
    } catch {
        return null;
    }
}

/**
 * The account an `evm` request names as the one that signs it, in
 * lowercase, or `null` when it names none that is an address: a
 * transaction's or a batch's `from`, the address a message or typed data
 * is to be signed with (read as the engine reads a `personal_sign`: the
 * address second, unless it is first and none is second). The wallet's own
 * word for its account stands in for a request that names none. Either is
 * the page's word.
 */
export function namedAccount(payload: EvmPayload): string | null {
    const params = parameters(payload);
    const { method } = payload;
    let named: unknown;
    if (params !== null && typeof method === 'string') {
        const [first, second] = params;
        if (EVM_TRANSACTIONS.includes(method)) {
            named = objectFields(first)?.from;
        } else if (method === 'personal_sign') {
            named = evmAddress(first) !== null && evmAddress(second) === null ? first : second;
        } else if (EVM_SIGNING.includes(method)) {
            named = first;
        }
    }
    return evmAddress(named) ?? evmAddress(payload.account);
}

/** Who "you" are in an `evm` request: the address that signs, when it is yours, and your other Ethereum addresses. */
export interface EvmOwn {
    account: string | null;
    others: readonly string[];
}

/**
 * A request as `signlens explain-evm` reads it, to save: what the API was
 * asked, without the wording it was asked in or your address book, and under `captured`, which
 * the engine does not read, when and from which site. A line for each
 * part and no indentation within one, which would grow with the square
 * of how deep a page nests its lists.
 */
function captureOf(request: EvmRequest, site: string | null): string {
    const { render: _render, locale: _locale, contacts: _contacts, ...asked } = request;
    const captured = { by: 'the SignLens extension, before signing', at: new Date().toISOString(), ...(site ? { site } : {}) };
    const parts = Object.entries({ captured, ...asked }).map(([name, part]) => `  ${JSON.stringify(name)}: ${JSON.stringify(part)}`);
    return `{\n${parts.join(',\n')}\n}\n`;
}

/** The line that says whether a preview ran and what it came to, or null when none was asked for. */
function previewNote(preview: Preview | null): string | null {
    if (preview === null) return null;
    if ('unavailable' in preview) return t('worker-simulation-unavailable', { error: preview.unavailable });
    const { failure, changes = [], items = [], allowances = [], omitted = 0 } = preview.simulation;
    if (failure !== null) return t('worker-simulation-failed');
    const balances = changes.length + items.length;
    if (allowances.length + omitted === 0) return t('worker-simulation-changes', { count: balances });
    return t('worker-preview-changes', { count: balances + allowances.length + omitted });
}

/** The most bytes of a request the API reads. */
const MAX_BODY = 64 * 1024;

/** The request with what the preview showed, which is left out where the API would refuse the whole for its length: the explanation comes first. */
function withPreview(asked: EvmRequest, preview: Preview | null): { request: EvmRequest; preview: Preview | null } {
    if (preview === null || 'unavailable' in preview) return { request: asked, preview };
    const request = { ...asked, simulation: preview.simulation };
    if (new TextEncoder().encode(JSON.stringify(request)).length <= MAX_BODY) return { request, preview };
    return { request: asked, preview: { unavailable: t('worker-preview-too-long') } };
}

/**
 * Explains an `evm` request through the API, as one row, for `own`, with
 * the Ethereum `contacts` of the address book. Refused before
 * anyone is asked when it is not a method that signs, or its parameters
 * are not a JSON list within bounds. Once `stop` aborts, the page went or
 * stopped waiting and nothing more is asked. The explanation is asked for
 * in `locale`, the browser's languages unless the window asked for English.
 */
export async function explainEvm(
    payload: EvmPayload,
    config: Settings,
    own: EvmOwn = { account: null, others: [] },
    stop?: AbortSignal,
    locale: string[] = readerLocales(),
    sendSite = true,
    contacts: Contact[] = [],
): Promise<Entry> {
    const { method } = payload;
    if (typeof method !== 'string' || !EVM_SIGNING.includes(method)) return failed('worker-failed-evm-method');
    if (typeof payload.params !== 'string') return failed('worker-failed-evm-request');
    if (payload.params.length > MAX_EVM_REQUEST) return failed('worker-failed-evm-too-long', { max: String(MAX_EVM_REQUEST) });
    const params = parameters(payload);
    if (params === null) return failed('worker-failed-evm-request');
    const chain = typeof payload.chainId === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(payload.chainId) ? payload.chainId : null;
    const site = /^https?:\/\/[^/]+$/.test(payload.origin) ? payload.origin : null;
    // A batch runs on the chain it names, whichever the wallet is on, and what it calls is read there. The API is told the wallet's, and holds the two against each other.
    const runsOn = chainOf(method, params, chain);
    // What the call names by number and does not say: read from the RPC, here and not in the page.
    const [positions, implementations, facets, previewed] = await Promise.all([
        positionsOf(method, params, runsOn, config, stop),
        implementationsOf(method, params, runsOn, config, stop),
        facetsOf(method, params, runsOn, config, stop),
        previewOf(method, params, runsOn, own.account, config, stop),
    ]);
    if (stop?.aborted) return stopped(stop.reason);
    const book = standIns(contacts);
    const asked: EvmRequest = {
        method,
        params,
        ...(chain ? { chain_id: chain } : {}),
        // Only where the user allowed it (Firefox asks: consent.ts); without it the engine says the site is unchecked.
        ...(site && sendSite && asksToSignIn(method, params) ? { origin: site } : {}),
        ...(own.account ? { account: own.account } : {}),
        ...(own.others.length > 0 ? { own_accounts: [...own.others] } : {}),
        ...(book.sent.length > 0 ? { contacts: book.sent } : {}),
        ...(Object.keys(implementations).length > 0 ? { implementations } : {}),
        ...(Object.keys(facets).length > 0 ? { facets } : {}),
        ...(Object.keys(positions).length > 0 ? { positions } : {}),
        render: true,
        locale,
    };
    const { request, preview } = withPreview(asked, previewed);
    const capture = captureOf(request, site);
    const document = await explainEvmRemotely(config.apiUrl, request, stop);
    // A call given up because the page went is not the API's failure.
    if (stop?.aborted) return stopped(stop.reason);
    if (isError(document)) {
        const error = withoutControls(document.error.message) || t('worker-api-error-unsaid');
        // Not explained, and still there to save.
        return { rows: [{ kind: 'failed', scope: 'transaction', error, capture }] };
    }
    // A transaction is what it is on one chain only: the window says which it was explained for.
    // The document's is the wallet's, which is not where a batch that names another runs.
    const batch = method === 'wallet_sendCalls';
    const on = batch ? (runsOn === null ? '' : `eip155:${BigInt(runsOn)}`) : document.chain;
    const network = EVM_TRANSACTIONS.includes(method) ? /^eip155:([0-9]{1,20})$/.exec(on)?.[1] : undefined;
    // The window and the history have the names; a rating reports none.
    const said = eachString(document, book.named);
    return {
        rows: [
            {
                kind: 'explained',
                verdict: verdictOf(said),
                text: withoutControls(said.text),
                // Nothing is shown as read for it: no lookup tables, no token names. A position's tokens, when read, are in the explanation as a claim.
                tables: null,
                simulation: previewNote(preview),
                hints: [],
                capture,
                summary: said.summary,
                actions: said.actions,
                findings: said.findings,
                effects: said.effects,
                sections: said.sections,
                // What a rating names it by: the digest that is signed, as the API's feedback takes one. A transaction, which the wallet builds, has none.
                digest: document.raw?.digest?.replace(/^0x/, '') ?? null,
                reportedSummary: book.unnamed(document.summary.text),
                // Never sent with a rating: a message can hold what its signer would not send anyone.
                transaction: '',
                ...(document.locale ? { locale: document.locale } : {}),
                ...(network ? { network } : {}),
            },
        ],
    };
}
