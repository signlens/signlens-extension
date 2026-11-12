// The liquidity positions an Ethereum request names by their number, and
// their tokens, read from the chain (engine ADR-0023).
//
// A call to one of Uniswap's v4 position managers says "position
// #1373654" and not which two tokens it holds: those are in the
// manager's storage. The engine explains such a call fully only with
// them. They are read here, in the worker, from the RPC the settings
// name for the chain, and never through the page, which shares its world
// with the site and could answer for the wallet.
import { objectFields } from '../shared/json.ts';
import type { Settings } from '../shared/settings.ts';
import { rpcCall } from './solana.ts';

/** The most positions read for one request, as the engine takes them. */
export const MAX_POSITIONS = 8;

/** Uniswap's v4 position manager and the RPC setting of its chain, by the chain's number as `eth_chainId` says it. */
const MANAGERS: Readonly<Record<string, { manager: string; rpc: 'ethereumRpcUrl' | 'baseRpcUrl' }>> = {
    '0x1': {
        manager: '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e',
        rpc: 'ethereumRpcUrl',
    },
    '0x2105': {
        manager: '0x7c5f5a4bbd8fd63184577525326123b519429bdc',
        rpc: 'baseRpcUrl',
    },
};

/** `modifyLiquidities(bytes unlockData, uint256 deadline)`. */
const MODIFY_LIQUIDITIES = 'dd46508f';
/** `getPoolAndPositionInfo(uint256 tokenId)`. */
const POOL_AND_POSITION = '0x7ba03aad';
/** The actions whose first parameter is a position's number: increase, decrease, burn. */
const NUMBERED = new Set([0x00, 0x01, 0x03]);
/** The longest calldata looked into: a plan is a few kilobytes. */
const MAX_HEX = 64_000;

/** The 32-byte word at `index` of `hex` (no `0x`), or null when it is not all there. */
function word(hex: string, index: number): string | null {
    const at = index * 64;
    return at >= 0 && at + 64 <= hex.length ? hex.slice(at, at + 64) : null;
}

/** A word as an offset or a length in bytes: null when it is not a small number. */
function small(text: string | null): number | null {
    if (text === null || !/^0{52}[0-9a-f]{12}$/.test(text)) return null;
    return Number.parseInt(text.slice(52), 16);
}

/** The bytes (as hex) of the dynamic `bytes` whose offset is the word at `index` of `hex`. */
function bytesAt(hex: string, index: number): string | null {
    const offset = small(word(hex, index));
    if (offset === null || offset % 32 !== 0) return null;
    const from = (offset / 32) * 64;
    const length = small(word(hex.slice(from), 0));
    if (length === null) return null;
    const body = hex.slice(from + 64, from + 64 + length * 2);
    return body.length === length * 2 ? body : null;
}

/**
 * The numbers of the positions a `modifyLiquidities` plan acts on, in
 * decimal, each once and eight at most: the first parameter of every
 * action that adds to a position, takes out of one or burns one. Calldata
 * that is not such a plan, to the byte looked at, names none.
 */
export function positionNumbers(data: unknown): string[] {
    if (typeof data !== 'string' || data.length > MAX_HEX) return [];
    const hex = data.toLowerCase();
    if (!/^0x[0-9a-f]*$/.test(hex) || !hex.startsWith(`0x${MODIFY_LIQUIDITIES}`)) return [];
    // unlockData = abi.encode(bytes actions, bytes[] params)
    const unlock = bytesAt(hex.slice(10), 0);
    if (unlock === null) return [];
    const actions = bytesAt(unlock, 0);
    const paramsOffset = small(word(unlock, 1));
    if (actions === null || paramsOffset === null || paramsOffset % 32 !== 0) return [];
    const params = unlock.slice((paramsOffset / 32) * 64);
    const count = small(word(params, 0));
    if (count === null || count * 2 !== actions.length) return [];
    const items = params.slice(64);
    const found: string[] = [];
    for (let index = 0; index < count; index += 1) {
        const action = Number.parseInt(actions.slice(index * 2, index * 2 + 2), 16);
        if (!NUMBERED.has(action)) continue;
        const parameters = bytesAt(items, index);
        const number = parameters === null ? null : word(parameters, 0);
        if (number === null) return [];
        const decimal = BigInt(`0x${number}`).toString(10);
        if (!found.includes(decimal)) found.push(decimal);
    }
    return found.slice(0, MAX_POSITIONS);
}

/** The pool's two tokens out of the manager's answer: the first two words, addresses in order. Null for any other answer. */
export function tokensOf(result: unknown): [string, string] | null {
    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]{128,}$/.test(result)) return null;
    const hex = result.slice(2).toLowerCase();
    const [lower, higher] = [hex.slice(0, 64), hex.slice(64, 128)];
    if (!lower.startsWith('0'.repeat(24)) || !higher.startsWith('0'.repeat(24))) return null;
    // A pool's tokens are in order; a position that does not exist answers with none.
    if (lower.slice(24) >= higher.slice(24)) return null;
    return [`0x${lower.slice(24)}`, `0x${higher.slice(24)}`];
}

/**
 * For a request to send one transaction to the position manager of the
 * wallet's chain, the tokens of each position it names, as the engine
 * takes them: `{manager: {number: [lower, higher]}}`. Empty for any other
 * request, and for a position the RPC does not answer for: the engine then
 * explains the call as it does without, or refuses it.
 */
export async function positionsOf(
    method: string,
    params: readonly unknown[],
    chain: string | null,
    config: Pick<Settings, 'ethereumRpcUrl' | 'baseRpcUrl'>,
    stop?: AbortSignal,
): Promise<Record<string, Record<string, [string, string]>>> {
    const known = chain === null ? undefined : MANAGERS[`0x${BigInt(chain).toString(16)}`];
    if (known === undefined || (method !== 'eth_sendTransaction' && method !== 'eth_signTransaction')) return {};
    const call = objectFields(params[0]);
    if (typeof call?.to !== 'string' || call.to.toLowerCase() !== known.manager) return {};
    const numbers = positionNumbers(call.data ?? call.input);
    const rpc = config[known.rpc];
    if (numbers.length === 0 || rpc === '') return {};
    const read = await Promise.all(
        numbers.map(async (number): Promise<[string, [string, string]] | null> => {
            const data = POOL_AND_POSITION + BigInt(number).toString(16).padStart(64, '0');
            try {
                return [number, await rpcCall(rpc, 'eth_call', [{ to: known.manager, data }, 'latest'], tokensOf, 8_000, stop)];
            } catch {
                return null;
            }
        }),
    );
    const tokens = Object.fromEntries(read.filter((one): one is [string, [string, string]] => one !== null));
    return Object.keys(tokens).length > 0 ? { [known.manager]: tokens } : {};
}
