// What an Ethereum transaction would do if it ran now, as the RPC in the
// settings says: the node runs it without a signature
// (`eth_simulateV1`) and returns the events it would leave, moves of the
// chain's own token among them. Read here are those of the account that
// asks: what would leave and reach it, and who would be allowed to take
// from it later. The engine shows them as a claim and holds them against
// its explanation; a call it does not explain stays blocked whatever they
// say (engine ADR-0027), since a contract can act differently once it is
// signed for.
//
// The RPC sees the sender's address and the whole call, so it is asked
// only while "Simulate over the RPC" is on.

import { within } from '../shared/endpoint.ts';
import { evmAddress } from '../shared/evm-address.ts';
import { objectFields } from '../shared/json.ts';
import type { Settings } from '../shared/settings.ts';
import { withoutControls } from '../shared/text.ts';
import { t } from '../shared/words.ts';
import type { EvmSimulation } from './api.ts';
import { callsOf, rpcOf } from './proxies.ts';
import { rpcCall } from './solana.ts';

/** The most changes of each kind that are sent, as the engine takes them. */
export const MAX_CHANGES = 32;
/** The most calls of one batch that are run: as many as the engine explains. */
const MAX_CALLS = 64;
/** The most permissions looked up to learn what was allowed before. */
const MAX_LOOKED_UP = 8;
/** How long all that is asked may take, in milliseconds: the window waits for it. */
const TIMEOUT_MS = 8_000;

/** Where a node says the chain's own token moved, as if it were a token there. */
const NATIVE = `0x${'e'.repeat(40)}`;
/** Wrapped ether, on Ethereum and on Base: wrapping and unwrapping leave events of their own and no `Transfer`. */
const WETH: Readonly<Record<string, string>> = {
    '0x1': '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
    '0x2105': '0x4200000000000000000000000000000000000006',
};
/** CryptoKitties, on Ethereum: older than the standard, its `Transfer` holds who and which in its data. */
const KITTIES = '0x06012c8cf97bead5deae237070f9587f8e7a266d';
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';

/** The events read, by the hash of their signature. */
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const TRANSFER_SINGLE = '0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62';
const TRANSFER_BATCH = '0x4a39dc06d4c0dbc64b70af90fd698a233a518aa5d07e595d983b8c0526c8f7fb';
const DEPOSIT = '0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c';
const WITHDRAWAL = '0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65';
const APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
const APPROVAL_FOR_ALL = '0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31';
/** Permit2's `Approval` and `Permit`: the owner, the token, the spender, then the amount. */
const PERMIT2_GIVEN = new Set([
    '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b',
    '0xc6a377bfc4eb120024a8ac08eef205be16b817020812c73223e81d1bdb9708ec',
]);
/** `allowance(address owner, address spender)`. */
const ALLOWANCE = '0xdd62ed3e';

/** One event, its data in words. */
interface Log {
    address: string;
    topics: string[];
    data: bigint[];
}

/** One call a node ran: why it failed, or the events it left. */
interface Ran {
    failure: string | null;
    logs: Log[];
}

type Allowed = NonNullable<EvmSimulation['allowances']>[number];

/** An event out of a node's answer, or null when it is not one. Data that is not whole words is no event read here. */
function logOf(value: unknown): Log | null {
    const log = objectFields(value);
    const address = evmAddress(log?.address);
    if (!log || address === null || !Array.isArray(log.topics) || typeof log.data !== 'string') return null;
    const topics = log.topics.filter((topic): topic is string => typeof topic === 'string' && /^0x[0-9a-fA-F]{64}$/.test(topic));
    if (topics.length !== log.topics.length || !/^0x[0-9a-fA-F]*$/.test(log.data)) return null;
    const words = (log.data.length - 2) % 64 === 0 ? (log.data.slice(2).match(/.{64}/g) ?? []) : [];
    return { address, topics: topics.map((topic) => topic.toLowerCase()), data: words.map((word) => BigInt(`0x${word}`)) };
}

/** The calls of an `eth_simulateV1` answer, `count` of them, or null when it is not one. */
export function readRan(result: unknown, count: number): Ran[] | null {
    const calls = Array.isArray(result) ? objectFields(result[0])?.calls : undefined;
    if (!Array.isArray(calls) || calls.length !== count) return null;
    const read = calls.map((value): Ran | null => {
        const call = objectFields(value);
        if (call?.status === '0x1') {
            const logs = Array.isArray(call.logs) ? call.logs.map(logOf) : [null];
            return logs.every((log) => log !== null) ? { failure: null, logs } : null;
        }
        if (call?.status !== '0x0') return null;
        const said = objectFields(call.error)?.message;
        // Half of a character, cut here or sent so, is not strict JSON: the API would refuse the whole request.
        const failure =
            typeof said === 'string'
                ? withoutControls(said)
                      .trim()
                      .slice(0, 200)
                      .replace(/\p{Surrogate}/gu, '\ufffd')
                : '';
        return { failure: failure || 'execution reverted', logs: [] };
    });
    return read.every((call) => call !== null) ? read : null;
}

/** The address a topic holds. */
const party = (topic: string | undefined): string => `0x${(topic ?? '').slice(26)}`;

/** The list a word of `data` points to, as `TransferBatch` has two; empty when it is not all there. */
function listAt(data: readonly bigint[], index: number): bigint[] {
    const at = Number((data[index] ?? 0n) / 32n);
    const length = data[at];
    if (length === undefined || length > BigInt(data.length - at - 1)) return [];
    return data.slice(at + 1, at + 1 + Number(length));
}

/** More than this a balance does not change by, whatever a token says; the engine counts in as many bits. */
const MOST = 2n ** 127n - 1n;
const bounded = (delta: bigint): string => String(delta > MOST ? MOST : delta < -MOST ? -MOST : delta);

/** Everything the events say of one account: net changes by token, '' for the chain's own, and by NFT, and the permissions in force at the end. */
export interface Found {
    tokens: Map<string, bigint>;
    items: Map<string, bigint>;
    /** `direct`: given to the spender at the token itself, which can say how much it was before. */
    permissions: { allowed: Allowed; direct: boolean }[];
}

/** What the events say of `me`. */
export function readChanges(logs: readonly Log[], me: string, chain: string): Found {
    const tokens = new Map<string, bigint>();
    const items = new Map<string, bigint>();
    const permissions = new Map<string, Found['permissions'][number]>();
    const add = (to: Map<string, bigint>, key: string, amount: bigint) => to.set(key, (to.get(key) ?? 0n) + amount);
    const move = (to: Map<string, bigint>, key: string, amount: bigint, from: string, reaches: string) => {
        if (from === me) add(to, key, -amount);
        if (reaches === me) add(to, key, amount);
    };
    const allow = (key: string, given: boolean, allowed: Allowed, direct = true) => {
        // What a later event says of the same permission takes the earlier one's place.
        permissions.delete(key);
        if (given) permissions.set(key, { allowed, direct });
    };
    for (const { address, topics, data } of logs) {
        const [event, first, second, third] = topics;
        const [amount = 0n] = data;
        const [from, to] = [party(first), party(second)];
        if (event === TRANSFER && topics.length === 3 && data.length === 1) {
            move(tokens, address === NATIVE ? '' : address, amount, from, to);
        } else if (event === TRANSFER && topics.length === 4) {
            move(items, `${address} ${BigInt(third ?? 0)}`, 1n, from, to);
        } else if (event === TRANSFER && chain === '0x1' && address === KITTIES && topics.length === 1 && data.length === 3) {
            const [leaves = 0n, reaches = 0n, kitty = 0n] = data;
            const whole = (who: bigint) => `0x${who.toString(16).padStart(40, '0')}`;
            move(items, `${address} ${kitty}`, 1n, whole(leaves), whole(reaches));
        } else if (event === TRANSFER_SINGLE && topics.length === 4 && data.length === 2) {
            move(items, `${address} ${amount}`, data[1] ?? 0n, to, party(third));
        } else if (event === TRANSFER_BATCH && topics.length === 4) {
            const counts = listAt(data, 1);
            for (const [index, id] of listAt(data, 0).entries()) move(items, `${address} ${id}`, counts[index] ?? 0n, to, party(third));
        } else if (address === WETH[chain] && (event === DEPOSIT || event === WITHDRAWAL) && from === me) {
            add(tokens, address, event === DEPOSIT ? amount : -amount);
        } else if (event === APPROVAL && from === me && topics.length === 3) {
            allow(`${address} ${to}`, amount > 0n, { contract: address, spender: to, amount: String(amount) });
        } else if (event === APPROVAL && from === me && topics.length === 4) {
            // An item has one such permission, and none when it names nobody.
            const id = String(BigInt(third ?? 0));
            allow(`${address} #${id}`, !/^0x0{40}$/.test(to), { contract: address, spender: to, id });
        } else if (event === APPROVAL_FOR_ALL && from === me && topics.length === 3) {
            allow(`${address} ${to} all`, amount > 0n, { contract: address, spender: to });
        } else if (address === PERMIT2 && event !== undefined && PERMIT2_GIVEN.has(event) && from === me && topics.length === 4) {
            const spender = party(third);
            allow(`${PERMIT2} ${to} ${spender}`, amount > 0n, { contract: to, spender, amount: String(amount) }, false);
        }
    }
    return { tokens, items, permissions: [...permissions.values()] };
}

/**
 * What is sent of it, at most `MAX_CHANGES` of a kind and the rest
 * counted: what leaves first, and of that the chain's own token and
 * wrapped ether, which no number of worthless tokens pushes out.
 */
export function changesOf({ tokens, items, permissions }: Found, chain: string): Required<Omit<EvmSimulation, 'failure'>> {
    const moved = (all: Map<string, bigint>) => {
        const rank = ([key, delta]: [string, bigint]) => (delta > 0n ? 2 : 0) + (key === '' || key === WETH[chain] ? 0 : 1);
        return [...all].filter(([, delta]) => delta !== 0n).sort((a, b) => rank(a) - rank(b));
    };
    const [ofTokens, ofItems] = [moved(tokens), moved(items)];
    return {
        changes: ofTokens.slice(0, MAX_CHANGES).map(([token, delta]) => ({ ...(token ? { token } : {}), delta: bounded(delta) })),
        items: ofItems.slice(0, MAX_CHANGES).map(([key, delta]) => {
            const [collection = '', id = ''] = key.split(' ');
            return { collection, id, delta: bounded(delta) };
        }),
        allowances: permissions.slice(0, MAX_CHANGES).map(({ allowed }) => allowed),
        omitted: [ofTokens, ofItems, permissions].reduce((sum, all) => sum + Math.max(0, all.length - MAX_CHANGES), 0),
    };
}

/**
 * Whether a transaction makes the account run a contract's code (EIP-7702),
 * as the engine reads it, which refuses one. The code would run in the call,
 * so a run without it is of another transaction. Any kind but the plain
 * three counts: what it is cannot be said here.
 */
function handsOverCode({ authorizationList: list, type }: Record<string, unknown>): boolean {
    if (list !== undefined && list !== null && !(Array.isArray(list) && list.length === 0)) return true;
    return type !== undefined && type !== null && !/^(?:0x)?0*[0-2]$/i.test(String(type));
}

/**
 * A call as a node takes it, or null when what the page wrote is not
 * plain: the engine reads the request by its own rules, and a preview of
 * another call than the one explained would be worse than none.
 */
function callOf(value: unknown, from: string): Record<string, string> | null {
    const call = objectFields(value);
    const to = evmAddress(call?.to);
    if (!call || to === null || handsOverCode(call)) return null;
    const { value: sent = '0x0', data, input } = call;
    if (typeof data === 'string' && typeof input === 'string' && data.toLowerCase() !== input.toLowerCase()) return null;
    const given = data ?? input ?? '0x';
    if (typeof sent !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(sent)) return null;
    if (typeof given !== 'string' || !/^(?:0x(?:[0-9a-fA-F]{2})*)?$/.test(given)) return null;
    return { from, to, value: `0x${BigInt(sent).toString(16)}`, input: given || '0x' };
}

/** What a preview came to: the simulation, or why there is none. */
export type Preview = { simulation: EvmSimulation } | { unavailable: string };

/**
 * What the RPC of the chain a request to send runs on (`chainOf`) says it
 * would do to the account that sends it. Null when there is nothing to
 * ask: another kind of request, simulation off, no RPC for the chain, or
 * a call that is not written plainly, or none of your addresses that
 * sends it (`account`). The calls of a batch run one after the other, each
 * on what the ones before it left. One that fails fails a batch, unless a
 * wallet may run it call by call and an earlier one takes something: that
 * would be gone, so the batch is not said to do nothing.
 */
export async function previewOf(
    method: string,
    params: readonly unknown[],
    chain: string | null,
    account: string | null,
    config: Pick<Settings, 'ethereumRpcUrl' | 'baseRpcUrl' | 'simulate'>,
    stop?: AbortSignal,
): Promise<Preview | null> {
    const rpc = rpcOf(chain, config);
    const asked = callsOf(method, params);
    if (!config.simulate || chain === null || account === null || rpc === '' || asked.length === 0 || asked.length > MAX_CALLS) return null;
    const calls = asked.map((call) => callOf(call, account));
    if (!calls.every((call) => call !== null)) return null;
    // A batch's own fields are read too: a list there is no plainer than one in a call.
    if (handsOverCode({ ...objectFields(params[0]), type: undefined })) return null;
    const until = within(TIMEOUT_MS, stop);
    try {
        const run = { blockStateCalls: [{ calls }], traceTransfers: true, validation: false };
        const ran = await rpcCall(rpc, 'eth_simulateV1', [run, 'latest'], (result) => readRan(result, calls.length), TIMEOUT_MS, until);
        const fails = ran.findIndex((call) => call.failure !== null);
        const before = fails < 0 ? ran : ran.slice(0, fails);
        const logs = before.flatMap((call) => call.logs);
        const found = readChanges(logs, account, chain);
        if (fails >= 0) {
            const takes = [found.tokens, found.items].some((all) => [...all.values()].some((delta) => delta < 0n));
            if (takes && objectFields(params[0])?.atomicRequired !== true) {
                return { unavailable: t('worker-preview-call-fails', { at: fails + 1, count: calls.length }) };
            }
            return { simulation: { failure: ran[fails]?.failure ?? null } };
        }
        // A node that leaves out the chain's own token would show a payment as no change.
        const pays = calls.some((call) => call.to !== account && BigInt(call.value ?? 0) > 0n);
        if (pays && !logs.some(({ address, topics }) => address === NATIVE && topics[0] === TRANSFER && party(topics[1]) === account)) {
            return { unavailable: t('worker-preview-no-ether') };
        }
        const permissions = await given(found.permissions, account, rpc, until);
        return { simulation: { failure: null, ...changesOf({ ...found, permissions }, chain) } };
    } catch (error) {
        return { unavailable: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * Of the permissions the events name, those that are more than was allowed
 * before. Many tokens leave an `Approval` with what is left when a spender
 * takes a part of what it was allowed: nothing is given then. One whose
 * earlier amount the RPC does not say is kept.
 */
async function given(permissions: Found['permissions'], me: string, rpc: string, until: AbortSignal): Promise<Found['permissions']> {
    const padded = (address: string) => address.slice(2).padStart(64, '0');
    let left = MAX_LOOKED_UP;
    const kept = await Promise.all(
        permissions.map(async ({ allowed, direct }): Promise<boolean> => {
            // One given through Permit2 is not what the token itself allows, and none is left there when a part is taken.
            if (!direct || allowed.amount === undefined || left === 0) return true;
            left -= 1;
            const data = ALLOWANCE + padded(me) + padded(allowed.spender);
            const amount = (result: unknown) => (typeof result === 'string' && /^0x[0-9a-fA-F]{64}$/.test(result) ? BigInt(result) : null);
            const before = await rpcCall(rpc, 'eth_call', [{ to: allowed.contract, data }, 'latest'], amount, TIMEOUT_MS, until).catch(
                () => 0n,
            );
            return BigInt(allowed.amount) > before;
        }),
    );
    return permissions.filter((_, index) => kept[index]);
}
