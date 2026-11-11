// Ethereum addresses as they are written: `0x` and forty hexadecimal
// digits, with the checksum of EIP-55 in the case of the letters. Apart
// from the worker, so that the pages (the settings check addresses as they
// are typed) load it. The checksum needs Keccak-256, which the browser
// does not have: it is here, small, and checked against the standard's
// own vectors (evm-address.test.ts).

const ROUNDS = [
    0x0000000000000001n,
    0x0000000000008082n,
    0x800000000000808an,
    0x8000000080008000n,
    0x000000000000808bn,
    0x0000000080000001n,
    0x8000000080008081n,
    0x8000000000008009n,
    0x000000000000008an,
    0x0000000000000088n,
    0x0000000080008009n,
    0x000000008000000an,
    0x000000008000808bn,
    0x800000000000008bn,
    0x8000000000008089n,
    0x8000000000008003n,
    0x8000000000008002n,
    0x8000000000000080n,
    0x000000000000800an,
    0x800000008000000an,
    0x8000000080008081n,
    0x8000000000008080n,
    0x0000000080000001n,
    0x8000000080008008n,
] as const;
/** How far each lane is turned, by its place `x + 5y`. */
const TURNS = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14] as const;
const LANE = (1n << 64n) - 1n;
/** Bytes taken in per round of Keccak-256. */
const RATE = 136;

function turned(lane: bigint, by: number): bigint {
    return by === 0 ? lane : ((lane << BigInt(by)) | (lane >> BigInt(64 - by))) & LANE;
}

/** Keccak-f[1600] on `state`, twenty-five lanes of 64 bits, in place. */
function permute(state: bigint[]): void {
    const at = (i: number) => state[i] ?? 0n;
    for (const round of ROUNDS) {
        const columns = [0, 1, 2, 3, 4].map((x) => at(x) ^ at(x + 5) ^ at(x + 10) ^ at(x + 15) ^ at(x + 20));
        for (let x = 0; x < 5; x += 1) {
            const mix = (columns[(x + 4) % 5] ?? 0n) ^ turned(columns[(x + 1) % 5] ?? 0n, 1);
            for (let y = 0; y < 25; y += 5) state[x + y] = at(x + y) ^ mix;
        }
        const moved = new Array<bigint>(25).fill(0n);
        for (let x = 0; x < 5; x += 1) {
            for (let y = 0; y < 5; y += 1) moved[y + 5 * ((2 * x + 3 * y) % 5)] = turned(at(x + 5 * y), TURNS[x + 5 * y] ?? 0);
        }
        for (let y = 0; y < 25; y += 5) {
            for (let x = 0; x < 5; x += 1) {
                state[x + y] = (moved[x + y] ?? 0n) ^ (~(moved[((x + 1) % 5) + y] ?? 0n) & LANE & (moved[((x + 2) % 5) + y] ?? 0n));
            }
        }
        state[0] = at(0) ^ round;
    }
}

/** The Keccak-256 of `bytes`, as Ethereum hashes: the padding of the original Keccak, not SHA-3's. */
export function keccak256(bytes: Uint8Array): Uint8Array {
    const padded = new Uint8Array(Math.ceil((bytes.length + 1) / RATE) * RATE);
    padded.set(bytes);
    padded[bytes.length] = (padded[bytes.length] ?? 0) | 0x01;
    padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 0x80;
    const state = new Array<bigint>(25).fill(0n);
    for (let block = 0; block < padded.length; block += RATE) {
        for (let lane = 0; lane < RATE / 8; lane += 1) {
            let word = 0n;
            for (let byte = 7; byte >= 0; byte -= 1) word = (word << 8n) | BigInt(padded[block + 8 * lane + byte] ?? 0);
            state[lane] = (state[lane] ?? 0n) ^ word;
        }
        permute(state);
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) out[i] = Number(((state[i >> 3] ?? 0n) >> BigInt(8 * (i & 7))) & 0xffn);
    return out;
}

/** `0x` and forty hexadecimal digits, in any case. */
const SHAPE = /^0x[0-9a-fA-F]{40}$/;

/** `digits`, forty hexadecimal digits in lowercase, with EIP-55's checksum in their case, after `0x`. */
function checksummed(digits: string): string {
    const hash = keccak256(new TextEncoder().encode(digits));
    let out = '0x';
    for (let i = 0; i < digits.length; i += 1) {
        const nibble = ((hash[i >> 1] ?? 0) >> (i % 2 === 0 ? 4 : 0)) & 0x0f;
        const digit = digits[i] ?? '';
        out += nibble >= 8 ? digit.toUpperCase() : digit;
    }
    return out;
}

/**
 * The Ethereum address `text` writes, as EIP-55 writes it, or `null` if it
 * is not one. Digits all in one case carry no checksum and are taken as
 * they are; mixed case must be the checksum, so that a mistyped address is
 * caught where it can be. This is how the engine reads one too.
 */
export function evmAddress(text: unknown): string | null {
    if (typeof text !== 'string' || !SHAPE.test(text)) return null;
    const digits = text.slice(2);
    const written = checksummed(digits.toLowerCase());
    const oneCase = digits === digits.toLowerCase() || digits === digits.toUpperCase();
    return oneCase || written === text ? written : null;
}

/** Whether `text` has the shape of an Ethereum address, whatever its checksum: for telling which kind of address a line means to be. */
export function looksLikeEvmAddress(text: unknown): boolean {
    return typeof text === 'string' && SHAPE.test(text);
}
