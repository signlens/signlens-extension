// What a page asked its Ethereum wallet to sign or send, explained: the
// request as the page made it, its method and parameters, sent to the
// SignLens API with the chain the wallet said it is on, and the answer
// kept as a row for the window and the popup. Needs `fetch` and nothing of
// the browser's, so it runs in Node under test as it does in the worker.
//
// What leaves the browser is the request itself, the chain, your
// Ethereum addresses, so that the explanation can say "you", and for a
// contract the request calls that is a proxy, the implementation it
// points to, which the page read from the wallet's node. The page's
// origin goes only with a sign-in message, whose whole point is the site
// it names, which the engine checks against it. An address is yours when
// your settings have it, never because a request names it: that is the
// page's word (requests.ts says why that matters).

import { evmAddress } from '../shared/evm-address.ts';
import { objectFields } from '../shared/json.ts';
import { type EvmPayload, MAX_EVM_REQUEST } from '../shared/messages.ts';
import { type Entry, failed } from '../shared/model.ts';
import type { Settings } from '../shared/settings.ts';
import { withoutControls } from '../shared/text.ts';
import { isError } from '../shared/types.ts';
import { verdictOf } from '../shared/verdict.ts';
import { t } from '../shared/words.ts';
import { type EvmRequest, explainEvmRemotely } from './api.ts';
import { stopped } from './explain.ts';
import { readerLocales } from './locale.ts';
import { positionsOf } from './positions.ts';

/** The wallet methods that sign or send, which SignLens stands before: as the engine has them (`signlens-evm-decode`), and as injected.ts does. */
export const EVM_SIGNING: readonly string[] = [
    'personal_sign',
    'eth_sign',
    'eth_signTypedData',
    'eth_signTypedData_v1',
    'eth_signTypedData_v3',
    'eth_signTypedData_v4',
    'eth_sendTransaction',
    'eth_signTransaction',
    'wallet_sendCalls',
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
        if (method === 'eth_sendTransaction' || method === 'eth_signTransaction' || method === 'wallet_sendCalls') {
            named = objectFields(first)?.from;
        } else if (method === 'personal_sign') {
            named = evmAddress(first) !== null && evmAddress(second) === null ? first : second;
        } else if (EVM_SIGNING.includes(method)) {
            named = first;
        }
    }
    return evmAddress(named) ?? evmAddress(payload.account);
}

/** The most proxies a request says the implementation of, as the engine takes them. */
const MAX_IMPLEMENTATIONS = 8;

/**
 * The contracts a request to send calls, in lowercase: a transaction's
 * `to`, or each call's of a batch.
 */
function callees(method: string, params: readonly unknown[]): string[] {
    const [first] = params;
    const calls =
        method === 'wallet_sendCalls'
            ? objectFields(first)?.calls
            : method === 'eth_sendTransaction' || method === 'eth_signTransaction'
              ? [first]
              : [];
    if (!Array.isArray(calls)) return [];
    const found = calls.map((call) => evmAddress(objectFields(call)?.to)).filter((to): to is string => to !== null);
    return [...new Set(found)];
}

/**
 * What the page said each proxy the request calls points to, kept only
 * for the contracts the request does call and when both are addresses: a
 * few at most. The page read it from the wallet's node, so it is the
 * page's word, as the chain is; the engine explains a contract behind a
 * proxy only when this names the code its description was reviewed for,
 * and refuses it otherwise.
 */
export function implementationsOf(payload: EvmPayload): Record<string, string> {
    const params = parameters(payload);
    const said = objectFields(payload.implementations);
    if (params === null || said === null || typeof payload.method !== 'string') return {};
    const kept: Record<string, string> = {};
    for (const callee of callees(payload.method, params).slice(0, MAX_IMPLEMENTATIONS)) {
        // As the page wrote the contract's address, in whatever case.
        const [, implementation] = Object.entries(said).find(([proxy]) => evmAddress(proxy) === callee) ?? [];
        const address = evmAddress(implementation);
        if (address !== null) kept[callee] = address;
    }
    return kept;
}

/** Who "you" are in an `evm` request: the address that signs, when it is yours, and your other Ethereum addresses. */
export interface EvmOwn {
    account: string | null;
    others: readonly string[];
}

/**
 * A request as `signlens explain-evm` reads it, to save: what the API was
 * asked, without the wording it was asked in, and under `captured`, which
 * the engine does not read, when and from which site.
 */
function captureOf(request: EvmRequest, site: string | null): string {
    const { render: _render, locale: _locale, ...asked } = request;
    const captured = { by: 'the SignLens extension, before signing', at: new Date().toISOString(), ...(site ? { site } : {}) };
    return `${JSON.stringify({ captured, ...asked }, null, 2)}\n`;
}

/**
 * Explains an `evm` request through the API, as one row, for `own`. Refused before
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
): Promise<Entry> {
    const { method } = payload;
    if (typeof method !== 'string' || !EVM_SIGNING.includes(method)) return failed('worker-failed-evm-method');
    if (typeof payload.params !== 'string') return failed('worker-failed-evm-request');
    if (payload.params.length > MAX_EVM_REQUEST) return failed('worker-failed-evm-too-long', { max: String(MAX_EVM_REQUEST) });
    const params = parameters(payload);
    if (params === null) return failed('worker-failed-evm-request');
    const implementations = implementationsOf(payload);
    const chain = typeof payload.chainId === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(payload.chainId) ? payload.chainId : null;
    const site = /^https?:\/\/[^/]+$/.test(payload.origin) ? payload.origin : null;
    // What the call names by number and does not say: read from the RPC, here and not in the page.
    const positions = await positionsOf(method, params, chain, config, stop);
    if (stop?.aborted) return stopped(stop.reason);
    const request: EvmRequest = {
        method,
        params,
        ...(chain ? { chain_id: chain } : {}),
        ...(site && asksToSignIn(method, params) ? { origin: site } : {}),
        ...(own.account ? { account: own.account } : {}),
        ...(own.others.length > 0 ? { own_accounts: [...own.others] } : {}),
        ...(Object.keys(implementations).length > 0 ? { implementations } : {}),
        ...(Object.keys(positions).length > 0 ? { positions } : {}),
        render: true,
        locale,
    };
    const capture = captureOf(request, site);
    const document = await explainEvmRemotely(config.apiUrl, request, stop);
    // A call given up because the page went is not the API's failure.
    if (stop?.aborted) return stopped(stop.reason);
    if (isError(document)) {
        const error = withoutControls(document.error.message) || t('worker-api-error-unsaid');
        // Not explained, and still there to save.
        return { rows: [{ kind: 'failed', scope: 'transaction', error, capture }] };
    }
    return {
        rows: [
            {
                kind: 'explained',
                verdict: verdictOf(document),
                text: withoutControls(document.text),
                // Nothing is shown as read for it: no lookup tables, no simulation, no token names. A position's tokens, when read, are in the explanation as a claim.
                tables: null,
                simulation: null,
                hints: [],
                capture,
                summary: document.summary,
                actions: document.actions,
                findings: document.findings,
                effects: document.effects,
                sections: document.sections,
                // What a rating names it by: the digest that is signed, as the API's feedback takes one. A transaction, which the wallet builds, has none.
                digest: document.raw?.digest?.replace(/^0x/, '') ?? null,
                reportedSummary: document.summary.text,
                // Never sent with a rating: a message can hold what its signer would not send anyone.
                transaction: '',
                ...(document.locale ? { locale: document.locale } : {}),
            },
        ],
    };
}
