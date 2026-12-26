// What the worker asks a Solana RPC, and reads of its answers: accounts,
// the addresses a transaction's lookup tables load, and what a token
// account holds. What is read of a transaction's own bytes is in
// shared/transaction.ts. Everything else is the engine's job; the worker is
// on the untrusted, online side and only gathers hints. Base58 is its
// own module (base58.ts), which the pages load without the rest.

export { base58Decode, base58Encode, isAddress } from '../shared/base58.ts';

import { base58Encode } from '../shared/base58.ts';
import { fromBase64 } from '../shared/base64.ts';
import { refusedEndpoint, within } from '../shared/endpoint.ts';
import { objectFields } from '../shared/json.ts';
import { withoutControls } from '../shared/text.ts';
import type { TableLookup } from '../shared/transaction.ts';
import { t } from '../shared/words.ts';

/** Owner of every address lookup table account. */
export const LOOKUP_TABLE_PROGRAM = 'AddressLookupTab1e1111111111111111111111111';

/** Size of the metadata that precedes the addresses in a table account. */
const LOOKUP_TABLE_META_SIZE = 56;

export interface LoadedAddresses {
    writable: string[];
    readonly: string[];
}

/** An account as `getMultipleAccounts` returns it with base64 data. */
export interface RpcAccount {
    owner: string;
    lamports: number;
    data: [string, string];
}

export interface TokenHolding {
    mint: string;
    owner: string;
    amount: bigint;
}

export interface Balance {
    lamports: bigint;
    token: TokenHolding | null;
}

/**
 * The addresses `lookups` load, in the order the runtime appends them to a
 * message's accounts: every table's writable addresses, then every table's
 * read-only ones. `tables` maps a table's address to its account data.
 */
export function loadedAddresses(lookups: TableLookup[], tables: Map<string, Uint8Array>): LoadedAddresses {
    const pick = (table: string, index: number): string => {
        const data = tables.get(table);
        if (!data) throw new Error(t('worker-table-missing', { table }));
        const start = LOOKUP_TABLE_META_SIZE + index * 32;
        if (start + 32 > data.length) throw new Error(t('worker-table-no-index', { table, index }));
        return base58Encode(data.subarray(start, start + 32));
    };
    return {
        writable: lookups.flatMap((l) => l.writable.map((i) => pick(l.table, i))),
        readonly: lookups.flatMap((l) => l.readonly.map((i) => pick(l.table, i))),
    };
}

/**
 * Fetches the accounts of `addresses` that are lookup tables from the RPC
 * at `url`, as a map from address to account data. Accounts that do not
 * exist or are not owned by the lookup table program are left out.
 */
export async function fetchLookupTables(url: string, addresses: string[], stop?: AbortSignal): Promise<Map<string, Uint8Array>> {
    const accounts = await multipleAccounts(url, addresses, stop);
    const tables = new Map<string, Uint8Array>();
    accounts.forEach((account, i) => {
        const address = addresses[i];
        if (account?.owner === LOOKUP_TABLE_PROGRAM && address !== undefined) tables.set(address, fromBase64(account.data[0]));
    });
    return tables;
}

/** How many accounts one `getMultipleAccounts` asks for: public endpoints block longer lists. */
export const ACCOUNTS_PER_CALL = 10;

/** How many `getMultipleAccounts` calls go out at once: forty accounts in one round trip, without a burst a public endpoint would limit. */
export const CALLS_AT_ONCE = 4;

/**
 * The accounts at `addresses` over the RPC, in order, `null` where there
 * is none: one `getMultipleAccounts` per ten, since public endpoints such
 * as publicnode refuse a longer list outright (HTTP 403, "Request
 * blocked"), {@link CALLS_AT_ONCE} of them at a time. The first call that
 * fails fails the read and stops the others. The data is base64 at the
 * confirmed commitment.
 */
export async function multipleAccounts(url: string, addresses: string[], stop?: AbortSignal): Promise<(RpcAccount | null)[]> {
    const batches: string[][] = [];
    for (let at = 0; at < addresses.length; at += ACCOUNTS_PER_CALL) batches.push(addresses.slice(at, at + ACCOUNTS_PER_CALL));
    const failed = new AbortController();
    if (stop?.aborted) failed.abort(stop.reason);
    stop?.addEventListener('abort', () => failed.abort(stop.reason), { once: true });
    const call = (batch: string[]) => {
        const read = (result: unknown) => readAccountList(objectFields(result)?.value, batch.length);
        return rpcCall(url, 'getMultipleAccounts', [batch, { encoding: 'base64', commitment: 'confirmed' }], read, 10_000, failed.signal);
    };
    const accounts: (RpcAccount | null)[] = [];
    try {
        for (let at = 0; at < batches.length; at += CALLS_AT_ONCE) {
            for (const read of await Promise.all(batches.slice(at, at + CALLS_AT_ONCE).map(call))) accounts.push(...read);
        }
    } catch (error) {
        failed.abort(error);
        throw error;
    }
    return accounts;
}

/** An account as the RPC answers one with base64 data, `null` where there is none, or `undefined` when it is not one. */
function readAccount(value: unknown): RpcAccount | null | undefined {
    if (value === null) return null;
    const { owner, lamports, data } = objectFields(value) ?? {};
    if (typeof owner !== 'string' || typeof lamports !== 'number' || !Number.isInteger(lamports) || lamports < 0) return undefined;
    if (!Array.isArray(data) || typeof data[0] !== 'string' || data[1] !== 'base64') return undefined;
    return { owner, lamports, data: [data[0], 'base64'] };
}

/** `value` as a list of accounts, `count` of them when given, or `null` when it is not one: a wrong answer is no answer. */
export function readAccountList(value: unknown, count?: number): (RpcAccount | null)[] | null {
    if (!Array.isArray(value) || (count !== undefined && value.length !== count)) return null;
    const accounts = value.map(readAccount);
    return accounts.every((account) => account !== undefined) ? accounts : null;
}

/**
 * One JSON-RPC call to the RPC at `url`, given up after `timeoutMs` or when
 * `stop` aborts: its result as `read` makes it out, or an error naming what
 * went wrong. The answer is read, not cast: one that is not JSON-RPC, or
 * whose result `read` cannot make out (`null`), is an error, never taken
 * for what was asked.
 */
export async function rpcCall<T>(
    url: string,
    method: string,
    params: unknown[],
    read: (result: unknown) => T | null,
    timeoutMs = 15_000,
    stop?: AbortSignal,
): Promise<T> {
    const refused = refusedEndpoint(url, 'RPC');
    if (refused) throw new Error(refused);
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: within(timeoutMs, stop),
    });
    if (!response.ok) throw await refusal(url, response);
    const host = new URL(url).host;
    const body = objectFields(await response.json().catch(() => null));
    if (!body) throw new Error(t('worker-rpc-not-json-rpc', { host }));
    if (body.error !== undefined && body.error !== null) {
        const said = objectFields(body.error)?.message;
        throw new Error(
            typeof said === 'string' && said.trim()
                ? t('worker-rpc-error', { said: withoutControls(said).slice(0, 200) })
                : t('worker-rpc-error-unsaid'),
        );
    }
    const result = read(body.result);
    if (result === null) throw new Error(t('worker-rpc-other', { host, method }));
    return result;
}

/** An HTTP answer that is not JSON-RPC, as an error naming the host and quoting what it said. */
export async function refusal(url: string, response: Response): Promise<Error> {
    const said = withoutControls(await response.text().catch(() => ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
    let host: string | null = null;
    try {
        host = new URL(url).hostname;
    } catch {
        // Not a URL: named as what it is, the RPC.
    }
    // The status is a code, not a count: written as it is, never as a number in the reader's digits.
    const status = String(response.status);
    if (host === null)
        return new Error(said ? t('worker-rpc-unnamed-http-said', { status, said }) : t('worker-rpc-unnamed-http', { status }));
    return new Error(said ? t('worker-rpc-http-said', { host, status, said }) : t('worker-rpc-http', { host, status }));
}

/** The SPL Token and Token-2022 programs, which own token accounts and mints alike. */
export const TOKEN_PROGRAMS: ReadonlySet<string> = new Set([
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
]);

/** A token account's size without extensions; Token-2022 puts the account type right after. */
const TOKEN_ACCOUNT_SIZE = 165;
/** Token-2022's account type byte for a token account; a mint has 1, and both may be this long. */
const TOKEN_ACCOUNT_TYPE = 2;

/**
 * What an RPC account is for balances: its lamports, and the token it
 * holds when it is a token account: the mint, the owner and the amount.
 * A Token-2022 mint with extensions is as long as a token account, so
 * length alone does not tell them apart: a legacy token account is exactly
 * 165 bytes, and a Token-2022 one says what it is in byte 165.
 */
export function tokenBalance(account: RpcAccount | null | undefined): Balance | null {
    if (!account) return null;
    const data = fromBase64(account.data[0]);
    const isTokenAccount =
        TOKEN_PROGRAMS.has(account.owner) &&
        (data.length === TOKEN_ACCOUNT_SIZE || (data.length > TOKEN_ACCOUNT_SIZE && data[TOKEN_ACCOUNT_SIZE] === TOKEN_ACCOUNT_TYPE));
    const token = isTokenAccount
        ? {
              mint: base58Encode(data.subarray(0, 32)),
              owner: base58Encode(data.subarray(32, 64)),
              amount: new DataView(data.buffer, data.byteOffset + 64, 8).getBigUint64(0, true),
          }
        : null;
    return { lamports: BigInt(account.lamports), token };
}
