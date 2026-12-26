// The code that runs one function of a diamond (ERC-2535), read from the
// chain (engine ADR-0026).
//
// A diamond has no one implementation: it keeps, for each function, the
// contract whose code runs it (its facet), and its owner can put another
// in any of them. LI.FI's and Rango's contracts are diamonds. The engine
// explains a function of one only for the facet its description was
// reviewed against, so it has to be told which runs it now. That is read
// from where the diamond keeps it and not asked of the diamond, whose own
// answer is given by code its owner can replace too. As for a proxy
// (proxies.ts), it is read here, from the RPC the settings name.
import { evmAddress } from '../shared/evm-address.ts';
import { objectFields } from '../shared/json.ts';
import { keccak256 } from '../shared/keccak.ts';
import type { Settings } from '../shared/settings.ts';
import { callsOf, rpcOf } from './proxies.ts';
import { rpcCall } from './solana.ts';

/** The most functions a request names the facet of, as the engine takes them. */
export const MAX_FACETS = 8;

/** The place in a diamond's storage its table of facets starts from, by the standard's reference code. */
const DIAMOND_STORAGE = keccak256(new TextEncoder().encode('diamond.standard.diamond.storage'));

/** Where a diamond keeps the facet of the function `selector` (`0x` and eight digits). */
export function facetSlot(selector: string): string {
    const key = new Uint8Array(64);
    for (let place = 0; place < 4; place += 1) key[place] = Number.parseInt(selector.slice(2 + 2 * place, 4 + 2 * place), 16);
    key.set(DIAMOND_STORAGE, 32);
    return `0x${[...keccak256(key)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** The facet an entry names: its last twenty bytes, the rest being the function's place in a list. `undefined` for an empty entry, which a contract that is no diamond has; null for what is no answer. */
export function facetAddress(result: unknown): string | null | undefined {
    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(result)) return null;
    const address = result.slice(26).toLowerCase();
    return /^0+$/.test(address) ? undefined : `0x${address}`;
}

/** Each function a request calls, with its contract, in lowercase and once: only of calls that name a function. */
export function functionsCalled(method: string, params: readonly unknown[]): [string, string][] {
    const found = new Map<string, [string, string]>();
    for (const call of callsOf(method, params)) {
        const fields = objectFields(call);
        const to = evmAddress(fields?.to);
        // A wallet reads either name; one that holds both, differing, is refused by the engine.
        for (const data of [fields?.data, fields?.input]) {
            if (to === null || typeof data !== 'string' || !/^0x[0-9a-fA-F]{8}/.test(data)) continue;
            const selector = data.slice(0, 10).toLowerCase();
            found.set(`${to} ${selector}`, [to, selector]);
        }
    }
    return [...found.values()];
}

/**
 * For each function a request calls of a diamond, the facet that runs it
 * now, as the RPC of the chain it runs on says: a few at most. Empty for a
 * contract that is no diamond, and where nobody can be asked or answers:
 * the engine then refuses a description that depends on it.
 */
export async function facetsOf(
    method: string,
    params: readonly unknown[],
    chain: string | null,
    config: Pick<Settings, 'ethereumRpcUrl' | 'baseRpcUrl'>,
    stop?: AbortSignal,
): Promise<Record<string, Record<string, string>>> {
    const rpc = rpcOf(chain, config);
    const asked = functionsCalled(method, params).slice(0, MAX_FACETS);
    if (rpc === '' || asked.length === 0) return {};
    const read = await Promise.all(
        asked.map(async ([contract, selector]) => {
            try {
                const entry = await rpcCall(
                    rpc,
                    'eth_getStorageAt',
                    [contract, facetSlot(selector), 'latest'],
                    (result) => {
                        const address = facetAddress(result);
                        return address === null ? null : { address };
                    },
                    8_000,
                    stop,
                );
                return { contract, selector, address: entry.address };
            } catch {
                return { contract, selector, address: undefined };
            }
        }),
    );
    const facets: Record<string, Record<string, string>> = {};
    for (const { contract, selector, address } of read) {
        if (address !== undefined) facets[contract] = { ...facets[contract], [selector]: address };
    }
    return facets;
}
