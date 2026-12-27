# Firefox Add-ons (addons.mozilla.org)

What SignLens's listing on addons.mozilla.org says, and how a version is
submitted. Each field below is pasted as it is; the screenshots and the
icon are the files beside this one.

## Submitting a version

1. A Mozilla account with two-step authentication, which the store
   requires of developers, and its developer agreement accepted at
   <https://addons.mozilla.org/developers/>.
2. **Submit a New Add-on**, **On this site**, the first time; afterwards
   **Upload New Version** on the add-on's page.
3. The package: `signlens-extension-firefox-X.Y.Z.zip` from the GitHub
   release, the same bytes `npm run package` builds. Platforms: Firefox for
   desktop only; leave Firefox for Android unticked (the store's validator
   warns that Android 140 predates its data-consent support, which does
   not apply to a desktop add-on).
4. Source code: **Yes**. The release's source archive: GitHub's "Source
   code (zip)" for the tag, or `git archive --format=zip -o
   signlens-extension-src-X.Y.Z.zip vX.Y.Z`. The reviewer rebuilds it as
   [`DEVELOPMENT.md`](../../DEVELOPMENT.md#building-for-review) says.
5. The listing fields below, the first time, and the notes to the reviewer.
   Release notes for a version: its section of `CHANGELOG.md`
   (`node scripts/release-notes.ts X.Y.Z`), without the "Checking the
   packages" it ends on, which is about the GitHub release's zip, not the
   copy the store signs. A version that follows some never submitted here
   (0.3.1 after 0.2.0) has notes for all of them, since a store user meets
   them at once; its notes to the reviewer then open with what changed
   since the last version here: the permissions, the data collected, and
   what the validator newly warns about.
6. **Experimental**: no. **Requires payment**: no.

The store signs the package it publishes: the `.xpi` Firefox installs has
Mozilla's signature added to the same files, so its bytes differ from the
release's zip, whose SHA-256 the release states.

## Listing

| Field | Value |
|---|---|
| Name | SignLens (beta), the manifest's (`locales/en/manifest.ftl`) |
| Add-on URL | `signlens-beta`: <https://addons.mozilla.org/firefox/addon/signlens-beta/> |
| Summary | the manifest's description (`locales/en/manifest.ftl`), below |
| Categories | Privacy & Security |
| Tags | security; anti malware too, if wanted, for the drainers it blocks. AMO offers a fixed list, without solana, wallet, crypto or web3, and privacy is left off: SignLens sends each transaction to its server, where a privacy add-on is expected to send less |
| Homepage | <https://signlens.dev> |
| Support email | support@signlens.dev |
| Support site | <https://github.com/signlens/signlens-extension/issues> |
| License | Apache License 2.0 |
| Icon | `icon-64.png` |
| Default locale | English (US) |

### Summary

See what a Solana or Ethereum transaction does before you sign it.
Explains each request, then hands it unchanged to your wallet.

### Description

```markdown
**SignLens explains, in plain words, each Solana or Ethereum transaction a dapp asks you to sign, before your wallet signs it, and says so when it cannot.**

Your wallet's preview shows what leaves your wallet. SignLens says where it goes and what it is for: a deposit into a lending market, a liquidity position, a stake, a leveraged order, or a drain.

**How it works**

- In a dapp, connect **SignLens** as your wallet. SignLens connects, in turn, to the wallet you already use: Phantom, Backpack, Solflare or another Solana wallet, and MetaMask, Rabby or another Ethereum wallet.
- Each request opens the SignLens window first: the verdict (OK, Warning or Blocked), what the transaction does, and what SignLens found.
- Continue, and the exact request SignLens explained goes to your wallet, which asks you as usual. SignLens holds no keys and signs nothing.

**What it warns about**

- An account or a whole wallet handed to someone else, which moves nothing when you sign
- Spending rights, an unlimited one spelled out
- Ethereum permits, which let someone take your tokens with nothing but your signature
- Signatures that never expire (durable nonces)
- Addresses that only look like yours or a contact's
- Solana programs it has no reviewed description of and Ethereum requests it cannot explain, blocked rather than guessed
- Multisig approvals, with the proposal's steps read from your RPC
- A swap that pays someone else

**What it sends**

In this beta the explanation is computed by SignLens's server, api.signlens.dev. Each transaction you are asked to sign goes there, with the addresses it loads, a simulation's outcome, the accounts it names as your RPC returned them, your addresses and the addresses in your address book, so that the explanation can say "you" and tell your contacts from lookalikes; the names in your address book stay in your browser. The server keeps verdicts and finding codes, not the transaction. Your RPC, by default solana-rpc.publicnode.com, is asked for what the transaction refers to and simulates it. With the Ethereum setting on, as it is unless you turn it off, each Ethereum request goes there too: the text, typed data or transaction you are asked to sign, the chain, your Ethereum addresses and those in your address book, and with a sign-in, once you allow it, the site you are on; the server keeps its verdict and finding codes, never the text or your addresses. A rating sends nothing until you give one, and the site and SignLens's version only once you allow them. The privacy policy below, and https://signlens.dev/privacy, say it all.

Solana and Ethereum mainnet, and, early, Base, on a computer. Open source under the Apache 2.0 licence, and built reproducibly: https://github.com/signlens/signlens-extension

SignLens is not affiliated with the wallets and projects whose programs it explains.
```

### Privacy policy

```text
SignLens privacy policy. Last changed 28 December 2026.

What the SignLens extension sends, to whom, and what is kept.

WHAT GOES TO THE SIGNLENS API
In this beta, SignLens's server (api.signlens.dev) computes the explanation. For each transaction a dapp asks you to sign, the extension sends the SignLens API: the transaction, the addresses its lookup tables load, the outcome of the simulation if it ran, at most eight of your addresses from the settings (in watch-only mode the watched one), so that the explanation can say "you"; the language you chose in the settings, if any, then the languages your browser asks for, at most eight in all, so that it is worded in the first of them SignLens has; and at most 64 addresses from your address book, each with a stand-in for its name: its place in the list and a random tag drawn for each request, which says nothing of the name. The extension puts the names back before the window shows the explanation, so they never leave your browser. When account lookup is on and the explanation names accounts it would read, such as a multisig proposal and the transaction it stores or a DAO proposal and its options, it asks again with those accounts as your RPC returned them, at most twice. When token lookup is on and the explanation leaves tokens unnamed, it asks again with their symbols. It also asks again when you press "Try again" or "Show in English" in the window. This happens when the dapp asks, before the window opens, and also when "Show the explanation and ask first" is off and no window opens.

For each request the API logs the time, how long it took, the verdict, the finding codes, the program names, the size and a SHA-256 hash of the transaction's message, and keeps nothing else. The hash cannot be turned back into the transaction, but once the transaction is on chain anyone can compute the same hash from it, so a log line can be matched to that transaction and its signer. A Solana message to sign never leaves the extension: SignLens shows it as it is.

ETHEREUM REQUESTS, UNLESS YOU TURN THEM OFF
With "Explain Ethereum requests" on in the settings, as it is unless you turn it off, SignLens also stands before your Ethereum wallet. For each request an Ethereum site asks you to sign, the extension sends the SignLens API the request as the site made it: the text to sign, the typed data (a token approval or an order, for instance) or the transaction; the chain your wallet says it is on; at most eight of your Ethereum addresses from the settings, so that the explanation can say "you"; at most 64 Ethereum addresses from your address book, each with a stand-in for its name, as above; and your languages, as above. With a sign-in message it also sends the site you are on, to be checked against the site the message names, only once you allow it: Firefox asks when you turn Ethereum requests on, and "Permissions and data" in its add-ons manager changes the answer. Without it, the window says that the site could not be checked. For a transaction it also sends what it read from your RPC, below: which code each contract the transaction calls runs, when that code can be replaced, for the contract or for the function called; and for each Uniswap or Aerodrome liquidity position the transaction names only by its number, its two tokens and, for a position of Uniswap v3 or Aerodrome, who holds it; and, when simulation is on, what your RPC says the transaction would do. Your Solana addresses and the Solana addresses in your address book do not go with an Ethereum request.

For an Ethereum request the API logs the time, how long it took, the verdict, the finding codes, the request's method (such as personal_sign) and its chain, the size, and for a message the Keccak-256 hash that is signed, and keeps nothing else: never the text, the typed data, your addresses or the site. Whoever has the message, the site that asked among them, can compute the same hash, and so match a log line to it.

YOUR IP ADDRESS
Every request reaches the API through Cloudflare, which sees your IP address, as it does for any site it serves. The API uses the address only to count your requests against its limit, in memory and as a keyed hash, and logs it nowhere.

WHERE THE API RUNS
The SignLens API runs on two servers, one SignLens runs itself and one it rents from Google Cloud in the United States. Cloudflare sends each request to the one nearer to you, and to the other when one is down; Google processes the requests that reach its server for SignLens. Each keeps its own log and the feedback it receives, as below, and SignLens copies the feedback to its own computer to read it.

YOUR RPC AND THE TOKEN LIST
The RPC in the settings, by default the public solana-rpc.publicnode.com, is asked for the lookup tables of every transaction that uses any, sees the whole transaction when simulation is on, is asked for the accounts an explanation names when account lookup is on, and for the mints of unlisted tokens when token lookup is on. Those mints also go to the token list, by default Jupiter's lite-api.jup.ag. Simulation, account lookup and token lookup are on by default; the settings turn them off, and the RPC and the token list can be your own.

With Ethereum requests on, the RPCs for Ethereum and Base, by default the public ethereum-rpc.publicnode.com and base-rpc.publicnode.com, are asked, for each transaction, which code each contract it calls runs, when that code can be replaced, for the contract or for the function called, and for each Uniswap or Aerodrome liquidity position it names only by number, at most eight, its two tokens and, for a position of Uniswap v3 or Aerodrome, who holds it. They see those contracts' addresses, which of their functions is called, those positions' numbers and your IP address. When simulation is on, they are also asked what each transaction would do, and see your address and the whole transaction, and any spender it would give an allowance to; the setting turns that off, and then they see nothing else of the request. The settings can point them at your own.

FEEDBACK
The feedback strip under an explanation sends nothing until you rate it, and says what a rating sends before you give one. A rating sends, for each transaction explained: the rating, your comment, a hash of the transaction, the wallet method the site called, the language the explanation was in, and what the window showed you: the verdict, the summary, with any contact in it as "a contact", the findings by code and severity, and the program each instruction calls. It sends the site's host and SignLens's version only once you allow them: Firefox asks the first time you rate, and "Permissions and data" in its add-ons manager changes the answer. The transaction itself goes only if you tick "Send this transaction to SignLens so it can be looked into", which is offered unticked. A rating of an Ethereum message names it by the hash that is signed, and the message never goes with it: the box is not offered. An Ethereum transaction has no such hash, so it cannot be rated. Feedback is kept to improve the explanations; to have yours deleted, write to support@signlens.dev with the time you sent it.

WHAT THE DAPP LEARNS
The dapp is told whether the request was passed on, rejected by you, or refused by SignLens and why, never the verdict or the explanation. In watch-only mode it learns the watched address only once you allow it.

WHAT SIGNLENS DOES NOT DO
No accounts, no advertising, no selling or sharing of data, no tracking across sites. The extension's source is public: https://github.com/signlens/signlens-extension

QUESTIONS
Write to support@signlens.dev.
```

### Screenshots

Upload in this order, each with its caption.

1. `firefox-screenshot-1.png`: The SignLens window before your wallet signs: a deposit into Kamino Lend (OK), and a USDC transfer whose signature never expires (Warning).
2. `firefox-screenshot-2.png`: The same two, in the dark theme.
3. `firefox-screenshot-3.png`: The popup lists recent requests, what SignLens made of each and what you decided.
4. `firefox-screenshot-1.zh-Hans.png`: The SignLens window in Simplified Chinese.

AMO has one set of screenshots for every language, so the fourth, the
first in Chinese, is in every language's listing: it shows a Chinese
reader the window in theirs.

The first three are rendered from `screenshot-1.html` to `screenshot-3.html`, the
README's images side by side at 1280×800, the size the store shows:

```sh
for n in 1 2 3; do npx playwright screenshot --viewport-size=1280,800 file://$PWD/docs/store/screenshot-$n.html docs/store/firefox-screenshot-$n.png; done
```

`icon-64.png` is `docs/design/icon.svg` at 64 pixels, rendered from
`icon-64.html` the same way at `--viewport-size=64,64`, without a
background.

## Notes to the reviewer

```text
SignLens is a Solana wallet without keys, and with its Ethereum setting on (as it is unless turned off) an Ethereum wallet without keys too. Dapps find wallets through the Wallet Standard, an event a page's scripts exchange, and Ethereum dapps through EIP-6963, another; SignLens registers as one there, explains each transaction a dapp asks it to sign in its own window, and, once the user decides, passes the same bytes to the user's real wallet extension (Phantom, Backpack, Solflare), which signs as usual. It never holds keys or signs.

PERMISSIONS
- Content scripts on https pages (and localhost, for development): page/injected.js runs in the page's main world, because the Wallet Standard lives there, and only registers the "SignLens" wallet and relays its calls; page/content.js relays them to the background over a MessageChannel the page cannot reach. Neither reads nor changes the page's content; the content script reads only the page's origin, which goes with each request so that the window can name the site.
- Host permissions for https sites and localhost: the background sends requests to the SignLens API, the Solana RPC, the Ethereum and Base RPCs and the token list named in the settings, which the user may point at any https endpoint or at one on their own machine. Firefox lets the user withhold these; the popup then says so and offers "Allow https access".
- storage: the settings and the recent requests.

DATA
Declared in the manifest's data_collection_permissions, and set out in the privacy policy. Required: the transactions, addresses and accounts, the address book's addresses among them, and with the Ethereum setting on each Ethereum request to sign, the user's Ethereum addresses and the address book's (financialAndPaymentInfo), which the explanation needs. The address book's names never leave the browser: the API is sent a random stand-in for each, new for each request, which says nothing of the name and which the extension replaces with the name in what it shows (src/worker/contacts.ts). Optional: the site a rating was given on, and the site an Ethereum sign-in is asked on, to be checked against the site the message names (browsingActivity) and the extension's version (technicalAndInteraction), which Firefox asks about, in one question, from the click that gives the first rating, and for the site alone from the click that turns Ethereum requests on (src/shared/consent.ts); each goes only once allowed, and a sign-in without the site says that its site could not be checked. Everything goes over https.

NO REMOTE CODE
Every script is in the package (the extension pages' CSP is script-src 'self'). The API answers JSON, which src/worker/explanation.ts checks field by field and the window shows as text.

SOURCE
The JavaScript is the TypeScript compiler's output, one file per source file, neither bundled nor minified. To rebuild: Node 26.1 or later (not 24: npm ci refuses an older Node), then "npm ci && npm run package"; dist/signlens-extension-firefox-X.Y.Z.zip comes out the same bytes as the package uploaded. DEVELOPMENT.md, "Building for review", has the details.

TRYING IT
No account or wallet is needed: SignLens can run watch-only, explaining what a dapp asks a real mainnet wallet to sign and then refusing it, so nothing is ever signed.
1. Click the SignLens button in the toolbar (or in the extensions menu) and open Settings. If the popup says Firefox has not let it reach the API, press "Allow https access".
2. Open Advanced at the foot of the settings, and under "After explaining a request", choose "Refuse it (watch-only, no keys involved)".
3. In "Address to connect as", paste: 2P5tkJVpceLPdnejvc5DBGd4RxkmtouYfNkb9KKPsPxW
   It is a public mainnet wallet with deposits on Kamino Lend and a Jupiter Lend USDC position. Settings save as you change them.
4. Kamino: open https://app.kamino.finance, choose Connect wallet and pick "SignLens" from the list. SignLens asks whether the site may see the watched address: choose Allow. Kamino shows the wallet's deposits; choose Withdraw on one, enter a small amount and confirm.
5. The SignLens window opens and explains the transaction in plain words: the verdict (OK, Warning or Blocked), what it does, and what SignLens found. In watch-only mode its only button is Close, and the site is told the request was refused.
6. Jupiter: open https://jup.ag and connect "SignLens" the same way. Start a swap (0.01 SOL to USDC, say), or open Lend and withdraw some of the USDC position. The window explains each request the same way.
7. The popup's Requests tab lists each request, what SignLens made of it, and what was decided.
The explanations come from the SignLens API (api.signlens.dev); if it is busy, the window offers "Try again". With a Solana wallet extension installed (Phantom, Backpack, Solflare), choose "Pass it to your wallet" in step 2 instead: Continue then hands the request unchanged to that wallet, which asks as usual.

Desktop only: the validator's warnings about Firefox for Android 140 concern a platform this add-on is not submitted for.

The validator's warning that action.onUserSettingsChanged is not in Firefox 140: src/ui/welcome.ts adds its listener only where the event exists (chrome.action.onUserSettingsChanged?.addListener); elsewhere the setup page checks again whether SignLens is pinned when it gets the focus or is shown again.

Questions: support@signlens.dev
```

The address is the wallet of the Kamino deposit in `test/fixtures/`. On
2026-11-02 it held 0.098 SOL, deposits in five Kamino Lend markets and
about 16,729 jlUSDC (Jupiter Lend USDC). A stranger may close their
positions at any time: before a submission, check it still has them, or
give an address that does. The swap in step 6 of TRYING IT needs only
some SOL.

## The Simplified Chinese listing (zh-CN)

The store's listing in Simplified Chinese, for a reader whose Firefox asks
for it: the name and summary are the extension's reviewed manifest words
(`locales/zh-Hans/manifest.ftl`); the description and the captions were
reviewed by a native speaker on 2026-10-31, as the interface's Chinese was,
and the description's sentences on Ethereum on 2026-12-26.
The privacy policy stays the English one above, the authoritative text.

| Field | Value |
|---|---|
| Name | SignLens（测试版） |
| Summary | the manifest's description, below |

### Summary

在签名之前，看清一笔 Solana 或以太坊交易会做什么。解释每个请求，然后将其原样转交给您的钱包。

### Description

```markdown
**SignLens 会在您的钱包签名之前，用平实的语言解释 DApp 请您签名的每一笔 Solana 或以太坊交易；无法解释时，它也会如实说明。**

钱包的预览只显示有什么离开您的钱包。SignLens 则说明它去向何处、用途是什么：存入借贷市场、建立流动性仓位、质押、杠杆订单，还是在盗取您的资产。

**工作方式**

- 在 DApp 中，选择 **SignLens** 作为您的钱包进行连接。SignLens 再连接到您已在使用的钱包：Phantom、Backpack、Solflare 或其他 Solana 钱包，以及 MetaMask、Rabby 或其他以太坊钱包。
- 每个请求都会先打开 SignLens 的窗口：结论（正常、警告或已拦截）、此交易会做什么，以及 SignLens 的检查结果。
- 选择继续后，SignLens 所解释的这个请求会原样转交给您的钱包，钱包会照常请求您的批准。SignLens 不持有私钥，也不签署任何内容。

**它会警示什么**

- 将某个账户乃至整个钱包的控制权移交给他人（签名时并不会立即转移资产）
- 代币支出授权，无限额度的授权会明确写出
- 以太坊的许可签名（Permit）：仅凭您的一次签名，他人就能转走您的代币
- 永不过期的签名（持久随机数）
- 外观与您的地址或联系人地址相似的仿冒地址
- 尚无经审核描述文件的 Solana 程序，以及无法解释的以太坊请求：直接拦截，而不是猜测
- 多签批准，并从您的 RPC 读取提案的各个步骤
- 将兑换所得付给他人的交易

**它会发送什么**

在此测试版中，解释由 SignLens 的服务器 api.signlens.dev 计算。每一笔请您签名的交易都会发送到那里，同时发送它加载的地址、模拟的结果、您的 RPC 返回的它所指明的账户、您的地址以及您地址簿中的地址，以便解释能用“您”来称呼您，并分辨您的联系人与相似地址；地址簿中的名称会留在您的浏览器中。服务器保存结论和检查结果代码，而不保存交易本身。您的 RPC（默认为 solana-rpc.publicnode.com）会被询问交易所引用的内容，并对交易进行模拟。以太坊设置开启时（默认开启，可以关闭），每个以太坊请求也会发送到那里：请您签名的文本、结构化数据或交易，链，您的以太坊地址以及您地址簿中的以太坊地址；登录时，在您允许后还会发送您所在的网站。服务器保存其结论和检查结果代码，从不保存文本或您的地址。在您给出评价之前，评价功能不会发送任何内容；只有在您允许后，才会发送网站和 SignLens 的版本。下方的隐私政策以及 https://signlens.dev/privacy 对此有完整说明。

支持电脑上的 Solana 和以太坊主网，以及作为早期功能提供的 Base。基于 Apache 2.0 许可证开源，并可重现构建：https://github.com/signlens/signlens-extension

SignLens 与其所解释程序背后的钱包和项目没有关联。
```

### Captions

AMO has one set of screenshots for every language and translates only
their captions, so the Chinese listing shows the four screenshots above,
in their order, with these captions:

1. 在您的钱包签名之前的 SignLens 窗口：存入 Kamino Lend（正常），以及一笔签名永不过期的 USDC 转账（警告）。
2. 同样的两笔交易，深色主题。
3. 弹出窗口列出最近的请求、SignLens 对每个请求的结论，以及您的决定。
4. 在您的钱包签名之前的 SignLens 窗口：存入 Kamino Lend（正常），以及一笔签名永不过期的 USDC 转账（警告）。

Of the Chinese screenshots, only `firefox-screenshot-1.zh-Hans.png` is
uploaded, as the fourth; `firefox-screenshot-2.zh-Hans.png` and
`firefox-screenshot-3.zh-Hans.png` are not. They are rendered from `screenshot-1.zh-Hans.html` to
`screenshot-3.zh-Hans.html`, the Chinese images `npm run screenshots`
writes (it needs a Chinese font where it runs):

```sh
for n in 1 2 3; do npx playwright screenshot --viewport-size=1280,800 file://$PWD/docs/store/screenshot-$n.zh-Hans.html docs/store/firefox-screenshot-$n.zh-Hans.png; done
```
