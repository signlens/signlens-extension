// The settings helpers the popup and the worker share.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installFakeChrome } from '../../test/chrome.fake.ts';
import { base58Encode } from './base58.ts';
import { endpointProblem } from './endpoint.ts';
import {
    addAddresses,
    addContacts,
    addressBytes,
    contactLines,
    DEFAULTS,
    ENDPOINTS,
    followChosenLanguage,
    MAX_CONTACTS,
    MAX_OWN_KEYS,
    ownKeysFor,
    pageConfig,
    parseAddresses,
    parseContacts,
    removeAddress,
    removeContact,
    watched,
} from './settings.ts';
import { followLanguage, interfaceLocale, readerLanguages } from './words.ts';

/** The numbers of the address book's lines that are no contact, and of the contacts no request carries. */
function left(text: string): { bad: number[]; over: number[] } {
    const unused = contactLines(text).filter((line) => !line.used);
    return { bad: unused.filter((l) => !l.contact).map((l) => l.line), over: unused.filter((l) => l.contact).map((l) => l.line) };
}

test('the address book keeps valid lines and names the others by number', () => {
    const text =
        'Bob = EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v\n\nnot a line\nAlice=0OIl\n  Carol  =  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA  ';
    const { contacts } = parseContacts(text);
    const { bad } = left(text);
    assert.deepEqual(contacts, [
        { name: 'Bob', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
        { name: 'Carol', address: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' },
    ]);
    assert.deepEqual(bad, [3, 4]);
});

test('the address book keeps Ethereum addresses apart from Solana ones, in lowercase, each up to the limit', () => {
    const genuine = '0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91';
    const text = `Bob = EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v\nEve = ${genuine}\nShort = 0xd9A1\nLong = ${genuine}0`;
    const { contacts, ethereum } = parseContacts(text);
    const { bad } = left(text);
    assert.deepEqual(contacts, [{ name: 'Bob', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }]);
    assert.deepEqual(ethereum, [{ name: 'Eve', address: genuine.toLowerCase() }]);
    assert.deepEqual(bad, [3, 4]);
    // One kind of chain's contacts take no place of the other's.
    const full = ['Bob = EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', ...Array(MAX_CONTACTS + 1).fill(`Eve = ${genuine}`)];
    const both = parseContacts(full.join('\n'));
    assert.deepEqual([both.contacts.length, both.ethereum.length, left(full.join('\n')).over], [1, MAX_CONTACTS, [MAX_CONTACTS + 2]]);
});

test('the address book sends its first 64 contacts and names the lines past them', () => {
    const line = (i: number) => `Contact ${i} = EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`;
    const text = ['nope', ...Array.from({ length: MAX_CONTACTS + 2 }, (_, i) => line(i))].join('\n');
    const { contacts } = parseContacts(text);
    const { bad, over } = left(text);
    assert.equal(contacts.length, MAX_CONTACTS);
    assert.equal(contacts.at(-1)?.name, `Contact ${MAX_CONTACTS - 1}`);
    assert.deepEqual(bad, [1]);
    assert.deepEqual(over, [MAX_CONTACTS + 2, MAX_CONTACTS + 3]);
});

test('a contact is added at the end, renamed where it is, and taken out alone', async () => {
    installFakeChrome();
    const bob = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const eve = '0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91';
    const kept = async () => (await chrome.storage.local.get('contacts')).contacts;
    await addContacts([{ name: 'Bob', address: bob }]);
    await addContacts([{ name: 'Eve', address: eve }]);
    assert.equal(await kept(), `Bob = ${bob}\nEve = ${eve}`);
    // The same address, in whatever case, is the same contact.
    await addContacts([{ name: 'Evelyn', address: eve.toLowerCase() }]);
    await addContacts([{ name: 'Robert', address: bob }]);
    assert.equal(await kept(), `Robert = ${bob}\nEvelyn = ${eve.toLowerCase()}`);
    // A line that is no contact stays until it is taken out itself.
    await chrome.storage.local.set({ contacts: `not a line\nBob = ${bob}` });
    await addContacts([{ name: 'Eve', address: eve }]);
    await removeContact(`Bob = ${bob}`);
    assert.equal(await kept(), `not a line\nEve = ${eve}`);
    await removeContact('never there');
    await removeContact('not a line');
    assert.equal(await kept(), `Eve = ${eve}`);
});

test('a request carries your addresses, eight at most, those the page names first past that', () => {
    assert.deepEqual(ownKeysFor(['mine1'], ['mine0', 'mine1', 'mine0']), ['mine0', 'mine1']);
    const mine = Array.from({ length: 10 }, (_, i) => `mine${i}`);
    assert.deepEqual(ownKeysFor([], mine), mine.slice(0, MAX_OWN_KEYS));
    const sent = ownKeysFor(['mine9', 'theirs'], mine);
    assert.equal(sent.length, MAX_OWN_KEYS);
    assert.deepEqual(sent.slice(0, 2), ['mine9', 'mine0']);
    assert.ok(!sent.includes('theirs'));
});

test('an address taken out of yours goes alone: the others stay, in their order', async () => {
    installFakeChrome();
    const key = (i: number) => base58Encode(new Uint8Array(32).fill(i));
    const [a, b, c] = [key(1), key(2), key(3)];
    await chrome.storage.local.set({ myAddresses: `${a}\n${b}\n${c}` });
    await removeAddress(b);
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: `${a}\n${c}` });
    await removeAddress(b);
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: `${a}\n${c}` });
});

test("your addresses are Solana's and Ethereum's, each kind apart, an Ethereum one kept in lowercase", async () => {
    installFakeChrome();
    const solana = base58Encode(new Uint8Array(32).fill(7));
    const shown = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    const ethereum = shown.toLowerCase();
    const read = parseAddresses([solana, ethereum, '', shown, 'not an address', '0x1234'].join('\n'));
    // The same address written twice, in two cases, is one.
    assert.deepEqual(read, { addresses: [solana, ethereum], solana: [solana], ethereum: [ethereum], bad: [5, 6] });
    // Added in any case, kept in lowercase, once.
    await addAddresses([shown, solana, 'not an address']);
    await addAddresses([ethereum]);
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: `${ethereum}\n${solana}` });
    // Taken out however the line writes it, and however it is asked for.
    await chrome.storage.local.set({ myAddresses: `${solana}\n${shown}` });
    await removeAddress(ethereum);
    assert.deepEqual(await chrome.storage.local.get('myAddresses'), { myAddresses: solana });
});

test('every page gets the mode and the wallet to pass to, and never the watched address', () => {
    const config = { ...DEFAULTS, mode: 'watch' as const, address: ' EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v ', upstream: 'Phantom' };
    assert.deepEqual(pageConfig(config), { mode: 'watch', upstream: 'Phantom', evm: true, evmUpstream: '' });
    assert.deepEqual(pageConfig({ ...config, mode: 'passthrough', evmUpstream: 'Rabby' }), {
        mode: 'passthrough',
        upstream: 'Phantom',
        evm: true,
        evmUpstream: 'Rabby',
    });
    // Standing before Ethereum wallets is on by default, off once the settings say so, and off for anything else stored there.
    assert.equal(DEFAULTS.evm, true);
    assert.equal(pageConfig({ ...config, evm: false }).evm, false);
    assert.equal(pageConfig({ ...config, evm: 'yes' as unknown as boolean }).evm, false);
});

test('the watched address is the one set, with its key, while it is one', () => {
    const key = watched({ address: ' EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v ' });
    assert.equal(key?.address, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    assert.equal(key?.publicKey.length, 32);
    assert.equal(watched({ address: 'EPjF' }), null);
    assert.equal(watched({ address: '' }), null);
});

test('the decoder gives a plain array, which travels as JSON', () => {
    const bytes = addressBytes('11111111111111111111111111111111');
    assert.ok(Array.isArray(bytes));
    assert.equal(bytes?.length, 32);
    assert.equal(addressBytes(null), null);
});

test('an endpoint is https, or plain http to this machine only', () => {
    for (const url of ['https://api.signlens.dev', 'http://127.0.0.1:8787', 'http://localhost/api']) {
        assert.equal(endpointProblem(url), null, url);
    }
    assert.match(endpointProblem('http://api.signlens.dev') ?? '', /plain http is for this machine only/);
    assert.match(endpointProblem('http://127.0.0.1.evil.example') ?? '', /plain http/);
    // Loopback, but without a host permission for plain http (manifest.test.ts), or under another name.
    for (const url of ['http://[::1]:8899', 'http://localhost.:8899', 'http://[::ffff:127.0.0.1]:8899']) {
        assert.match(endpointProblem(url) ?? '', /plain http/, url);
    }
    assert.match(endpointProblem('ftp://x') ?? '', /not an http\(s\) URL/);
    assert.match(endpointProblem('api.signlens.dev') ?? '', /not a URL/);
    for (const name of ENDPOINTS) assert.equal(endpointProblem(DEFAULTS[name]), null, name);
});

test("the language saved is followed; none, or one not a string, leaves the browser's to choose", async () => {
    installFakeChrome();
    try {
        assert.equal(DEFAULTS.language, '');
        await chrome.storage.local.set({ language: 'zh-Hans' });
        await followChosenLanguage();
        assert.equal(interfaceLocale(), 'zh-Hans');
        assert.equal(readerLanguages(['en-US'])[0], 'zh-Hans');
        await chrome.storage.local.set({ language: 7 });
        await followChosenLanguage();
        assert.deepEqual(readerLanguages(['en-US']), ['en-US']);
    } finally {
        followLanguage('', ['en']);
    }
});
