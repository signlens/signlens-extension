import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evmAddress } from './evm-address.ts';

test('an Ethereum address is read in any case, and kept in lowercase', () => {
    const address = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
    // As a dapp writes it, as a wallet shows it, and all in capitals: one address.
    for (const written of [address, '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', `0x${address.slice(2).toUpperCase()}`]) {
        assert.equal(evmAddress(written), address);
    }
    // The capitals are not checked: this one's are not its checksum, and it is the same address.
    assert.equal(evmAddress('0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'), address);
    for (const not of [
        '',
        '0x',
        '5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
        '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beae',
        '0X5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
        '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaeg',
        ' 0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
        7,
        null,
    ]) {
        assert.equal(evmAddress(not), null, String(not));
    }
});
