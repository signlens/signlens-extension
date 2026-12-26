// Keccak-256 as Ethereum uses it, which the browser's own `crypto.subtle`
// does not have: SHA-3 as it was before the standard changed its padding.
// It names the place in a contract's storage where an entry of a mapping
// is kept (worker/diamonds.ts). Nothing secret goes through it.

const LANE = (1n << 64n) - 1n;
/** Bytes taken in at a time: 1600 bits of state less twice the digest. */
const RATE = 136;

const rotated = (lane: bigint, by: number): bigint => (by === 0 ? lane : ((lane << BigInt(by)) | (lane >> BigInt(64 - by))) & LANE);

/** The constant of each round, from the bits the standard's shift register gives. */
const ROUNDS: readonly bigint[] = (() => {
    let register = 1;
    const bit = (): boolean => {
        const out = (register & 1) === 1;
        register = (register << 1) ^ (register & 0x80 ? 0x171 : 0);
        return out;
    };
    return Array.from({ length: 24 }, () => {
        let constant = 0n;
        for (let place = 0; place < 7; place += 1) if (bit()) constant |= 1n << BigInt((1 << place) - 1);
        return constant;
    });
})();

/** The state's lane at column `x` and row `y`, each taken round the edge. */
const at = (state: readonly bigint[], x: number, y: number): bigint => state[(x % 5) + 5 * (y % 5)] ?? 0n;

function permuted(from: readonly bigint[]): bigint[] {
    let state = [...from];
    for (const constant of ROUNDS) {
        const columns = [0, 1, 2, 3, 4].map((x) => [0, 1, 2, 3, 4].reduce((all, y) => all ^ at(state, x, y), 0n));
        state = state.map((lane, place) => lane ^ at(columns, place + 4, 0) ^ rotated(at(columns, place + 1, 0), 1));
        const moved = [...state];
        let [x, y] = [1, 0];
        let carried = at(state, x, y);
        for (let step = 0; step < 24; step += 1) {
            [x, y] = [y, (2 * x + 3 * y) % 5];
            const next = at(state, x, y);
            moved[x + 5 * y] = rotated(carried, (((step + 1) * (step + 2)) / 2) % 64);
            carried = next;
        }
        state = moved.map((lane, place) => {
            const [column, row] = [place % 5, Math.floor(place / 5)];
            return lane ^ (~at(moved, column + 1, row) & LANE & at(moved, column + 2, row));
        });
        state[0] = at(state, 0, 0) ^ constant;
    }
    return state;
}

/** The Keccak-256 of `bytes`. */
export function keccak256(bytes: Uint8Array): Uint8Array {
    const padded = new Uint8Array(Math.ceil((bytes.length + 1) / RATE) * RATE);
    padded.set(bytes);
    padded[bytes.length] = 0x01;
    padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) | 0x80;
    const view = new DataView(padded.buffer);
    let state: bigint[] = Array.from({ length: 25 }, () => 0n);
    for (let block = 0; block < padded.length; block += RATE) {
        state = permuted(state.map((lane, place) => (place < RATE / 8 ? lane ^ view.getBigUint64(block + 8 * place, true) : lane)));
    }
    const out = new Uint8Array(32);
    const written = new DataView(out.buffer);
    for (let lane = 0; lane < 4; lane += 1) written.setBigUint64(8 * lane, state[lane] ?? 0n, true);
    return out;
}
