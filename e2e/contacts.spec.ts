// The address book: a named contact labels the recipient, and an address
// that merely resembles one, sharing the characters a shortened address
// shows, is flagged as a lookalike: a high finding, so a warning verdict.
// The names stay in the browser: the API is sent stand-ins for them.

import { base58Decode } from '../src/worker/solana.ts';
import { explanation, feePayer, fixture, STAND_IN_TAG, words } from '../test/server.ts';
import { clickToClose, expect, liveGate, test } from './support/extension.ts';

const WALLET = 'SignLens';
/** The nonce transfer's receiving token account. */
const RECIPIENT = 'DV3BDugD4uSbnFBwEzy6Lg4RksvPEtVCazWNwjzcL7Qp';
/** Same first and last four characters, different key. */
const LOOKALIKE = `${RECIPIENT.slice(0, 10)}1111111111${RECIPIENT.slice(20)}`;

test('a lookalike of a contact is flagged', async ({ configure, dapp, popup, server }) => {
    expect(base58Decode(LOOKALIKE)).not.toBeNull();
    expect(LOOKALIKE).not.toBe(RECIPIENT);
    const transfer = fixture('legacy_durable_nonce_token_transfer');
    await configure({
        askFirst: false,
        lookupTokens: false,
        simulate: false,
        mode: 'watch',
        address: feePayer(transfer.bytes),
        contacts: `Bob = ${LOOKALIKE}\nnot a line\n`,
    });

    const answer = await dapp.evaluate(({ wallet, base64 }: { wallet: string; base64: string }) => window.sign(wallet, base64), {
        wallet: WALLET,
        base64: transfer.base64,
    });
    // The verdict depends on the address book: the page is not told it.
    expect(answer.error).not.toContain('warning');

    await popup.reload();
    const row = popup.locator('#history li').first();
    await expect(row.locator('.verdict')).toHaveText('warning');
    await row.locator('summary').click();
    await expect(row.locator('.severity').first()).toHaveText('High');
    await expect(row.locator('.findings')).toContainText(`looks like Bob`);
    await expect(row.locator('.findings')).toContainText('only its first and last characters match');
    await expect(popup.locator('#contacts-hint')).toHaveText('Line 2 not read: expected Name = address.');
    expect(server.apiCalls.filter((call) => call.path === '/v2/explain')).toHaveLength(1);
    expect(JSON.stringify(server.apiCalls)).not.toContain('Bob');
});

test('a lookalike of an Ethereum contact is flagged in the window, by the name', async ({ configure, context, dapp, popup, server }) => {
    const account = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
    const genuine = '0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91';
    // What the May 2024 loss of 1,155 WBTC was sent to.
    const lookalike = '0xd9A1C3788D81257612E2581A6ea0aDa244853a91';
    await configure({
        evm: true,
        mode: 'passthrough',
        upstream: 'Fake Wallet',
        evmUpstream: 'Fake Ethereum Wallet',
        myAddresses: account,
        contacts: `Bob = ${genuine}\nAlice = ${RECIPIENT}`,
    });
    await popup.reload();
    await expect(popup.locator('#contacts-hint')).toHaveText('');
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const asking = dapp.evaluate(
        ({ wallet, params }: { wallet: string; params: unknown[] }) => window.ethereumRequest(wallet, 'eth_sendTransaction', params),
        { wallet: WALLET, params: [{ from: account, to: lookalike, value: '0xde0b6b3a7640000' }] },
    );
    const gate = await liveGate(context);
    await expect(gate.locator('#band-verdict')).toHaveText(/warning/i);
    await expect(gate.locator('.severity').first()).toHaveText('High');
    await expect(gate.locator('body')).toContainText('looks like Bob');
    await clickToClose(gate.getByRole('button', { name: 'Reject' }));
    expect((await asking).code).toBe(4001);
    // Only the Ethereum contact went, and not by name.
    const { contacts } = (server.apiCalls.at(-1)?.body ?? {}) as { contacts: { name: string; address: string }[] };
    expect(contacts.map((contact) => contact.address)).toEqual([genuine.toLowerCase()]);
    expect(JSON.stringify(server.apiCalls)).not.toContain('Bob');
});

test('the contact itself labels the recipient', async ({ configure, dapp, popup, server }) => {
    const transfer = fixture('legacy_durable_nonce_token_transfer');
    await configure({
        askFirst: false,
        lookupTokens: false,
        simulate: false,
        mode: 'watch',
        address: feePayer(transfer.bytes),
        contacts: `Bob = ${RECIPIENT}`,
    });

    const answer = await dapp.evaluate(({ wallet, base64 }: { wallet: string; base64: string }) => window.sign(wallet, base64), {
        wallet: WALLET,
        base64: transfer.base64,
    });
    expect(answer.error).not.toContain('warning');

    await popup.reload();
    const row = popup.locator('#history li').first();
    await expect(row.locator('.verdict')).toHaveText('warning');
    await row.locator('summary').click();
    await expect(row.locator('pre')).toContainText('To: Bob (DV3B…L7Qp)\n');
    await expect(row.locator('.findings')).not.toContainText('looks like');
    expect(JSON.stringify(server.apiCalls)).not.toContain('Bob');
});

test('a summary that names a contact shows the name, and a rating reports it as "a contact"', async ({
    configure,
    context,
    dapp,
    server,
}) => {
    const transfer = fixture('legacy_durable_nonce_token_transfer');
    await configure({ lookupTokens: false, simulate: false, mode: 'passthrough', upstream: 'Fake Wallet', contacts: `Bob = ${RECIPIENT}` });
    // As a program's summary may name an account: the engine writes what it was sent, the request's stand-in.
    server.answerApi(
        explanation('warn', {
            summary: words(`Lock 5 USDC for [[contact-1-${STAND_IN_TAG}]] (DV3B…L7Qp)`),
            raw: { format: 'legacy', digest: 'a'.repeat(64) },
        }),
    );
    const signing = dapp.evaluate(({ wallet, base64 }: { wallet: string; base64: string }) => window.sign(wallet, base64), {
        wallet: WALLET,
        base64: transfer.base64,
    });
    const gate = await liveGate(context);
    await expect(gate.locator('#band-summary')).toHaveText('Lock 5 USDC for Bob (DV3B…L7Qp)');
    await gate.getByRole('button', { name: 'Unclear' }).click();
    await clickToClose(gate.getByRole('button', { name: 'Reject' }));
    await signing;
    await expect.poll(() => server.apiCalls.filter((c) => c.path === '/v1/feedback').length).toBe(1);
    const sent = server.apiCalls.find((c) => c.path === '/v1/feedback')?.body as { seen: { summary: string } };
    expect(sent.seen.summary).toBe('Lock 5 USDC for a contact (DV3B…L7Qp)');
    expect(JSON.stringify(server.apiCalls)).not.toContain('Bob');
});
