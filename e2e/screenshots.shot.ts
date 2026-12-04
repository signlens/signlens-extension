// The README's screenshots, of the real window and popup on explanations
// the API gave for mainnet transactions (and, for Ethereum, for requests
// asked of the extension here), in the light and the dark theme,
// and the same in Simplified Chinese for the store's Chinese listing:
// `npm run screenshots` writes them to docs/images/ (the Chinese ones need
// a Chinese font where they are made). Not part of the suite: playwright.screenshots.config.ts
// runs the *.shot.ts files alone, so a test run never writes an image.

import { fileURLToPath } from 'node:url';
import type { ExplainedRow, HistoryEntry } from '../src/shared/model.ts';
import type { Explanation } from '../src/shared/types.ts';
import { verdictOf } from '../src/shared/verdict.ts';
import { t, useLocale } from '../src/shared/words.ts';
import { fixture, recorded } from '../test/server.ts';
import { expect, liveGate, test } from './support/extension.ts';
import { request, windowFor } from './support/windows.ts';

const IMAGES = fileURLToPath(new URL('../docs/images/', import.meta.url));
const SITE = 'https://dapp.example';

/** The row the worker keeps for `transaction`, explained as recorded in `explanation`. */
function row(transaction: string, explanation: string, simulation: string | null): ExplainedRow {
    const document = recorded(explanation) as Explanation;
    const bytes = fixture(transaction).base64;
    return {
        kind: 'explained',
        verdict: verdictOf(document),
        text: document.text ?? '',
        summary: document.summary,
        findings: document.findings,
        effects: document.effects,
        sections: document.sections,
        digest: document.raw?.digest ?? null,
        reportedSummary: document.summary.text,
        transaction: bytes,
        tables: null,
        simulation,
        hints: [],
        capture: `${bytes}\n`,
    };
}

// Ethereum: the fake wallet's account, one of yours, asked to sign by a dapp as a real one asks.
const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const ETHEREUM = {
    evm: true,
    mode: 'passthrough',
    upstream: 'Fake Wallet',
    evmUpstream: 'Fake Ethereum Wallet',
    myAddresses: ACCOUNT,
} as const;
const word = (hex: string) => hex.replace('0x', '').toLowerCase().padStart(64, '0');
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
// A permit that lets Permit2 spend every USDC of the account: a signature, which a balance preview shows nothing of.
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
    domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: USDC },
    message: {
        owner: ACCOUNT,
        spender: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
        value: '115792089237316195423570985008687907853269984665640564039457584007913129639935',
        nonce: 0,
        deadline: '1825804800',
    },
};
// Aave v3's pool, a proxy, and the code its description was reviewed for; borrow(USDC, 2,500 USDC, variable rate, no referral code, the account).
const POOL = '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2';
const POOL_CODE = '0x4295fe69b3e978eb511e4558b4407ad871612fcb';
const POOL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const BORROW = {
    from: ACCOUNT,
    to: POOL,
    data: `0xa415bcad${word(USDC)}${word((2_500_000_000).toString(16))}${word('2')}${word('0')}${word(ACCOUNT)}`,
};

/** The pictures in each language: English, the README's; Simplified Chinese, the store's Chinese listing's. */
const LANGUAGES = [
    { tag: 'en', browser: 'en-US', suffix: '' },
    { tag: 'zh-Hans', browser: 'zh-CN', suffix: '-zh-Hans' },
] as const;

for (const language of LANGUAGES) {
    test.describe(`in ${language.tag}`, () => {
        test.use({ browserLocale: language.browser });
        // An explanation the API gave in this language, and the worker's words for a simulation as this reader reads them.
        const named = (name: string): string => (language.tag === 'en' ? name : `${name}.${language.tag}`);
        const changes = (count: number): string => {
            if (language.tag === 'en') return `${count} balance changes, unverified`;
            useLocale(language.tag);
            const words = t('worker-simulation-changes', { count });
            useLocale('en');
            return words;
        };
        const TRANSFER = () =>
            row('legacy_durable_nonce_token_transfer', named('legacy_durable_nonce_token_transfer.simulated_to_contact'), changes(2));
        const SWAP = () => row('swap__sol_from_wallet', named('swap__sol_from_wallet.tables_read'), changes(4));
        const UNRESOLVED = () => row('swap__both_mints_named', named('swap__both_mints_named'), null);
        // The README's first image: what a balance preview shows as USDC leaving, explained as what it is for.
        const DEPOSIT = () => row('deposit__usdc_into_kamino_lend', named('deposit__usdc_into_kamino_lend'), null);

        // Ethereum, asked of the extension as a dapp asks: a signature that approves, and a loan taken.
        const ETHEREUM_CASES = [
            { name: 'permit', what: 'an unlimited permit', method: 'eth_signTypedData_v4', params: [ACCOUNT, JSON.stringify(PERMIT)] },
            { name: 'borrow', what: 'a borrow from Aave', method: 'eth_sendTransaction', params: [BORROW] },
        ];
        for (const shot of ETHEREUM_CASES) {
            test(`Ethereum: the window, on ${shot.what} (light and dark)`, async ({ configure, context, dapp, server, worker }) => {
                await configure({ ...ETHEREUM, ethereumRpcUrl: server.rpc });
                server.ethStorage(POOL, POOL_SLOT, `0x${word(POOL_CODE)}`);
                await expect.poll(() => dapp.evaluate(() => window.ethereumWalletNames())).toContain('SignLens');
                // Never answered: its window is closed below, and the request refused with it.
                dapp.evaluate(({ method, params }) => window.ethereumRequest('SignLens', method, params), shot).catch(() => {});
                const asked = await liveGate(context);
                await expect(asked.locator('#band-summary')).not.toBeEmpty();
                // The request as the worker keeps it, shown again for a site and a wallet a reader knows:
                // the test's own page is at a port of the day, and its wallet is named as a fake.
                const kept = await worker.evaluate(async () => {
                    const all = await chrome.storage.session.get(null);
                    return Object.entries(all).find(([key]) => key.startsWith('pending:confirm.html:'))?.[1];
                });
                await asked.close();
                const gate = await windowFor(context, worker, { ...(kept as object), origin: SITE, upstream: 'MetaMask' });
                await expect(gate.locator('#band-summary')).not.toBeEmpty();
                await gate.setViewportSize({ width: 520, height: 680 });
                // While the API's answers are recorded (scripts/record-api.ts), these run for the answers alone.
                if (process.env.SIGNLENS_RECORD === '1') return;
                for (const scheme of ['light', 'dark'] as const) {
                    await gate.emulateMedia({ colorScheme: scheme });
                    await gate.screenshot({ path: `${IMAGES}ethereum-${shot.name}${language.suffix}-${scheme}.png` });
                }
            });
        }

        // Each in both themes: the README shows a reader the one their GitHub uses.
        for (const scheme of ['light', 'dark'] as const) {
            test(`the window, on a USDC deposit into Kamino Lend (${scheme})`, async ({ context, worker }) => {
                const gate = await windowFor(context, worker, request({ origin: SITE, upstream: 'Phantom', rows: [DEPOSIT()] }));
                await gate.setViewportSize({ width: 520, height: 680 });
                await gate.emulateMedia({ colorScheme: scheme });
                await gate.screenshot({ path: `${IMAGES}deposit${language.suffix}-${scheme}.png` });
            });

            test(`the window, on a transfer that is valid until its nonce is used (${scheme})`, async ({ context, worker }) => {
                const gate = await windowFor(context, worker, request({ origin: SITE, upstream: 'Phantom', rows: [TRANSFER()] }));
                // The size the gate opens it at (src/worker/gate.ts).
                await gate.setViewportSize({ width: 520, height: 680 });
                await gate.emulateMedia({ colorScheme: scheme });
                await gate.screenshot({ path: `${IMAGES}window${language.suffix}-${scheme}.png` });
            });

            test(`the popup, with the requests of the last minutes (${scheme})`, async ({ configure, popup, worker }) => {
                // The API the harness replays, so that the status line says what a working one says.
                await configure({});
                const at = Date.now();
                const history: HistoryEntry[] = [
                    request({ time: at, origin: SITE, upstream: 'Phantom', rows: [TRANSFER()], decision: 'continue' }),
                    request({ time: at - 60_000, origin: SITE, upstream: 'Phantom', rows: [SWAP()], decision: 'continue' }),
                    request({ time: at - 180_000, origin: SITE, upstream: 'Phantom', rows: [UNRESOLVED()], decision: 'reject' }),
                ];
                await worker.evaluate((kept) => chrome.storage.session.set({ history: kept, unseen: 0 }), history);
                await popup.setViewportSize({ width: 480, height: 640 });
                await popup.emulateMedia({ colorScheme: scheme });
                await popup.reload();
                await popup.locator('#tab-requests').click();
                await popup.locator('body').screenshot({ path: `${IMAGES}popup${language.suffix}-${scheme}.png` });
            });
        }
    });
}
