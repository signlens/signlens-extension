// The code a proxy points to, read from the chain (engine ADR-0023).
//
// The engine explains a contract behind a proxy only for the code its
// description was reviewed against, so it has to be told which code the
// proxy runs now. That is read here, in the worker, from the RPC the
// settings name for the chain: the one storage slot in which a proxy of
// the usual kind (EIP-1967) keeps its implementation. It was read through
// the wallet in the page, which shares its world with the site: a page
// could answer in the wallet's place and have a contract explained for
// code it no longer runs.
import { evmAddress } from '../shared/evm-address.ts';
import { objectFields } from '../shared/json.ts';
import type { Settings } from '../shared/settings.ts';
import { rpcCall } from './solana.ts';

/** The most proxies a request says the implementation of, as the engine takes them. */
export const MAX_IMPLEMENTATIONS = 8;

/** Where a proxy keeps the address of its implementation (EIP-1967): the Keccak-256 of "eip1967.proxy.implementation", less one. */
export const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/** The RPC setting of each chain a proxy is read on, by the chain's number as `eth_chainId` says it. */
const RPCS: Readonly<Record<string, 'ethereumRpcUrl' | 'baseRpcUrl'>> = { '0x1': 'ethereumRpcUrl', '0x2105': 'baseRpcUrl' };

/** The calls a request sends, as the page made them: a transaction is one, a batch lists its own. */
export function callsOf(method: string, params: readonly unknown[]): readonly unknown[] {
    const [first] = params;
    if (method === 'eth_sendTransaction' || method === 'eth_signTransaction') return [first];
    const calls = method === 'wallet_sendCalls' ? objectFields(first)?.calls : [];
    return Array.isArray(calls) ? calls : [];
}

/**
 * The contracts a request to send calls, in lowercase, each once: a
 * transaction's `to`, or each call's of a batch.
 */
export function callees(method: string, params: readonly unknown[]): string[] {
    const found = callsOf(method, params)
        .map((call) => evmAddress(objectFields(call)?.to))
        .filter((to): to is string => to !== null);
    return [...new Set(found)];
}

/** The RPC the settings name for the chain the wallet is on; empty when they name none. */
export function rpcOf(chain: string | null, config: Pick<Settings, 'ethereumRpcUrl' | 'baseRpcUrl'>): string {
    const setting = chain === null ? undefined : RPCS[`0x${BigInt(chain).toString(16)}`];
    return setting === undefined ? '' : config[setting];
}

/** The address a storage slot holds, when it holds one and nothing else: twelve bytes of zero, then twenty that are not all zero. Null for any other answer, and for an empty slot: a contract that is no such proxy. */
export function slotAddress(result: unknown): string | null | undefined {
    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(result)) return null;
    const word = result.slice(2).toLowerCase();
    if (!word.startsWith('0'.repeat(24))) return null;
    // `undefined` is an answer, and says "no proxy"; `null` is no answer.
    return /^0+$/.test(word) ? undefined : `0x${word.slice(24)}`;
}

/**
 * For each contract a request to send calls that is a proxy of the usual
 * kind, the implementation it points to now, as the RPC of the wallet's
 * chain says: a few at most. Empty for a request that calls no contract,
 * on a chain the settings name no RPC for, and for a contract the RPC does
 * not answer for: the engine then refuses a description that depends on it.
 */
export async function implementationsOf(
    method: string,
    params: readonly unknown[],
    chain: string | null,
    config: Pick<Settings, 'ethereumRpcUrl' | 'baseRpcUrl'>,
    stop?: AbortSignal,
): Promise<Record<string, string>> {
    const rpc = rpcOf(chain, config);
    const asked = callees(method, params).slice(0, MAX_IMPLEMENTATIONS);
    if (rpc === '' || asked.length === 0) return {};
    const read = await Promise.all(
        asked.map(async (callee): Promise<[string, string] | null> => {
            try {
                // An empty slot is read as `{ none: true }`: `rpcCall` takes null for "not what was asked".
                const slot = await rpcCall(
                    rpc,
                    'eth_getStorageAt',
                    [callee, IMPLEMENTATION_SLOT, 'latest'],
                    (result) => {
                        const address = slotAddress(result);
                        return address === null ? null : { address };
                    },
                    8_000,
                    stop,
                );
                return slot.address === undefined ? null : [callee, slot.address];
            } catch {
                return null;
            }
        }),
    );
    return Object.fromEntries(read.filter((one): one is [string, string] => one !== null));
}
