import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { keccak256 } from './keccak.ts';

const of = (text: string) => Buffer.from(keccak256(new TextEncoder().encode(text))).toString('hex');

test('it is the Keccak-256 Ethereum uses, and not SHA3-256', () => {
    assert.equal(of(''), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
    assert.equal(of('abc'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
    // The selector every ERC-20 token's transfer has, and the topic of its event.
    assert.equal(of('transfer(address,uint256)').slice(0, 8), 'a9059cbb');
    assert.equal(of('Transfer(address,address,uint256)'), 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
    assert.notEqual(of('abc'), createHash('sha3-256').update('abc').digest('hex'));
});

test('a message of any length around a block is padded to blocks of its own', () => {
    // One byte short of a block, a block, and one byte over: from an implementation of its own.
    assert.equal(of('a'.repeat(135)), '34367dc248bbd832f4e3e69dfaac2f92638bd0bbd18f2912ba4ef454919cf446');
    assert.equal(of('a'.repeat(136)), 'a6c4d403279fe3e0af03729caada8374b5ca54d8065329a3ebcaeb4b60aa386e');
    assert.equal(of('a'.repeat(137)), 'd869f639c7046b4929fc92a4d988a8b22c55fbadb802c0c66ebcd484f1915f39');
});
