// What a page asked its Ethereum wallet to sign or send, explained: the
// request as the page made it, its method and parameters, sent to the
// SignLens API with the chain the wallet said it is on, and the answer
// kept as a row for the window and the popup. Needs `fetch` and nothing of
// the browser's, so it runs in Node under test as it does in the worker.
//
// What leaves the browser is the request itself and the chain. The page's
// origin goes only with a sign-in message, whose whole point is the site
// it names, which the engine checks against it. No address is sent as
// "yours": the account a request names is the page's word (requests.ts
// says why that matters), and SignLens holds no Ethereum address of yours.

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

/**
 * Explains an `evm` request through the API, as one row. Refused before
 * anyone is asked when it is not a method that signs, or its parameters
 * are not a JSON list within bounds. Once `stop` aborts, the page went or
 * stopped waiting and nothing more is asked. The explanation is asked for
 * in `locale`, the browser's languages unless the window asked for English.
 */
export async function explainEvm(
    payload: EvmPayload,
    config: Settings,
    stop?: AbortSignal,
    locale: string[] = readerLocales(),
): Promise<Entry> {
    const { method } = payload;
    if (typeof method !== 'string' || !EVM_SIGNING.includes(method)) return failed('worker-failed-evm-method');
    if (typeof payload.params !== 'string') return failed('worker-failed-evm-request');
    if (payload.params.length > MAX_EVM_REQUEST) return failed('worker-failed-evm-too-long', { max: String(MAX_EVM_REQUEST) });
    let params: unknown;
    try {
        params = JSON.parse(payload.params);
    } catch {
        return failed('worker-failed-evm-request');
    }
    if (!Array.isArray(params)) return failed('worker-failed-evm-request');
    const chain = typeof payload.chainId === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(payload.chainId) ? payload.chainId : null;
    const site = /^https?:\/\/[^/]+$/.test(payload.origin) ? payload.origin : null;
    const request: EvmRequest = {
        method,
        params,
        ...(chain ? { chain_id: chain } : {}),
        ...(site && asksToSignIn(method, params) ? { origin: site } : {}),
        render: true,
        locale,
    };
    const document = await explainEvmRemotely(config.apiUrl, request, stop);
    // A call given up because the page went is not the API's failure.
    if (stop?.aborted) return stopped(stop.reason);
    if (isError(document)) {
        const error = withoutControls(document.error.message) || t('worker-api-error-unsaid');
        return { rows: [{ kind: 'failed', scope: 'transaction', error }] };
    }
    return {
        rows: [
            {
                kind: 'explained',
                verdict: verdictOf(document),
                text: withoutControls(document.text),
                // Nothing is read for it besides the request: no lookup tables, no simulation, no token names.
                tables: null,
                simulation: null,
                hints: [],
                capture: '',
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
