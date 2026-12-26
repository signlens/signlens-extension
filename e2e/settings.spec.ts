// The popup's settings: saved as typed, shown again, and only valid
// addresses reach the wallet.

import type { Page } from '@playwright/test';
import { feePayer, fixture } from '../test/server.ts';
import { expect, test } from './support/extension.ts';

const ADDRESS = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

/** Opens the settings most readers never change. */
const openAdvanced = (popup: Page) => popup.locator('#advanced > summary').click();

test('settings survive closing the popup', async ({ popup, worker }) => {
    await openAdvanced(popup);
    await popup.getByText('Refuse it', { exact: false }).click();
    await popup.getByLabel('Address to connect as').fill(ADDRESS);
    await popup.getByRole('textbox', { name: 'RPC for Solana' }).fill('http://127.0.0.1:1/rpc');
    await popup.getByLabel('Read the accounts an explanation needs').uncheck();
    await popup.getByRole('textbox', { name: 'SignLens API' }).fill('http://127.0.0.1:2');
    // An address is saved once its field is left, not at each key.
    await popup.getByRole('textbox', { name: 'SignLens API' }).press('Tab');
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get('apiUrl'))).toEqual({ apiUrl: 'http://127.0.0.1:2' });

    await popup.reload();
    await expect(popup.getByLabel('Address to connect as')).toHaveValue(ADDRESS);
    await expect(popup.getByRole('textbox', { name: 'SignLens API' })).toHaveValue('http://127.0.0.1:2');
    await expect(popup.getByLabel('Read the accounts an explanation needs')).not.toBeChecked();
    await expect(popup.locator('#engine-status')).toHaveText(/SignLens API not reachable: the API at http:\/\/127\.0\.0\.1:2/);

    const stored = await worker.evaluate(() => chrome.storage.local.get(null));
    expect(stored).toMatchObject({
        mode: 'watch',
        address: ADDRESS,
        apiUrl: 'http://127.0.0.1:2',
        rpcUrl: 'http://127.0.0.1:1/rpc',
        lookupAccounts: false,
    });
});

test('the page starts with what most readers set, and the rest is closed until asked for', async ({ popup, worker }) => {
    const group = (name: string) => popup.getByRole('group', { name, exact: true });
    await expect(popup.locator('#settings > .group > .group-title')).toHaveText([
        'Your wallets',
        'Your addresses',
        'Address book',
        'Before a request goes on',
    ]);
    const wallets = group('Your wallets');
    await expect(wallets.getByLabel('Solana wallet')).toBeVisible();
    await expect(wallets.getByLabel('Ethereum wallet')).toBeVisible();
    await expect(popup.getByRole('textbox', { name: 'SignLens API' })).toBeHidden();
    await expect(popup.getByRole('radio', { name: /^Refuse it/ })).toBeHidden();
    await openAdvanced(popup);
    for (const server of ['SignLens API', 'RPC for Solana', 'Token list', 'RPC for Ethereum', 'RPC for Base']) {
        await expect(group('Servers').getByRole('textbox', { name: server, exact: true })).toBeVisible();
    }

    // Ethereum is on until it is turned off, which hides what it needs.
    const box = wallets.getByRole('checkbox', { name: 'Explain Ethereum requests' });
    await expect(box).toBeChecked();
    // Chrome asks nothing before a sign-in carries its site.
    await expect(wallets.getByRole('button', { name: 'Let SignLens check sign-ins against the site' })).toBeHidden();
    await box.uncheck();
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get('evm'))).toEqual({ evm: false });
    await expect(wallets.getByLabel('Ethereum wallet')).toBeHidden();
    await expect(popup.getByRole('textbox', { name: 'RPC for Ethereum' })).toBeHidden();
    await popup.reload();
    await expect(box).not.toBeChecked();
    await openAdvanced(popup);
    await expect(popup.getByRole('textbox', { name: 'SignLens API' })).toBeVisible();
    await expect(popup.getByRole('textbox', { name: 'RPC for Base' })).toBeHidden();
});

test('watch-only mode is said at the top, and its settings are open', async ({ configure, popup }) => {
    await expect(popup.locator('#watch-note')).toBeHidden();
    await configure({ mode: 'watch' });
    await popup.reload();
    await expect(popup.locator('#watch-note')).toHaveText(/^Watch-only is on\. Each request is explained and refused/);
    await expect(popup.getByLabel('Address to connect as')).toBeVisible();
    await popup.getByRole('radio', { name: /^Pass it to your wallet/ }).check();
    await expect(popup.locator('#watch-note')).toBeHidden();
});

test('what is sent, and where, is listed by server', async ({ popup }) => {
    await popup.getByText('What is sent, and where').click();
    await expect(popup.locator('#sent dt')).toHaveText(['SignLens API', 'RPC for Solana', 'Token list', 'RPCs for Ethereum and Base']);
    await expect(popup.locator('#sent dd').last()).toContainText('which of their functions');
});

test('a change says it is saved, and a server has its default put back', async ({ popup, worker }) => {
    const kept = () => worker.evaluate(() => chrome.storage.local.get('rpcUrl'));
    await openAdvanced(popup);
    const rpc = popup.getByRole('textbox', { name: 'RPC for Solana' });
    const back = popup.getByRole('button', { name: 'Use default RPC for Solana' });
    await expect(back).toBeHidden();
    await rpc.fill('https://rpc.example.com');
    await expect(popup.locator('#save-status')).toHaveText('Saved');
    await expect(popup.locator('#save-status')).toBeInViewport();
    await expect.poll(kept).toEqual({ rpcUrl: 'https://rpc.example.com' });
    await expect(popup.locator('#save-status')).toBeEmpty();

    await back.click();
    await expect(rpc).toHaveValue('https://solana-rpc.publicnode.com');
    await expect(rpc).toBeFocused();
    await expect(back).toBeHidden();
    await expect.poll(kept).toEqual({});
});

test('the API that answers is reported, with its engine and packs behind Details', async ({ configure, popup, server }) => {
    await configure({ apiUrl: server.api });
    await popup.reload();
    await expect(popup.locator('#engine-status')).toHaveText('Connected to the SignLens API');
    await expect(popup.locator('#engine-status')).toHaveClass(/\bup\b/);
    const more = popup.locator('#engine-more');
    await expect(more).toBeHidden();
    const details = popup.getByRole('button', { name: 'Details', exact: true });
    await details.click();
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(more).toHaveText(/^Engine [\d.]+: \d+ Solana programs, \d+ Ethereum and Base contracts, [\d,]+ verified tokens\./);
    await details.click();
    await expect(more).toBeHidden();
});

test('a half-typed address is flagged and not saved', async ({ popup, worker }) => {
    await openAdvanced(popup);
    await popup.getByText('Refuse it', { exact: false }).click();
    await popup.getByLabel('Address to connect as').fill('0OIl');
    await expect(popup.locator('#address-hint')).toHaveText(/Not a Solana address/);
    const stored = await worker.evaluate(() => chrome.storage.local.get('address'));
    expect(stored.address ?? '').toBe('');
});

test('an address in plain http to another machine is flagged and not saved, and the default is not stored', async ({ popup, worker }) => {
    await openAdvanced(popup);
    await popup.getByRole('textbox', { name: 'SignLens API' }).fill('http://api.example.com');
    await popup.getByRole('textbox', { name: 'SignLens API' }).press('Tab');
    // One word for it, typed now or kept from before: the address is not used; and what is used instead.
    await expect(popup.locator('#apiUrl-hint')).toHaveText(
        'Not used: plain http is for this machine only (localhost, 127.0.0.1); use https. SignLens keeps using https://api.signlens.dev.',
    );
    // The field says it is wrong, and why, to whoever cannot see the red line under it.
    await expect(popup.getByRole('textbox', { name: 'SignLens API' })).toHaveAttribute('aria-invalid', 'true');
    await expect(popup.getByRole('textbox', { name: 'SignLens API' })).toHaveAccessibleDescription(
        /Not used: plain http is for this machine only/,
    );
    await popup.getByRole('textbox', { name: 'RPC for Solana' }).fill('https://rpc.example.com');
    await popup.getByRole('textbox', { name: 'RPC for Solana' }).press('Tab');
    await expect(popup.getByRole('textbox', { name: 'RPC for Solana' })).toHaveAttribute('aria-invalid', 'false');
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get('rpcUrl'))).toEqual({ rpcUrl: 'https://rpc.example.com' });
    expect(await worker.evaluate(() => chrome.storage.local.get('apiUrl'))).toEqual({});

    // Set back to the default, the address is removed, so a later default reaches it.
    await popup.getByRole('textbox', { name: 'RPC for Solana' }).fill('https://solana-rpc.publicnode.com');
    await popup.getByRole('textbox', { name: 'RPC for Solana' }).press('Tab');
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get('rpcUrl'))).toEqual({});
});

test('an address pasted is kept even when the popup closes at once, with no field left', async ({ popup, worker }) => {
    await openAdvanced(popup);
    await popup.getByRole('textbox', { name: 'SignLens API' }).fill('https://api.example.com');
    await popup.close();
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get('apiUrl'))).toEqual({ apiUrl: 'https://api.example.com' });
});

test('an address kept from before that is no longer taken is flagged when the popup opens', async ({ configure, popup }) => {
    // Plain http to a LAN host was taken before; now only this machine may be plain http.
    await configure({ apiUrl: 'http://192.168.1.10:8787' });
    await popup.reload();
    // Nothing else stands in for it: SignLens asks no API at all until it is fixed.
    await expect(popup.locator('#apiUrl-hint')).toHaveText(
        'Not used: plain http is for this machine only (localhost, 127.0.0.1); use https. SignLens asks no API until it is fixed.',
    );
    await expect(popup.getByRole('textbox', { name: 'SignLens API' })).toHaveAttribute('aria-invalid', 'true');
    await expect(popup.getByRole('textbox', { name: 'RPC for Solana' })).toHaveAttribute('aria-invalid', 'false');
    // The status line says so once, and points at the setting.
    await expect(popup.locator('#engine-status')).toHaveText(
        'SignLens API not used: its address in the settings is not one SignLens may call.',
    );
});

test('connecting in watch mode needs an address', async ({ configure, dapp }) => {
    await configure({ mode: 'watch' });
    const answer = await dapp.evaluate((wallet: string) => window.sign(wallet, 'AQ==').catch((e) => ({ error: e.message })), 'SignLens');
    expect(answer.error).toContain("enter the address to watch in the extension's popup");
});

test('the pass-through wallet is picked from the wallets the page has', async ({ configure, dapp, popup, worker }) => {
    await configure({ mode: 'passthrough' });
    // The dapp registered its wallet as it loaded; the popup, opened as a
    // page here, lists the wallets of the active tab, so the dapp goes in
    // front before the popup loads.
    await dapp.bringToFront();
    await popup.reload();
    const select = popup.getByLabel('Solana wallet');
    await expect(select.locator('option')).toHaveText(['Ask me when a page has several', 'Fake Wallet']);
    await expect(popup.locator('#upstream-hint')).toHaveText(/Found on localhost:\d+: Fake Wallet\./);
    await select.selectOption('Fake Wallet');
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get('upstream'))).toEqual({ upstream: 'Fake Wallet' });

    // A saved choice the page does not have stays listed, marked.
    await configure({ upstream: 'Solflare' });
    await popup.reload();
    await expect(select).toHaveValue('Solflare');
    await expect(select.locator('option', { hasText: 'Solflare' })).toHaveText('Solflare (not on this page)');

    // Over a page SignLens does not run on (here: the popup's own) the hint
    // says so, and the choice stays.
    await popup.bringToFront();
    await popup.reload();
    await expect(popup.locator('#upstream-hint')).toHaveText(/^SignLens does not run on this page/);
    await expect(select).toHaveValue('Solflare');
});

test('a named wallet the page does not have refuses the connect and says so in the popup', async ({
    configure,
    context,
    dapp,
    extensionId,
}) => {
    await configure({ mode: 'passthrough', upstream: 'Solflare' });
    const answer = await dapp.evaluate((wallet: string) => window.sign(wallet, 'AQ==').catch((e) => ({ error: e.message })), 'SignLens');
    expect(answer.error).toBe('SignLens: no wallet named "Solflare" to pass requests to (found: Fake Wallet)');

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#view-requests')).toBeVisible();
    await expect(popup.locator('#history > li')).toHaveCount(1);
    await expect(popup.locator('#history > li').first()).toContainText(
        'SignLens could not connect: no wallet named "Solflare" to pass requests to (found: "Fake Wallet"). Choose a wallet in the extension\'s settings.',
    );
    await expect(popup.locator('#history > li').first().locator('.where')).toHaveText(/^localhost:\d+ · connect$/);

    // The same failure again and again is one row, not a flood.
    for (let i = 0; i < 5; i += 1) await dapp.evaluate((wallet: string) => window.sign(wallet, 'AQ==').catch(() => null), 'SignLens');
    await popup.reload();
    await expect(popup.locator('#history > li')).toHaveCount(1);
    await expect(popup.locator('#unseen')).toBeHidden();
});

test('a change saves its own setting: another made elsewhere since the popup opened stays, and shows', async ({
    context,
    extensionId,
    popup,
    worker,
}) => {
    const other = await context.newPage();
    await other.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(other.locator('#engine-status')).toHaveClass(/\b(up|down)\b/);
    const stored = () => worker.evaluate(() => chrome.storage.local.get(['askFirst', 'simulate', 'upstream', 'rpcUrl', 'apiUrl']));
    await openAdvanced(popup);
    await openAdvanced(other);
    await other.getByRole('checkbox', { name: 'Show the explanation and ask first' }).uncheck();
    await other.getByRole('textbox', { name: 'RPC for Solana' }).fill('https://rpc.example.com');
    await worker.evaluate(() => chrome.storage.local.set({ upstream: 'Solflare' }));
    await expect.poll(stored).toEqual({ askFirst: false, rpcUrl: 'https://rpc.example.com', upstream: 'Solflare' });

    await popup.getByRole('checkbox', { name: 'Simulate over the RPC' }).uncheck();
    await popup.getByRole('textbox', { name: 'SignLens API' }).fill('https://api.example.com');
    await expect.poll(stored).toEqual({
        askFirst: false,
        simulate: false,
        rpcUrl: 'https://rpc.example.com',
        apiUrl: 'https://api.example.com',
        upstream: 'Solflare',
    });
    await expect(popup.getByRole('checkbox', { name: 'Show the explanation and ask first' })).not.toBeChecked();
    await expect(popup.getByRole('textbox', { name: 'RPC for Solana' })).toHaveValue('https://rpc.example.com');
    await expect(popup.getByLabel('Solana wallet')).toHaveValue('Solflare');
    await expect(other.getByRole('checkbox', { name: 'Simulate over the RPC' })).not.toBeChecked();
});

test("a wallet chosen before the page's list arrives stays chosen", async ({ configure, popup, worker }) => {
    await configure({ upstream: 'Solflare', evmUpstream: 'Rabby' });
    // The list waits on the tab, which here answers when told to.
    await popup.addInitScript(() => {
        const query = chrome.tabs.query.bind(chrome.tabs);
        const held = new Promise<void>((resolve) => Object.assign(window, { letTabsAnswer: resolve }));
        chrome.tabs.query = (async (what: chrome.tabs.QueryInfo) => {
            await held;
            return query(what);
        }) as typeof chrome.tabs.query;
    });
    await popup.reload();
    const solana = popup.getByLabel('Solana wallet');
    const ethereum = popup.getByLabel('Ethereum wallet');
    await expect(solana).toHaveValue('Solflare');
    await solana.selectOption('');
    await ethereum.selectOption('');
    const stored = () => worker.evaluate(() => chrome.storage.local.get(['upstream', 'evmUpstream']));
    await expect.poll(stored).toEqual({ upstream: '', evmUpstream: '' });
    await popup.evaluate(() => (window as unknown as { letTabsAnswer(): void }).letTabsAnswer());
    await expect(popup.locator('#upstream-hint')).not.toBeEmpty();
    await expect(solana).toHaveValue('');
    await expect(ethereum).toHaveValue('');
    // The one saved before can still be chosen again.
    await expect(solana.locator('option')).toHaveText(['Ask me when a page has several', 'Solflare (not on this page)']);
});

test('nothing says "Saved" of a value that was refused', async ({ popup }) => {
    await openAdvanced(popup);
    const status = popup.locator('#save-status');
    const never = async () => {
        // Past the moment the word would come (0.4 s), before it would go again (2 s more).
        await popup.waitForTimeout(1_000);
        expect(await status.textContent()).toBe('');
    };
    const api = popup.getByRole('textbox', { name: 'SignLens API' });
    await api.fill('http://192.168.1.10:8787');
    await never();
    // Good so far, and then no longer: what was kept a moment ago is not what the field holds.
    await api.fill('https://api.example.com');
    await api.fill('https://api.example.com:x');
    await never();
    await popup.getByText('Refuse it', { exact: false }).click();
    await expect(status).toHaveText('Saved');
    await expect(status).toBeEmpty();
    await popup.getByLabel('Address to connect as').fill('0OIl');
    await never();
    // Nor of a name not added to the address book yet, which is kept by its own button.
    await popup.getByRole('textbox', { name: 'Name of a new contact' }).fill('Bob');
    await never();
});

test('"Saved" goes after a moment, whatever the requests say meanwhile', async ({ configure, dapp, popup }) => {
    const transfer = fixture('legacy_durable_nonce_token_transfer');
    await configure({ mode: 'watch', address: feePayer(transfer.bytes), askFirst: false, lookupTokens: false, simulate: false });
    await dapp.evaluate((base64: string) => window.sign('SignLens', base64), transfer.base64);
    await popup.reload();
    await expect(popup.locator('#history > li')).toHaveCount(1);
    await popup.getByRole('tab', { name: 'Settings' }).click();
    await popup.getByRole('checkbox', { name: 'Simulate over the RPC' }).check();
    await expect(popup.locator('#save-status')).toHaveText('Saved');
    await popup.getByRole('tab', { name: 'Requests' }).click();
    await popup.getByRole('button', { name: 'Clear' }).click();
    await expect(popup.locator('#history > li')).toHaveCount(0);
    await popup.getByRole('tab', { name: 'Settings' }).click();
    await expect(popup.locator('#save-status')).toBeEmpty({ timeout: 5_000 });
});

test('the settings an earlier version kept are read as they were, and stay', async ({ popup, worker }) => {
    // All that 0.4.0's popup wrote at the first change, its address book the text typed in it.
    const kept = {
        mode: 'watch',
        address: ADDRESS,
        upstream: 'Solflare',
        askFirst: false,
        contacts: `Bob = EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v\n\nnot a line\nEve=0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91\n`,
        myAddresses: ADDRESS,
        lookupTokens: false,
        simulate: false,
        lookupAccounts: false,
        showInstructions: true,
        evm: true,
        evmUpstream: 'Rabby',
        rpcUrl: 'https://rpc.example.com',
        baseRpcUrl: 'https://base.example.com',
    };
    await worker.evaluate((settings) => chrome.storage.local.set(settings), kept);
    await popup.reload();
    await expect(popup.locator('#engine-status')).toHaveClass(/\b(up|down)\b/);
    await expect(popup.getByRole('list', { name: 'Address book' }).getByRole('listitem')).toHaveText([
        /^Bob EPjF/,
        'not a line Not used Remove',
        /^Eve 0xd9A1b0B1e1aE382DbDc898Ea68012FfcB2853a91/,
    ]);
    // Watch-only mode is on, which opens Advanced.
    await expect(popup.getByRole('radio', { name: /^Refuse it/ })).toBeChecked();
    await expect(popup.getByLabel('Address to connect as')).toHaveValue(ADDRESS);
    await expect(popup.getByRole('textbox', { name: 'RPC for Solana' })).toHaveValue(kept.rpcUrl);
    await expect(popup.getByRole('textbox', { name: 'RPC for Base' })).toHaveValue(kept.baseRpcUrl);
    for (const name of ['Show the explanation and ask first', 'Simulate over the RPC', 'Read the accounts an explanation needs']) {
        await expect(popup.getByRole('checkbox', { name })).not.toBeChecked();
    }
    await popup.getByRole('radio', { name: /^Pass it to your wallet/ }).check();
    await expect(popup.getByLabel('Solana wallet')).toHaveValue('Solflare');
    await expect(popup.getByLabel('Ethereum wallet')).toHaveValue('Rabby');
    // One change, and all the rest as it was.
    await expect.poll(() => worker.evaluate(() => chrome.storage.local.get(null))).toEqual({ ...kept, mode: 'passthrough' });
});
