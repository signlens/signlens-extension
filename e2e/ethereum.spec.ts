// SignLens before an Ethereum wallet: it
// announces itself as a wallet, explains what a dapp asks to be signed, and
// hands the request, unchanged, to the wallet behind it on Continue.

import { readFileSync } from 'node:fs';
import type { BrowserContext, Page } from '@playwright/test';
import { facetSlot } from '../src/worker/diamonds.ts';
import { clickToClose, expect, liveGate, test } from './support/extension.ts';

const WALLET = 'SignLens';
const BEHIND = 'Fake Ethereum Wallet';
const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
// The Solana wallet the settings name is nothing to the Ethereum one. The fake wallet's account is one of yours.
const ON = { evm: true, mode: 'passthrough', upstream: 'Fake Wallet', evmUpstream: BEHIND, myAddresses: ACCOUNT } as const;

const PERMIT = {
    types: {
        EIP712Domain: [
            { name: 'name', type: 'string' },
            { name: 'version', type: 'string' },
            { name: 'chainId', type: 'uint256' },
            { name: 'verifyingContract', type: 'address' },
        ],
        Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' },
        ],
    },
    primaryType: 'Permit',
    domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
    message: {
        owner: ACCOUNT,
        spender: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
        value: '115792089237316195423570985008687907853269984665640564039457584007913129639935',
        nonce: 0,
        deadline: '1794268800',
    },
};

/** Starts a request to SignLens's Ethereum provider and returns it with the window it opened. */
async function ask(context: BrowserContext, dapp: Page, method: string, params: unknown[]) {
    const asking = dapp.evaluate(
        ({ wallet, method, params }: { wallet: string; method: string; params: unknown[] }) =>
            window.ethereumRequest(wallet, method, params),
        { wallet: WALLET, method, params },
    );
    const gate = await liveGate(context);
    return { asking, gate };
}

/** What the wallet behind was asked to sign or send: its calls, less the ones that only read. */
function handed(dapp: Page) {
    return dapp.evaluate(() =>
        window.ethereumCalls.filter((call) => !['eth_chainId', 'eth_accounts', 'eth_getStorageAt'].includes(call.method)),
    );
}

test('SignLens is an Ethereum wallet unless the settings turn it off', async ({ configure, dapp }) => {
    const names = () => dapp.evaluate(() => window.ethereumWalletNames().sort());
    // On as it is installed: nothing has touched the setting yet.
    await expect.poll(names).toEqual([BEHIND, WALLET]);
    await configure({ evm: false });
    await expect.poll(names).toEqual([BEHIND]);
    await configure(ON);
    await expect.poll(names).toEqual([BEHIND, WALLET]);
    // What does not sign goes straight to the wallet behind.
    const accounts = await dapp.evaluate((wallet: string) => window.ethereumRequest(wallet, 'eth_accounts'), WALLET);
    expect(accounts.ok).toEqual([ACCOUNT]);
    await configure({ evm: false });
    await expect.poll(names).toEqual([BEHIND]);
});

test('a method SignLens does not know never reaches the wallet, and the popup says so', async ({ configure, dapp, popup }) => {
    await configure(ON);
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const refused = await dapp.evaluate((wallet: string) => window.ethereumRequest(wallet, 'wallet_grantPermissions', [{}]), WALLET);
    expect(refused.error).toContain('does not know "wallet_grantPermissions"');
    expect(await handed(dapp)).toEqual([]);
    await popup.reload();
    await expect(popup.locator('body')).toContainText('SignLens does not know "wallet_grantPermissions"');
});

test('a text to sign is shown as it is, and Continue hands the same request to the wallet behind', async ({ configure, context, dapp }) => {
    await configure(ON);
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const params = ['I agree to the terms.\nVersion 3', ACCOUNT];
    const { asking, gate } = await ask(context, dapp, 'personal_sign', params);
    await expect(gate.locator('#title')).toHaveText('Sign a message');
    await expect(gate.locator('#what')).toHaveText('personal_sign');
    await expect(gate.locator('#band-summary')).toHaveText('Sign a text message');
    // A text is signed for no chain: none is named.
    await expect(gate.locator('#network')).toBeHidden();
    // What is signed is on the page, not behind a toggle.
    const signed = gate.locator('.section').first();
    await expect(signed.locator('.section-title')).toHaveText('Text to sign');
    await expect(signed.locator('dd').first()).toBeVisible();
    await expect(signed.locator('dd').first()).toContainText('I agree to the terms.');
    await expect(signed.locator('dd').first()).toContainText('Version 3');
    // An Ethereum request is never sent with a rating.
    await expect(gate.locator('#feedback')).toBeVisible();
    await expect(gate.locator('#feedback-cover')).toBeHidden();
    expect(await handed(dapp)).toEqual([]);
    await clickToClose(gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await asking).ok).toBe('signed personal_sign');
    expect(await handed(dapp)).toEqual([{ method: 'personal_sign', params }]);
});

test('with the window off, a request with nothing marked High is passed on at once', async ({ configure, dapp }) => {
    await configure({ ...ON, askFirst: false });
    const params = ['I agree to the terms.\nVersion 3', ACCOUNT];
    const signed = await dapp.evaluate(
        ({ wallet, params }: { wallet: string; params: unknown[] }) => window.ethereumRequest(wallet, 'personal_sign', params),
        { wallet: WALLET, params },
    );
    expect(signed.ok).toBe('signed personal_sign');
    expect(await handed(dapp)).toEqual([{ method: 'personal_sign', params }]);
});

test('an unlimited permit is explained as the approval it is, with its warning', async ({ configure, context, dapp, popup }) => {
    await configure(ON);
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const { asking, gate } = await ask(context, dapp, 'eth_signTypedData_v4', [ACCOUNT, JSON.stringify(PERMIT)]);
    await expect(gate.locator('#band-summary')).toHaveText('Let 0x0000…8BA3 spend UNLIMITED USDC from your account');
    await expect(gate.locator('.findings li').first()).toContainText('take all of this token from your account');
    await expect(gate.locator('.severity').first()).toHaveText('High');
    await expect(gate.locator('.effects li')).toHaveCount(1);
    await expect(gate.locator('.section-title').first()).toHaveText('Who the signature is for');
    await clickToClose(gate.getByRole('button', { name: 'Reject' }));
    const answer = await asking;
    expect(answer.error).toContain('User rejected the request in SignLens');
    expect(answer.code).toBe(4001);
    expect(await handed(dapp)).toEqual([]);

    await popup.reload();
    const row = popup.locator('#history li').first();
    await expect(row.locator('.verdict')).toHaveText('warning');
    await expect(row.locator('.where')).toContainText('eth_signTypedData_v4');
});

test('a token approval sent as a transaction is explained, and Continue hands it on unchanged', async ({ configure, context, dapp }) => {
    await configure(ON);
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    // approve(spender, the largest number) on USDT.
    const data = `0x095ea7b3${'38b0c12ab81976e9417d4ebfe2a34db6df22e6ad'.padStart(64, '0')}${'f'.repeat(64)}`;
    const transaction = { from: ACCOUNT, to: '0xdAC17F958D2ee523a2206206994597C13D831ec7', data };
    const { asking, gate } = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(gate.locator('#title')).toHaveText('Sign a transaction');
    await expect(gate.locator('#band-summary')).toHaveText('Let 0x38B0…e6AD spend UNLIMITED USDT from your account');
    await expect(gate.locator('#band-verdict')).toHaveText(/warning/i);
    // Which chain it was explained for is the page's word: said, to hold against the wallet's own window.
    await expect(gate.locator('#network')).toHaveText(
        'Explained for Ethereum. Check that your wallet shows the same network before you approve there.',
    );
    await expect(gate.locator('.severity').first()).toHaveText('High');
    await expect(gate.locator('.section-title').first()).toHaveText('Token approval');
    await expect(gate.locator('.effects li')).toHaveCount(1);
    await clickToClose(gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await asking).ok).toBe('signed eth_sendTransaction');
    expect(await handed(dapp)).toEqual([{ method: 'eth_sendTransaction', params: [transaction] }]);
});

test('an Ethereum address that is not yours yet is asked about first; a yes keeps it, and the explanation says "you"', async ({
    configure,
    context,
    dapp,
    worker,
    server,
}) => {
    const solana = '7s3sVUDhvCy63hrSduWXzgG7aBg2MsjXVaZNqQwqL7Qp';
    await configure({ ...ON, myAddresses: solana });
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    // A send that names no sender: the account is the one the wallet says it has.
    const transaction = { to: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB', value: '0xde0b6b3a7640000' };
    const asking = dapp.evaluate(
        ({ wallet, params }: { wallet: string; params: unknown[] }) => window.ethereumRequest(wallet, 'eth_sendTransaction', params),
        { wallet: WALLET, params: [transaction] },
    );
    const ask = await liveGate(context, 'address.html');
    await expect(ask).toHaveTitle(/^Is this address yours\?/);
    // In lowercase, as SignLens keeps it: the same letters a wallet shows, some of them in capitals there.
    await expect(ask.locator('#claimed')).toHaveText(ACCOUNT.toLowerCase());
    // What a wallet shows of it is in bold: the four characters after 0x, and the last four.
    await expect(ask.locator('#claimed b')).toHaveText(['0xd8da', '6045']);
    // Your Solana address is none of an Ethereum request's.
    await expect(ask.locator('#mine-empty')).toBeVisible();
    await expect(ask.getByRole('button', { name: 'Reject' })).toBeFocused();
    expect(server.apiCalls).toEqual([]);
    await clickToClose(ask.getByRole('button', { name: "It's mine, add it" }));
    await expect
        .poll(() => worker.evaluate(() => chrome.storage.local.get('myAddresses')))
        .toEqual({ myAddresses: `${solana}\n${ACCOUNT.toLowerCase()}` });
    const gate = await liveGate(context);
    await expect(gate.locator('#band-summary')).toHaveText('Send 1 ETH to 0xbBbB…BBbB');
    await expect(gate.locator('.effects li')).toContainText('You send 1 ETH from Your account (0xd8dA…6045)');
    await clickToClose(gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await asking).ok).toBe('signed eth_sendTransaction');
    expect(await handed(dapp)).toEqual([{ method: 'eth_sendTransaction', params: [transaction] }]);
});

test('a contract behind a proxy is explained for the code SignLens reviewed, and blocked once it points elsewhere', async ({
    configure,
    context,
    dapp,
    server,
}) => {
    // What the proxy points to is read from the RPC of the settings, by the extension itself.
    await configure({ ...ON, ethereumRpcUrl: server.rpc });
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    // Aave v3's pool, a proxy; supply(USDT, 1 USDT, the account, no referral code).
    const pool = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
    const word = (hex: string) => hex.replace('0x', '').toLowerCase().padStart(64, '0');
    const data = `0x617ba037${word('0xdAC17F958D2ee523a2206206994597C13D831ec7')}${word('f4240')}${word(ACCOUNT)}${word('0')}`;
    const transaction = { from: ACCOUNT, to: pool, data };
    const slot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
    const pointsTo = (implementation: string) => server.ethStorage(pool, slot, `0x${word(implementation)}`);

    // Pointing to the implementation the description was reviewed for: explained, and handed on.
    pointsTo('0x4295fe69b3e978eb511e4558b4407ad871612fcb');
    const first = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(first.gate.locator('#band-summary')).toHaveText('Supply 1 USDT to Aave for Your account (0xd8dA…6045)');
    await expect(first.gate.locator('#band-verdict')).toHaveText(/ok/i);
    await expect(first.gate.locator('.section-title').first()).toHaveText('Supply');
    await expect(first.gate.locator('.effects li')).toHaveCount(2);
    // What Aave's own file says of the call is there to compare, folded and marked as the app's.
    const folded = first.gate.getByRole('button', { name: "The app's own description Supply" });
    await expect(folded).toHaveAttribute('aria-expanded', 'false');
    await folded.click();
    await expect(first.gate.locator('.disclosure.section', { has: folded }).locator('dt')).toHaveText([
        'Amount to supply',
        'Collateral recipient',
        'Referral Code',
    ]);
    await clickToClose(first.gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await first.asking).ok).toBe('signed eth_sendTransaction');
    expect(await handed(dapp)).toEqual([{ method: 'eth_sendTransaction', params: [transaction] }]);

    // A function of the pool that Aave's file describes and SignLens has not reviewed: shown in the app's words,
    // its description open, warned of and not blocked. setUserUseReserveAsCollateralOnBehalfOf(WBTC, true, the
    // account): a user's wallet has no reason to call it, so that it is not likely to be reviewed soon.
    const collateral = {
        from: ACCOUNT,
        to: pool,
        data: `0x972b35fa${word('0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599')}${word('1')}${word(ACCOUNT)}`,
    };
    const described = await ask(context, dapp, 'eth_sendTransaction', [collateral]);
    await expect(described.gate.locator('#band-summary')).toHaveText('Manage collateral with Aave v3 Pool, as its app describes it');
    await expect(described.gate.locator('#band-verdict')).toHaveText(/warning/i);
    await expect(described.gate.locator('.findings li').first()).toContainText('SignLens has not checked what this call does');
    await expect(described.gate.locator('.effects li')).toHaveCount(0);
    const open = described.gate.getByRole('button', { name: "The app's own description Manage collateral" });
    await expect(open).toHaveAttribute('aria-expanded', 'true');
    await expect(described.gate.locator('.disclosure.section', { has: open }).locator('dt')).toHaveText([
        'For asset',
        'Use as collateral',
        'Debtor',
    ]);
    await clickToClose(described.gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await described.asking).ok).toBe('signed eth_sendTransaction');

    // Upgraded since: the same call is blocked, and says why.
    pointsTo('0x1111111111111111111111111111111111111111');
    const second = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(second.gate.locator('#band-verdict')).toHaveText(/blocked/i);
    await expect(second.gate.locator('.findings li').first()).toContainText('The code of Aave v3 Pool was replaced');
    await clickToClose(second.gate.getByRole('button', { name: 'Reject' }));
    expect((await second.asking).error).toContain('User rejected the request in SignLens');
    // The wallet in the page was asked nothing of the chain's storage: a page could answer in its place.
    expect(await dapp.evaluate(() => window.ethereumCalls.some((call) => call.method === 'eth_getStorageAt'))).toBe(false);
});

test('a function of a diamond is explained for the code SignLens reviewed, and blocked once other code runs it', async ({
    configure,
    context,
    dapp,
    server,
}) => {
    // A swap of 0.0666 ETH for USDC through LI.FI, from a mainnet transaction. LI.FI's contract is a diamond (ERC-2535):
    // which code runs this function now is read from the contract's storage, over the RPC of the settings.
    const file = new URL('../test/fixtures/lifi_swap_eth_for_usdc.transaction.json', import.meta.url);
    const transaction = JSON.parse(readFileSync(file, 'utf8')) as { from: string; to: string; data: string };
    await configure({ ...ON, myAddresses: transaction.from, ethereumRpcUrl: server.rpc });
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const runBy = (facet: string) =>
        server.ethStorage(transaction.to, facetSlot(transaction.data.slice(0, 10)), `0x${facet.replace('0x', '').padStart(64, '0')}`);

    runBy('0x02db8a1c2170aee6cd17715ecd1c567c9b296e2c');
    const first = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(first.gate.locator('#band-summary')).toHaveText('Swap 0.0666 ETH for at least 100.431175 USDC through LI.FI');
    await expect(first.gate.locator('#band-verdict')).toHaveText(/ok/i);
    await clickToClose(first.gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await first.asking).ok).toBe('signed eth_sendTransaction');
    expect(await handed(dapp)).toEqual([{ method: 'eth_sendTransaction', params: [transaction] }]);

    // LI.FI's owner put another contract in its place since: the same call is blocked, and says why.
    runBy('0x1111111111111111111111111111111111111111');
    const second = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(second.gate.locator('#band-verdict')).toHaveText(/blocked/i);
    await expect(second.gate.locator('.findings li').first()).toContainText('The code of LI.FI Diamond was replaced');
    await clickToClose(second.gate.getByRole('button', { name: 'Reject' }));
    expect((await second.asking).code).toBe(4001);
    expect(await handed(dapp)).toHaveLength(1);
});

test("a liquidity position's tokens are read from the RPC of the settings, not through the page, and name what is paid", async ({
    configure,
    context,
    dapp,
    server,
}) => {
    // Liquidity added to position #398374 of Uniswap's v4 position manager: the call
    // bounds what is paid in two tokens it does not name (mainnet transaction
    // 0x3278e2bcb1ce86cb9aa39108eaf01804218775e895e8dc5ca5f2f8dfe103b3d3).
    const manager = '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e';
    const data =
        '0xdd46508f0000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000006af4cabe00000000000000000000000000000000000000000000000000000000000002600000000000000000000000000000000000000000000000000000000000000040000000000000000000000000000000000000000000000000000000000000008000000000000000000000000000000000000000000000000000000000000000030012120000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000300000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000140000000000000000000000000000000000000000000000000000000000000018000000000000000000000000000000000000000000000000000000000000000c00000000000000000000000000000000000000000000000000000000000061426000000000000000000000000000000000000000000003afa665fcfa04e01a05d0000000000000000000000000000000000000000000000452cc5fbaf8b9b1bc1000000000000000000000000000000000000000000338ec17a31ee520f35ecc600000000000000000000000000000000000000000000000000000000000000a00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002000000000000000000000000058d7fa7356d68c494c2de09f95d55c2ff2d38bd3000000000000000000000000000000000000000000000000000000000000002000000000000000000000000096a5399d07896f757bd4c6ef56461f58db951862';
    const transaction = { from: ACCOUNT, to: manager, data };
    const word = (hex: string) => hex.padStart(64, '0');
    const asked = `0x7ba03aad${word((398374).toString(16))}`;
    await configure({ ...ON, ethereumRpcUrl: server.rpc });
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);

    // With no answer from the RPC the call is not explained.
    const unread = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(unread.gate.locator('#band-summary')).toHaveText(/^Send a transaction to/);
    await expect(unread.gate.locator('#band-verdict')).toHaveText(/blocked/i);
    await clickToClose(unread.gate.getByRole('button', { name: 'Reject' }));
    await unread.asking;

    // The manager's answer: the pool's two tokens, then the rest of its key.
    const tokens = ['58d7fa7356d68c494c2de09f95d55c2ff2d38bd3', '96a5399d07896f757bd4c6ef56461f58db951862'];
    server.ethCall(manager, asked, `0x${[...tokens, 'bb8', '3c', '0', '0'].map(word).join('')}`);
    const { asking, gate } = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(gate.locator('#band-summary')).toHaveText(/^Add liquidity to the Uniswap v4 position #398374 with up to /);
    await expect(gate.locator('.effects li')).toHaveCount(2);
    await expect(gate.getByText("Position's tokens, as your RPC reports them").first()).toBeAttached();
    // Asked of the RPC, from the worker; the wallet in the page was asked no such thing.
    const read = server.calls.filter((call) => call.method === 'eth_call').map((call) => call.params?.[0]);
    expect(read).toContainEqual({ to: manager, data: asked });
    expect(await dapp.evaluate(() => window.ethereumCalls.some((call) => call.method === 'eth_call'))).toBe(false);
    await clickToClose(gate.getByRole('button', { name: `Continue to ${BEHIND}` }));
    expect((await asking).ok).toBe('signed eth_sendTransaction');
    expect(await handed(dapp)).toContainEqual({ method: 'eth_sendTransaction', params: [transaction] });
});

test('a transaction that is not explained is shown so and is not passed on unless the user insists', async ({
    configure,
    context,
    dapp,
}) => {
    await configure(ON);
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const transaction = { from: ACCOUNT, to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x095ea7b3' };
    const { asking, gate } = await ask(context, dapp, 'eth_sendTransaction', [transaction]);
    await expect(gate.locator('#title')).toHaveText('Sign a transaction');
    await expect(gate.locator('#band-verdict')).toHaveText(/blocked/i);
    await expect(gate.locator('.findings li').first()).toContainText('This call is not one that is explained here yet');
    // What was not explained can be saved, as the engine reads it.
    const save = gate.locator('a.save');
    await expect(save).toHaveText('Save the request');
    await expect(save).toHaveAttribute('download', /^\d{8}T\d{6}-localhost(_\d+)?\.json$/);
    const saved = JSON.parse(
        decodeURIComponent(((await save.getAttribute('href')) ?? '').replace(/^data:application\/json;charset=utf-8,/, '')),
    );
    expect(saved.method).toBe('eth_sendTransaction');
    expect(saved.params).toEqual([transaction]);
    expect(saved.chain_id).toBe('0x1');
    await clickToClose(gate.getByRole('button', { name: 'Reject' }));
    expect((await asking).error).toContain('User rejected the request in SignLens');
    expect(await handed(dapp)).toEqual([]);
});

test('with several Ethereum wallets and none chosen, a connect asks which, keeps the choice, and the popup lists them', async ({
    configure,
    context,
    dapp,
    popup,
    worker,
}) => {
    await configure({ evm: true, mode: 'passthrough', upstream: '', evmUpstream: '' });
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    await dapp.evaluate(() => window.addEthereumWallet('Other Ethereum Wallet'));
    // A page reading its accounts as it loads is not asked anything, and has none yet.
    expect((await dapp.evaluate((wallet: string) => window.ethereumRequest(wallet, 'eth_accounts'), WALLET)).ok).toEqual([]);

    const connecting = dapp.evaluate((wallet: string) => window.ethereumRequest(wallet, 'eth_requestAccounts'), WALLET);
    const chooser = await liveGate(context, 'wallet.html');
    await expect(chooser.locator('.wallet-name')).toHaveText([BEHIND, 'Other Ethereum Wallet']);
    await clickToClose(chooser.getByRole('button', { name: 'Other Ethereum Wallet' }));
    expect((await connecting).ok).toBe('Other Ethereum Wallet answered eth_requestAccounts');
    // Kept as the Ethereum wallet of the settings; the Solana one is as it was.
    await expect
        .poll(() => worker.evaluate(() => chrome.storage.local.get(['upstream', 'evmUpstream'])))
        .toEqual({ upstream: '', evmUpstream: 'Other Ethereum Wallet' });
    const next = await dapp.evaluate((wallet: string) => window.ethereumRequest(wallet, 'eth_call', []), WALLET);
    expect(next.ok).toBe('Other Ethereum Wallet answered eth_call');

    await dapp.bringToFront();
    await popup.reload();
    const select = popup.getByLabel('Ethereum wallet');
    await expect(select.locator('option')).toHaveText(['Ask me when a page has several', BEHIND, 'Other Ethereum Wallet']);
    await expect(select).toHaveValue('Other Ethereum Wallet');
});

test('what the RPC says a transaction would do is held against the explanation, and unblocks nothing', async ({
    configure,
    context,
    dapp,
    server,
}) => {
    const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
    const stranger = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const word = (hex: string) => hex.replace('0x', '').toLowerCase().padStart(64, '0');
    const transfer = (token: string, from: string, to: string, units: number) => ({
        address: token,
        topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', `0x${word(from)}`, `0x${word(to)}`],
        data: `0x${word(units.toString(16))}`,
    });
    await configure({ ...ON, simulate: true, ethereumRpcUrl: server.rpc });
    await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain(WALLET);
    const send = { from: ACCOUNT, to: usdc, data: `0xa9059cbb${word(stranger)}${word((5_000_000).toString(16))}` };

    // As explained: said quietly.
    server.ethSimulation({ status: '0x1', logs: [transfer(usdc, ACCOUNT, stranger, 5_000_000)] });
    const agreed = await ask(context, dapp, 'eth_sendTransaction', [send]);
    await expect(agreed.gate.locator('#band-summary')).toHaveText('Send 5 USDC to 0xbBbB…BBbB');
    await expect(agreed.gate.locator('#band-verdict')).toHaveText(/ok/i);
    await expect(agreed.gate.locator('.findings')).toContainText('The simulation agrees with this explanation');
    await expect(agreed.gate.getByText('Simulated outcome').first()).toBeAttached();
    await clickToClose(agreed.gate.getByRole('button', { name: 'Reject' }));
    await agreed.asking;

    // More leaves than it says: a warning, first.
    const wbtc = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
    server.ethSimulation({
        status: '0x1',
        logs: [transfer(usdc, ACCOUNT, stranger, 5_000_000), transfer(wbtc, ACCOUNT, stranger, 100_000_000)],
    });
    const more = await ask(context, dapp, 'eth_sendTransaction', [send]);
    await expect(more.gate.locator('#band-verdict')).toHaveText(/warning/i);
    await expect(more.gate.locator('.findings li').first()).toContainText(
        'The simulation shows 1 WBTC leaving your account, which this explanation does not state',
    );
    await clickToClose(more.gate.getByRole('button', { name: 'Reject' }));
    await more.asking;

    // A call no one has described: blocked, however good its outcome looks, which is shown.
    server.ethSimulation({ status: '0x1', logs: [transfer(usdc, stranger, ACCOUNT, 900_000_000)] });
    const unknown = await ask(context, dapp, 'eth_sendTransaction', [{ from: ACCOUNT, to: stranger, data: '0x12345678' }]);
    await expect(unknown.gate.locator('#band-verdict')).toHaveText(/blocked/i);
    await expect(unknown.gate.getByText('+900 USDC').first()).toBeAttached();
    await clickToClose(unknown.gate.getByRole('button', { name: 'Reject' }));
    expect((await unknown.asking).code).toBe(4001);
    // Asked by the extension, never through the wallet in the page.
    expect(await dapp.evaluate(() => window.ethereumCalls.some((call) => call.method === 'eth_simulateV1'))).toBe(false);
});
