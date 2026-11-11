// Ethereum addresses as they are written: `0x` and forty hexadecimal
// digits. Apart from the worker, so that the pages (the settings check
// addresses as they are typed) load it.
//
// Hexadecimal has no case, so one address has many spellings: dapps tend
// to write lowercase, wallets the mixed case of EIP-55, whose capitals
// are a checksum. SignLens keeps and compares an address in lowercase,
// which needs no hash, and does not check that checksum: it would take a
// Keccak-256, which the browser does not have, and all it would add is an
// earlier word about a mistyped address, which is found out anyway the
// first time a request does not match it. The explanation, which the
// engine writes, shows addresses with their checksum.

/** `0x` and forty hexadecimal digits, in any case. */
const SHAPE = /^0x[0-9a-fA-F]{40}$/;

/** The Ethereum address `text` writes, in lowercase, or `null` if it is not one. */
export function evmAddress(text: unknown): string | null {
    return typeof text === 'string' && SHAPE.test(text) ? text.toLowerCase() : null;
}
