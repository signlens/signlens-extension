// Ethereum addresses as they are written: `0x` and forty hexadecimal
// digits. Apart from the worker, so that the pages (the settings check
// addresses as they are typed) load it.
//
// Hexadecimal has no case, so one address has many spellings: dapps tend
// to write lowercase, wallets the mixed case of EIP-55, whose capitals
// are a checksum. SignLens keeps and compares an address in lowercase,
// and shows it as wallets do, so that the two can be held against each
// other. The explanation, which the engine writes, does the same.

import { keccak256 } from './keccak.ts';

/** `0x` and forty hexadecimal digits, in any case. */
const SHAPE = /^0x[0-9a-fA-F]{40}$/;

/** The Ethereum address `text` writes, in lowercase, or `null` if it is not one. */
export function evmAddress(text: unknown): string | null {
    return typeof text === 'string' && SHAPE.test(text) ? text.toLowerCase() : null;
}

/**
 * `address` as a wallet shows it: an Ethereum one in the mixed case of
 * EIP-55, a digit that is a letter a capital where the hash of the
 * lowercase address has 8 or more in its place; any other as it is.
 */
export function asWalletsWrite(address: string): string {
    const lower = evmAddress(address);
    if (!lower) return address;
    const digits = lower.slice(2);
    const hash = keccak256(new TextEncoder().encode(digits));
    return `0x${[...digits].map((digit, at) => (((hash[at >> 1] ?? 0) >> (at % 2 ? 0 : 4)) & 8 ? digit.toUpperCase() : digit)).join('')}`;
}
