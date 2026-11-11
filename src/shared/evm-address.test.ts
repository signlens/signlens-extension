import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evmAddress, keccak256, looksLikeEvmAddress } from './evm-address.ts';

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
const utf8 = (text: string) => new TextEncoder().encode(text);

test('Keccak-256 is the hash Ethereum uses, over one block and several', () => {
    assert.equal(hex(keccak256(utf8(''))), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    assert.equal(hex(keccak256(utf8('abc'))), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
    // The selector every token transfer starts with.
    assert.equal(hex(keccak256(utf8('transfer(address,uint256)'))).slice(0, 8), 'a9059cbb');
    // 135, 136 and 137 bytes: one short of a block, a whole block, one past it.
    assert.equal(hex(keccak256(new Uint8Array(135).fill(0x61))), '34367dc248bbd832f4e3e69dfaac2f92638bd0bbd18f2912ba4ef454919cf446');
    assert.equal(hex(keccak256(new Uint8Array(136).fill(0x61))), 'a6c4d403279fe3e0af03729caada8374b5ca54d8065329a3ebcaeb4b60aa386e');
    assert.equal(hex(keccak256(new Uint8Array(137).fill(0x61))), 'd869f639c7046b4929fc92a4d988a8b22c55fbadb802c0c66ebcd484f1915f39');
    // Several blocks. These four are what the engine's Keccak-256 (the `sha3` crate) gives for the same bytes.
    assert.equal(hex(keccak256(new Uint8Array(1000).fill(0x61))), 'b6a4ac1f51884d71f30fa397a5e155de3099e11fc0edef5d08b646e621e19de9');
});

test('an Ethereum address is read with the checksum of EIP-55', () => {
    // The standard's own examples.
    for (const address of [
        '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
        '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
        '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
    ]) {
        assert.equal(evmAddress(address), address);
        // All in one case carries no checksum, and comes back with it.
        assert.equal(evmAddress(address.toLowerCase()), address);
        assert.equal(evmAddress(`0x${address.slice(2).toUpperCase()}`), address);
    }
    // One letter in the wrong case: a mistyped address, or one changed.
    assert.equal(evmAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), null);
    assert.equal(looksLikeEvmAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), true);
    for (const not of [
        '',
        '0x',
        '5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe',
        '0X5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
        '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaeg',
        7,
        null,
    ]) {
        assert.equal(evmAddress(not), null, String(not));
        assert.equal(looksLikeEvmAddress(not), false, String(not));
    }
});
