import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asWalletsWrite, evmAddress } from './evm-address.ts';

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

test('an address is shown in the mixed case wallets write, and one that is not of Ethereum as it is', () => {
    // The examples of EIP-55.
    for (const address of [
        '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
        '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
        '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
        '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb',
        '0x52908400098527886E0F7030069857D2E4169EE7',
        '0xde709f2102306220921060314715629080e2fb77',
    ]) {
        assert.equal(asWalletsWrite(address.toLowerCase()), address);
        assert.equal(asWalletsWrite(address), address);
    }
    const solana = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    assert.equal(asWalletsWrite(solana), solana);
});
