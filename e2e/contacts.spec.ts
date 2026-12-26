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
    // The line that is no contact keeps its row, marked, rather than go unseen.
    const book = popup.getByRole('list', { name: 'Address book' });
    await popup.getByRole('tab', { name: 'Settings' }).click();
    await expect(book.getByRole('listitem')).toHaveText([/^Bob DV3B/, 'not a line Not used Remove']);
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
    await expect(popup.locator('.contact-unused')).toHaveCount(0);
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

test('the address book is a list: a contact is added by name and address, renamed, taken out, and a pasted list goes in whole', async ({
    popup,
    worker,
}) => {
    const eve = '0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91';
    const kept = () => worker.evaluate(async () => (await chrome.storage.local.get('contacts')).contacts);
    const rows = popup.getByRole('list', { name: 'Address book' }).getByRole('listitem');
    const name = popup.getByRole('textbox', { name: 'Name of a new contact' });
    const address = popup.getByRole('textbox', { name: 'Address of a new contact' });
    const add = popup.getByRole('button', { name: 'Add the contact' });
    const said = popup.locator('#address-book [role="status"]');

    // Each field says what it lacks, and keeps what is wrong in it.
    await add.click();
    await expect(said).toHaveText('Give the address a name first.');
    await expect(name).toBeFocused();
    await name.fill('Bob');
    await address.fill('0OIl');
    await address.press('Enter');
    await expect(said).toHaveText('Not a Solana or an Ethereum address: 0OIl.');
    await expect(address).toHaveAttribute('aria-invalid', 'true');
    await address.fill(RECIPIENT);
    await expect(said).toBeEmpty();
    await address.press('Enter');
    await expect(rows).toHaveText([`Bob ${RECIPIENT} Remove`]);
    await expect(said).toHaveText('Added Bob.');
    await expect(name).toHaveValue('');
    await expect(name).toBeFocused();

    // The address already there takes the new name; an Ethereum one shows as wallets write it.
    await name.fill('Robert');
    await address.fill(RECIPIENT);
    await add.click();
    await expect(rows).toHaveText([`Robert ${RECIPIENT} Remove`]);
    await name.evaluate((field, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text', text);
        field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, `Eve = ${eve.toLowerCase()}\nCarol = TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA\n`);
    await expect(said).toHaveText('Added 2 contacts.');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toHaveText(`Eve ${eve} Remove`);

    // Taken out, the focus goes to the row now in its place.
    await popup.getByRole('button', { name: /^Remove Robert / }).click();
    await expect(said).toHaveText('Removed Robert.');
    await expect(popup.getByRole('button', { name: /^Remove Eve / })).toBeFocused();
    expect(await kept()).toBe(`Eve = ${eve.toLowerCase()}\nCarol = TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`);
});

test('a pasted list with a line that is no contact adds nothing, and names the line', async ({ popup, worker }) => {
    const bob = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    const kept = () => worker.evaluate(async () => (await chrome.storage.local.get('contacts')).contacts ?? '');
    const name = popup.getByRole('textbox', { name: 'Name of a new contact' });
    const said = popup.locator('#address-book [role="status"]');
    const paste = async (text: string) => {
        await popup.evaluate((copied) => navigator.clipboard.writeText(copied), text);
        await name.press('ControlOrMeta+v');
    };

    // Joined into the field's one line, the list would read as one contact: Carol's address, by a name made of Bob's.
    await paste(`Bob = ${bob}\nEve = 0xd9A1\nCarol = TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`);
    await expect(said).toHaveText('Not a Solana or an Ethereum address: Eve = 0xd9A1.');
    await expect(name).toHaveValue('');
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await name.press('Enter');
    expect(await kept()).toBe('');

    // A line that is an address lacks its name.
    await paste(`Bob = ${bob}\nTokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`);
    await expect(said).toHaveText('Give the address a name first.');
    await expect(name).toHaveValue('');

    // One line that is no contact is a name or an address: pasted as any text is.
    await paste('Bob\n');
    await expect(name).toHaveValue('Bob');
    expect(await kept()).toBe('');
});

test('contacts added in two windows at once are both kept', async ({ context, extensionId, popup, worker }) => {
    const other = await context.newPage();
    await other.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(other.locator('#address-book')).toHaveAttribute('data-ready', 'true');
    const lists = [
        `Bob = ${RECIPIENT}\nEve = EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`,
        `Carol = ${LOOKALIKE}\nDan = TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`,
    ];
    // Both pages act at one moment, so each would read the list before the other wrote it.
    const at = Date.now() + 500;
    await Promise.all(
        [popup, other].map((page, i) =>
            page.evaluate(
                async ({ text, moment }) => {
                    const clipboardData = new DataTransfer();
                    clipboardData.setData('text', text);
                    while (Date.now() < moment) await new Promise((resolve) => setTimeout(resolve, 0));
                    const paste = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
                    document.querySelector('.contacts-name')?.dispatchEvent(paste);
                },
                { text: lists[i] ?? '', moment: at },
            ),
        ),
    );
    const names = () =>
        worker.evaluate(async () => {
            const { contacts } = await chrome.storage.local.get('contacts');
            return String(contacts)
                .split('\n')
                .map((line) => line.split(' = ')[0])
                .sort();
        });
    await expect.poll(names, { timeout: 3_000 }).toEqual(['Bob', 'Carol', 'Dan', 'Eve']);
});
