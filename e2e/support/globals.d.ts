// What the test dapp (test/dapp.html) puts on `window` for the tests to drive.

interface Window {
    walletNames(): string[];
    connect(wallet: string): Promise<string>;
    connectSilently(wallet: string): Promise<string[]>;
    accountsOf(wallet: string): string[];
    disconnect(wallet: string): Promise<void>;
    /** The transaction versions the wallet lists, to sign and to sign and send; `null` for a way it does not have. */
    versionsOf(wallet: string): { sign: (string | number)[] | null; send: (string | number)[] | null };
    /** The keys of each change SignLens told the page of, sorted. */
    changes: string[][];
    sign(wallet: string, base64: string, method?: string, chain?: string): Promise<{ account?: string; signed?: number; error?: string }>;
    signTricky(wallet: string, base64: string, trick: 'mutate' | 'getter'): Promise<{ signed?: boolean; error?: string }>;
    signUnconnected(wallet: string, base64: string): Promise<{ signed?: boolean; error?: string }>;
    signAs(wallet: string, base64: string, address: string): Promise<{ signed?: number; error?: string }>;
    signMessage(wallet: string, text: string): Promise<{ signed?: boolean; error?: string }>;
    fakeCalls: { method: string; count: number }[];
    /** The transactions the fake wallet was handed, base64. */
    fakeSigned: string[];
    /** Registers another wallet under `name`, with the fake one's icon or `icon`, as a second extension would. */
    addWallet(name: string, icon?: string): void;
    /** What the wallets `addWallet` registered were asked to sign. */
    otherCalls: { wallet: string; count: number }[];
    /** The Ethereum wallets that announce themselves (EIP-6963) when the dapp asks, by name. */
    ethereumWalletNames(): string[];
    /** Asks the Ethereum wallet named for `method` with `params`: what it answered, or the error it threw. */
    ethereumRequest(wallet: string, method: string, params?: unknown[]): Promise<{ ok?: unknown; error?: string; code?: number }>;
    /** What the fake Ethereum wallet was asked, and the ones `addEthereumWallet` announced, each under its name. */
    ethereumCalls: { wallet?: string; method: string; params?: unknown }[];
    /** For a contract a test makes a proxy, the implementation the fake Ethereum wallet says it points to. */
    ethereumImplementations: Record<string, string>;
    /** Announces another Ethereum wallet under `name`, as a second extension would. */
    addEthereumWallet(name: string): void;
    /** Where the page's code ran on an answer from SignLens, and what `window.event` was there. */
    eventsSeen: string[];
}
