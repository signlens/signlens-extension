// The liquidity positions an Ethereum request names by their number, and
// their tokens, read from the chain (engine ADR-0023).
//
// A call to a position manager of Uniswap's or Aerodrome's says "position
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

type Rpc = 'ethereumRpcUrl' | 'baseRpcUrl';

/** A position manager: where it is, how its calls name positions, and how it is asked for one's tokens. */
interface Manager {
    address: string;
    /** The numbers of the positions a call names. */
    numbers: (data: unknown) => string[];
    /** The selector of the read that answers a position's number with its pool. */
    read: string;
    /** The word of that answer where the pool's lower token is; the higher follows it. */
    at: number;
    /**
     * Whether to ask who holds the position too (`ownerOf`). The v3 manager
     * lets anyone add to any position, and what is added is the holder's:
     * a page could have you pay into a position of its own. The v4 manager
     * lets only the holder or an account it approved add.
     */
    holder: boolean;
}

/** `ownerOf(uint256 tokenId)`. */
const OWNER_OF = '0x6352211e';

/** `modifyLiquidities(bytes unlockData, uint256 deadline)`, of the v4 manager. */
const MODIFY_LIQUIDITIES = 'dd46508f';
/** `multicall(bytes[] data)`, of the v3 manager. */
const MULTICALL = 'ac9650d8';
/** The v3 manager's calls whose first argument is a position's number: collect, increaseLiquidity, decreaseLiquidity. */
const V3_NUMBERED = new Set(['fc6f7865', '219f5d17', '0c49ccbe']);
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

/**
 * The numbers of the positions a call to the v3 manager names, in decimal,
 * each once and eight at most: the first argument of a collect, an
 * increase or a decrease, sent by itself or as one of the calls a
 * `multicall` carries.
 */
export function v3PositionNumbers(data: unknown): string[] {
    if (typeof data !== 'string' || data.length > MAX_HEX) return [];
    const hex = data.toLowerCase();
    if (!/^0x[0-9a-f]{8,}$/.test(hex)) return [];
    let calls = [hex.slice(2)];
    if (hex.startsWith(`0x${MULTICALL}`)) {
        const body = hex.slice(10);
        const offset = small(word(body, 0));
        if (offset === null || offset % 32 !== 0) return [];
        const list = body.slice((offset / 32) * 64);
        const count = small(word(list, 0));
        if (count === null || count > 16) return [];
        const items = list.slice(64);
        calls = [];
        for (let index = 0; index < count; index += 1) {
            const call = bytesAt(items, index);
            if (call === null) return [];
            calls.push(call);
        }
    }
    const found: string[] = [];
    for (const call of calls) {
        if (!V3_NUMBERED.has(call.slice(0, 8))) continue;
        const number = word(call.slice(8), 0);
        if (number === null) return [];
        const decimal = BigInt(`0x${number}`).toString(10);
        if (!found.includes(decimal)) found.push(decimal);
    }
    return found.slice(0, MAX_POSITIONS);
}

/**
 * Uniswap's position managers, Aerodrome's, and the RPC setting of their chain, by the
 * chain's number as `eth_chainId` says it. The v4 manager answers
 * `getPoolAndPositionInfo(uint256)` with the pool's key first; the v3 one
 * answers `positions(uint256)` with the two tokens third and fourth.
 */
const MANAGERS: Readonly<Record<string, { rpc: Rpc; managers: readonly Manager[] }>> = {
    '0x1': {
        rpc: 'ethereumRpcUrl',
        managers: [
            { address: '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e', numbers: positionNumbers, read: '0x7ba03aad', at: 0, holder: false },
            { address: '0xc36442b4a4522e871399cd717abdd847ab11fe88', numbers: v3PositionNumbers, read: '0x99fbab88', at: 2, holder: true },
        ],
    },
    '0x2105': {
        rpc: 'baseRpcUrl',
        managers: [
            { address: '0x7c5f5a4bbd8fd63184577525326123b519429bdc', numbers: positionNumbers, read: '0x7ba03aad', at: 0, holder: false },
            { address: '0x03a520b32c04bf3beef7beb72e919cf822ed34f1', numbers: v3PositionNumbers, read: '0x99fbab88', at: 2, holder: true },
            // Aerodrome's, made from Uniswap's v3 one: the same calls and the same answers.
            { address: '0x4857db576ee0e45f10525ec59527bfd10beec60b', numbers: v3PositionNumbers, read: '0x99fbab88', at: 2, holder: true },
        ],
    },
};

/** The pool's two tokens out of a manager's answer: two words from `at`, addresses in order. Null for any other answer. */
export function tokensOf(result: unknown, at = 0): [string, string] | null {
    if (typeof result !== 'string' || !/^0x[0-9a-fA-F]*$/.test(result) || result.length < 2 + (at + 2) * 64) return null;
    const hex = result.slice(2).toLowerCase();
    const [lower, higher] = [hex.slice(at * 64, (at + 1) * 64), hex.slice((at + 1) * 64, (at + 2) * 64)];
    if (!lower.startsWith('0'.repeat(24)) || !higher.startsWith('0'.repeat(24))) return null;
    // A pool's tokens are in order; a position that does not exist answers with none.
    if (lower.slice(24) >= higher.slice(24)) return null;
    return [`0x${lower.slice(24)}`, `0x${higher.slice(24)}`];
}

/** An address out of an answer that is one word, or null. */
export function addressOf(result: unknown): string | null {
    if (typeof result !== 'string' || !/^0x0{24}[0-9a-fA-F]{40}$/.test(result)) return null;
    return `0x${result.slice(26).toLowerCase()}`;
}

/** The tokens of a position, and after them who holds it when that was read. */
type Read = [string, string] | [string, string, string];

/**
 * For a request to send one transaction to the position manager of the
 * chain it runs on, the tokens of each position it names, as the engine
 * takes them: `{manager: {number: [lower, higher]}}`, with the holder
 * third for the v3 manager. Empty for any other
 * request, and for a position the RPC does not answer for: the engine then
 * explains the call as it does without, or refuses it.
 */
export async function positionsOf(
    method: string,
    params: readonly unknown[],
    chain: string | null,
    config: Pick<Settings, 'ethereumRpcUrl' | 'baseRpcUrl'>,
    stop?: AbortSignal,
): Promise<Record<string, Record<string, Read>>> {
    const here = chain === null ? undefined : MANAGERS[`0x${BigInt(chain).toString(16)}`];
    if (here === undefined || (method !== 'eth_sendTransaction' && method !== 'eth_signTransaction')) return {};
    const call = objectFields(params[0]);
    const to = typeof call?.to === 'string' ? call.to.toLowerCase() : null;
    const known = here.managers.find((manager) => manager.address === to);
    if (call === null || known === undefined) return {};
    const numbers = known.numbers(call.data ?? call.input);
    const rpc = config[here.rpc];
    if (numbers.length === 0 || rpc === '') return {};
    const ask = <T>(selector: string, number: string, read: (result: unknown) => T | null) => {
        const data = selector + BigInt(number).toString(16).padStart(64, '0');
        return rpcCall(rpc, 'eth_call', [{ to: known.address, data }, 'latest'], read, 8_000, stop);
    };
    const read = await Promise.all(
        numbers.map(async (number): Promise<[string, Read] | null> => {
            try {
                const [tokens, holder] = await Promise.all([
                    ask(known.read, number, (result) => tokensOf(result, known.at)),
                    // Without the holder the tokens still go: the engine explains what needs no holder.
                    known.holder ? ask(OWNER_OF, number, addressOf).catch(() => null) : null,
                ]);
                return [number, holder === null ? tokens : [...tokens, holder]];
            } catch {
                return null;
            }
        }),
    );
    const tokens = Object.fromEntries(read.filter((one): one is [string, Read] => one !== null));
    return Object.keys(tokens).length > 0 ? { [known.address]: tokens } : {};
}
