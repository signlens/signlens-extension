// What the extension itself reads of a Solana transaction's bytes, legacy,
// v0 and v1 alike: the accounts it names, the lookup tables it loads others
// from, and the program each of its instructions calls. Everything else is
// the engine's job. Apart from the worker's solana.ts, so that the window,
// which reports what it showed, loads this and not the RPC calls.

import { base58Encode } from './base58.ts';
import { t } from './words.ts';

export interface TableLookup {
    table: string;
    writable: number[];
    readonly: number[];
}

export interface MessageAccount {
    address: string;
    writable: boolean;
    signer: boolean;
}

class Reader {
    offset = 0;
    private readonly bytes: Uint8Array;

    constructor(bytes: Uint8Array) {
        this.bytes = bytes;
    }

    take(count: number): Uint8Array {
        const end = this.offset + count;
        if (end > this.bytes.length) throw new Error(t('worker-tx-truncated'));
        const slice = this.bytes.subarray(this.offset, end);
        this.offset = end;
        return slice;
    }

    u8(): number {
        return this.take(1)[0] ?? 0;
    }

    compactU16(): number {
        let value = 0;
        for (let shift = 0; shift < 21; shift += 7) {
            const byte = this.u8();
            value |= (byte & 0x7f) << shift;
            if ((byte & 0x80) === 0) return value;
        }
        throw new Error(t('worker-tx-compact-u16'));
    }

    /** The end of the bytes: a transaction with more after it is not the one it was read as. */
    end(): void {
        if (this.offset !== this.bytes.length) throw new Error(t('worker-tx-trailing'));
    }
}

/** A transaction's message, read as far as its keys, which `reader` is at. */
interface Opened {
    version: 'legacy' | 0 | 1;
    /** How many keys sign, how many of those are read-only, and how many of the others are. */
    header: [number, number, number];
    /** How many keys there are, 32 bytes each. */
    keys: number;
    /** A v1 message says before its keys how many instructions it has, and how many values, four bytes each, are set between the two. */
    ahead: { instructions: number; values: number };
    reader: Reader;
}

function open(transaction: Uint8Array): Opened {
    if (transaction.length === 0) throw new Error(t('worker-tx-empty'));
    const reader = new Reader(transaction);
    // v1 (SIMD-0385) puts the message first and the signatures after it; a
    // legacy or v0 transaction starts with its signature count, never 0x81.
    if (transaction[0] === 0x81) {
        reader.u8();
        const header: Opened['header'] = [reader.u8(), reader.u8(), reader.u8()];
        // The config mask, a bit for each value set, and the lifetime.
        let values = 0;
        for (let mask = reader.u8() & 0x1f; mask; mask >>= 1) values += mask & 1;
        reader.take(3 + 32);
        const instructions = reader.u8();
        return { version: 1, header, keys: reader.u8(), ahead: { instructions, values }, reader };
    }
    reader.take(reader.compactU16() * 64);
    const first = reader.u8();
    const versioned = (first & 0x80) !== 0;
    if (versioned && first !== 0x80) throw new Error(t('worker-tx-version', { version: first & 0x7f }));
    const header: Opened['header'] = [versioned ? reader.u8() : first, reader.u8(), reader.u8()];
    return { version: versioned ? 0 : 'legacy', header, keys: reader.compactU16(), ahead: { instructions: 0, values: 0 }, reader };
}

/** The place among the keys of the program each instruction calls, read from after the keys; past the instructions, for all but v1. */
function programIndexes({ version, ahead, reader }: Opened): number[] {
    const programs: number[] = [];
    if (version === 1) {
        reader.take(4 * ahead.values);
        // Each instruction's program, account count and data length (u16), ahead of the payloads.
        for (let i = 0; i < ahead.instructions; i += 1) {
            programs.push(reader.u8());
            reader.take(3);
        }
        return programs;
    }
    // The blockhash.
    reader.take(32);
    for (let n = reader.compactU16(); n > 0; n -= 1) {
        programs.push(reader.u8());
        reader.take(reader.compactU16());
        reader.take(reader.compactU16());
    }
    return programs;
}

/**
 * The address lookup tables `transaction` references, in the message's
 * order. Only v0 has any.
 */
export function tableLookups(transaction: Uint8Array): TableLookup[] {
    const message = open(transaction);
    if (message.version !== 0) return [];
    const { reader } = message;
    reader.take(message.keys * 32);
    programIndexes(message);
    const lookups: TableLookup[] = [];
    for (let n = reader.compactU16(); n > 0; n -= 1) {
        const table = base58Encode(reader.take(32));
        const writable = [...reader.take(reader.compactU16())];
        const readonly = [...reader.take(reader.compactU16())];
        lookups.push({ table, writable, readonly });
    }
    reader.end();
    return lookups;
}

/**
 * The static accounts of `transaction` with whether each may be written,
 * in the message's order. Accounts loaded from lookup tables are not in
 * the bytes; see `tableLookups`, and `loadedAddresses` (worker/solana.ts),
 * for those.
 */
export function messageAccounts(transaction: Uint8Array): MessageAccount[] {
    const { header, keys, reader } = open(transaction);
    const [signed, readonlySigned, readonlyUnsigned] = header;
    const accounts: MessageAccount[] = [];
    for (let i = 0; i < keys; i += 1) {
        const address = base58Encode(reader.take(32));
        const signer = i < signed;
        const writable = signer ? i < signed - readonlySigned : i < keys - readonlyUnsigned;
        accounts.push({ address, writable, signer });
    }
    return accounts;
}

/** The base58 program of each top-level instruction of `transaction`, in order. Programs are always static keys, so no lookup table is needed. */
export function instructionPrograms(transaction: Uint8Array): string[] {
    const message = open(transaction);
    const keys = message.reader.take(message.keys * 32);
    return programIndexes(message).map((index) => {
        if (index >= message.keys) throw new Error('an instruction names a program outside the keys');
        return base58Encode(keys.subarray(index * 32, (index + 1) * 32));
    });
}
