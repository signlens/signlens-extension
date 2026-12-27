# Using SignLens

This guide covers how SignLens behaves after installation: setting up and
connecting your wallet, understanding the explanation window, and seeing
everything that leaves your browser. For a high-level overview and installation
instructions, see the [README](../README.md).

## Using it

### Setup and addresses

A fresh installation opens a setup page in a new tab where you can enter your
wallet addresses (so SignLens doesn't have to ask a connected site first),
turn the Ethereum support off, learn how to pin the extension, and
review what leaves your browser. Updating
the extension does not reopen the setup page.

Your addresses are managed as a list both on the setup page and in the popup
settings—one full address per row with a **Remove** button and an input field
that validates Solana and Ethereum addresses. If you are in pass-through mode and haven't
added an address yet, the popup prompts you to add one inline, and the popup
settings link back to the setup page.

### Language

SignLens is available in English and Simplified Chinese for both the UI and
transaction explanations. By default, it uses the first matching language from
your browser settings, or you can override it using the **Language** selector
at the top of the setup page and popup settings. (Browsers configured for
Traditional Chinese default to English unless Simplified Chinese is explicitly
selected.)

### Connecting in a dapp (pass-through mode)

In a dapp, select **SignLens** from the wallet list. SignLens connects through
your real wallet and forwards every signing request to it after explaining the
transaction:

- If the page detects only one other wallet, SignLens selects it automatically.
- If multiple wallets are installed, SignLens opens a selection window on your
  first connection (listing each wallet with its icon) and remembers your
  choice. If a dapp reconnects silently on page load before you have chosen a
  wallet, SignLens selects the first available wallet without prompting.
- Another SignLens instance (such as a store build running alongside a
  development build) is never selected as the backing wallet.
- If no backing wallet is found, the connection is refused and logged in the
  popup along with the list of detected wallets.
- A dapp must connect before requesting a signature, and may only have one
  active request at a time—any concurrent request while a window is already
  open is refused.

The popup's settings start with what most people set:
- **Your wallets:** the Solana wallet and the Ethereum wallet requests are
  passed to (from those detected in the active tab), and whether Ethereum
  requests are explained
- **Your addresses** and your **Address book**. A contact is a name and an
  address; adding an address again gives it the new name, and a list of
  `Name = address` lines can be pasted into either field. When a line of
  the list is no contact, none is added, and SignLens names that line
- Uncheck **"Show the explanation and ask first"** (in pass-through mode, the
  window will then open only for requests that are blocked, fail with an
  error, or have a finding marked **High**)

**Advanced**, closed until you open it, holds the rest:
- **Watch-only mode** (connect as any address, explain transactions, and
  refuse signing). While it is on, a note at the top of the settings says so
- What is looked up over the RPC: the simulation, the accounts an
  explanation needs, and the names of unlisted tokens
- The servers: the API, the RPC for Solana, the token list, and with Ethereum
  on, an RPC each for Ethereum and Base (`https://`, or `http://` for
  `localhost` / loopback only). **Use default** puts back the address SignLens
  came with

**What is sent, and where**, at the end, lists what each of these servers is
sent. Changes are saved as you make them. **Details**, beside the line that
says whether the API answers, shows its engine and what it describes.

### Ethereum

SignLens appears in an Ethereum dapp's wallet list too (it announces itself
as EIP-6963 has wallets do), unless you turn off **"Explain Ethereum
requests"** on the setup page or under Your wallets in the settings. Pick it
there, and what the dapp asks to be signed
is explained before it reaches your wallet, as on Solana. It works on
Base too, where support is early:

- **Explained:** a text to sign; a sign-in message, whose site is checked
  against the page that asks; typed data that is a token permit, a Permit2
  allowance or transfer, a UniswapX order, a Safe transaction, a Seaport
  order, or an authorization on Morpho (which address may then manage
  your Morpho positions: Morpho's own bundling contract, which its app
  asks for, is explained, and any other address is blocked); and some
  transactions: a send of ETH, a token's or an NFT's
  transfer or approval ("Let 0x38B0…e6AD spend UNLIMITED USDT from your
  account", with a warning that it has no limit), a swap through
  Uniswap's own router on Ethereum and Base ("Swap 48.494261 USDT for
  ≥ 4,560,778 … through Uniswap"), with a warning when the swap sets no
  least amount to receive or pays what comes out to another address,
  taking a Seaport order on Ethereum and Base, which buys or sells an NFT
  ("Buy item #15688 of the collection 0x6339…E114 for 0.052849 ETH on
  Seaport"), with a warning when what it gives goes to another address,
  and cancelling Seaport orders, supplying, withdrawing, borrowing and
  repaying on Morpho through the contract its app uses, on Ethereum and
  Base ("Withdraw 1,000 USDC from Morpho"), with the app's fee and a
  warning when funds go into a market, since anyone can create one: its
  ID is shown to compare with the one the app shows, and
  the calls of the contracts SignLens has a reviewed description of. Among
  them, on Ethereum and Base: Aave v3's pool and the gateway its app uses
  for ETH itself ("Supply 1 USDT to Aave for Your account"), Uniswap's
  older routers and its v3 and v4 liquidity positions, wrapping ETH into
  WETH and back ("Wrap 0.0127 ETH into WETH"), swaps through 1inch,
  KyberSwap, OKX, 0x, Paraswap, Transit and Metric, CoW Swap's orders that
  sell ETH, deposits with Relay and Across, Circle's USDC transfers, and
  mints through OpenSea's SeaDrop; on Ethereum only: swaps and bridges
  through LI.FI and Rango, swaps through Sushi, Curve, OpenOcean and
  SWFT, deposits with THORChain and MAYAChain, and staking with Lido; on
  Base only: Aerodrome's swaps and liquidity positions. The README has
  [the longer list](../README.md#ethereum-and-base-early).
- **Shown in the app's own words, with a warning:** a call SignLens has
  not reviewed yet, when the app has published its own description of
  it: other functions of the contracts above, such as LI.FI's bridges
  through services not reviewed yet. The window says "… as its app describes it",
  warns that SignLens has not checked what the call does, and shows
  **"The app's own description"** open: the app's names over the values
  of the request, every one, marked as the app's claim. Nothing is said
  of what moves. It also says when such a call names an account that is
  not yours, has an amount with no limit, or sends ETH along, and when
  the contract's code can be replaced by whoever controls it. It is
  not blocked: Continue passes it on. A call SignLens has reviewed has
  the same section too, folded, to compare with what was checked.
- **Shown and blocked:** any other typed data, a bare hash (`eth_sign`), and
  **every other transaction** (a call to a contract, or of a function, that
  SignLens has not reviewed and has no app's description of): the window says the call is not explained, and passes it on
  only if you choose "Continue anyway". Several calls in one request
  (`wallet_sendCalls`) are explained one by one, and blocked when any of
  them is not.
- **Untouched:** what is known to sign nothing (reading the chain, your
  accounts, switching chains) goes straight to your wallet.
- **Refused:** a wallet method SignLens does not know, such as
  `wallet_grantPermissions`, which hands a site a lasting permission. It may
  sign something SignLens cannot explain, so it does not reach your wallet:
  the site gets the error a wallet gives for a method it does not support
  (4200), and the popup lists it under **Requests**, once per site. To use
  such a feature, connect the site to your wallet directly.

Requests go to the wallet chosen under **"Ethereum wallet"**, which
lists the Ethereum wallets of the page in the current tab. A wallet chosen
there that the page does not have gets nothing, and neither does any other:
the window always says "Continue to" the wallet that will sign. With none
chosen, SignLens takes the wallet chosen for Solana above if the page has it
as an Ethereum wallet too (Backpack and Phantom are both), else the only
Ethereum wallet the page has; with several and nothing to go by, the first
connect asks you which in a window of its own and keeps the answer. It never
takes "the first one found": wallets announce themselves in an order that
changes from one load of a page to the next.

**Your addresses.** As on Solana, SignLens calls an Ethereum address
"yours" only when it is in **"Your addresses"** in the settings, which
takes Ethereum addresses beside Solana ones. An Ethereum address is
shown there as your wallet shows it, some of its letters capitals. They
are a checksum, which SignLens does not check in what you paste. When a request is to be signed with an address that
is not there, SignLens asks first, in a window of its own, whether it is
yours, before anything is explained or sent; a yes adds it. With "Show the
explanation and ask first" off it does not ask, and refuses the request:
add the address in the settings. Once it knows your addresses, the
explanation says "Your account", a payment to another of your addresses
reads as yours, and a swap or a permit that pays or names someone else
says so plainly. In watch-only mode nothing is asked, since nothing is
signed: an address that is not in your list is simply not called yours.

**Contracts that can be upgraded.** Many apps' contracts are proxies: the
address stays, and the code behind it can be replaced. SignLens's
description of such a contract is for the code that was reviewed, so
before it explains a call to one it reads from the chain, from the RPC
in the settings and never through the page, which code the contract
points to now: from the place proxies keep it in or, when nothing is
there, by asking the contract, as Lido's has to be. A few, LI.FI's and Rango's among them, are diamonds: each
of their functions has code of its own that can be replaced, and it is
that of the function called that is read. If the code is not the one
reviewed, the call is blocked and says the contract was upgraded since; if the RPC would not
answer, it is blocked as not looked up.

**Saving a request.** Under an Ethereum request's explanation, in the
window and in the popup's history, "Save the request" writes it to a file
on your computer as it was sent to the API: the method, the parameters,
the chain, your addresses and which code the contracts ran, with the site and
the time. `signlens explain-evm` reads the file, so a request that was
explained wrongly, or not at all, can be looked at again or reported.
Nothing is sent anywhere by saving; the request is kept in the history on
your computer, like the rest of the explanation, until the history is
cleared.

What it does not do yet: a token is named only when it is one of the few dozen on SignLens's list
for Ethereum and Base, and any other is shown by its contract, its amounts
in raw units; and a dapp that only looks for `window.ethereum`, without a wallet list,
does not see SignLens. SignLens changes no other wallet's provider: pick your
real wallet in the dapp's list and SignLens is not involved.

### Watch-only mode

In watch-only mode, there is no backing wallet behind SignLens to prompt you
before revealing your address to a website, so SignLens asks you directly:

- The first time a site connects, SignLens opens a prompt showing which site
  wants to view which watched address, with **Deny** focused first.
- Clicking **Allow** remembers the permission for that site and address;
  clicking **Deny** does not, so the site will ask again if you reconnect.
  Both decisions are recorded in the popup's request log.
- Silent reconnections on page load succeed only for previously allowed sites.
- The popup settings list all allowed sites (marking any that were authorized
  for a previously watched address), and clicking **Revoke** immediately
  disconnects any open tabs for that site.
- Outside of an approved connection, no page can read your watched address.

### How SignLens identifies "you"

Explanations only label an address as *"you"* if you configured it:
- In **pass-through mode**, the addresses listed under **Your addresses** in
  settings.
- In **watch-only mode**, the currently watched address.

Each API request includes at most 8 of your own addresses (prioritizing those
referenced by the page) and up to 64 contacts from your address book.

Because a malicious dapp could claim that its own address is the signer—which
would make a transfer to the attacker look like a transfer between your own
accounts—SignLens verifies the signer address specified by the page before
requesting an explanation:
- In **pass-through mode**, if the page names a signer address that is not in
  **Your addresses**, SignLens opens a prompt displaying the unknown address
  next to yours, with **Reject** focused first. Clicking **Reject** refuses the
  request; clicking **"It's mine, add it"** saves the address to your settings
  and proceeds to explain the transaction.
- You can only approve one unknown signer address at a time. If a request
  includes multiple unknown signer addresses, SignLens refuses it automatically
  (preventing a page from bundling its own address alongside yours).
- If **"Show the explanation and ask first"** is unchecked, SignLens does not
  prompt for unknown signer addresses—it refuses the request immediately until
  you add the address in settings.
- In **watch-only mode**, any request naming an address other than the watched
  address is refused.
- Off-chain messages (`signMessage`) skip this check because message contents
  are not decoded as account transfers.

### Byte integrity and dapp responses

When you click continue, SignLens forwards its own snapshot of the transaction
bytes captured when the dapp first made the request—if the page mutates its
transaction object afterward, those changes have no effect.

The dapp receives only the standard wallet outcome (whether the request was
forwarded, rejected by you, or refused because SignLens was busy, couldn't open
a window, or timed out)—never the verdict or explanation, which depend on your
private address book.

## What you see

Every signing request opens the SignLens window before reaching your wallet,
once SignLens has gathered the necessary on-chain context and queried the API.
If **"Show the explanation and ask first"** is unchecked in pass-through mode,
the window opens only when SignLens blocks the request, encounters an error,
or finds something it marks **High**, such as tokens going to an account that
is not yours; **OK** requests, and those with lesser warnings, are forwarded
automatically and logged in the popup as *"passed on, not asked"*.

Inside the window:
- The **verdict** and **one-line summary** stay pinned at the top, and the
  action buttons stay pinned at the bottom.
- In between, SignLens displays any **findings**, a step-by-step list of **what
  the transaction does to you** (e.g., *"You send 0.5 SOL to …"*, *"You pay a
  fee of …"*, *"NO TIME LIMIT"*), each decoded instruction with its
  parameters, and collapsible raw details.
- For batch requests containing multiple transactions, each transaction appears
  under its own heading, and the top banner reflects the most severe verdict
  across the batch.
- The window title includes the verdict and the requesting site's domain so you
  can easily identify it in your OS taskbar.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/popup-dark.png">
    <img src="images/popup-light.png" width="360" alt="The SignLens popup: the API ready, and three requests, a warning passed on, an OK swap passed on, and a blocked swap rejected">
  </picture>
</p>

### The four verdicts

- **OK**: Every instruction was decoded and nothing beyond informational notes
  was found.
- **Warning**: Findings you should read carefully before approving, shown at
  the top of the window.
- **Blocked**: The engine found a critical risk or a part of the transaction it
  cannot explain (such as an unknown program) and refuses to call it safe.
  SignLens blocks the request unless you click **"Continue anyway"** and then
  explicitly confirm on a second prompt explaining the risk.
- **Error**: SignLens could not produce an explanation—for example, the API was
  unreachable, returned an invalid response, or returned a verdict unknown to
  this extension version.
  - Network failures or HTTP `502`, `503`, or `530` responses (typical during a
    server deploy, restart, or spike) are automatically retried once after
    500 ms (or the server's `Retry-After` header, up to 2 seconds).
  - The API rate-limits requests to 10 transactions per minute per IP (each
    transaction in a batch counts individually). Exceeding this limit shows an
    error for a few seconds; in a batch request, remaining transactions after
    the first rate-limited one are skipped and noted accordingly.
  - Because nothing is known about a transaction when an error occurs, SignLens
    treats it as **Blocked** (fail-closed), never as a pass. You can click
    **"Try again"** while the request is open to retry using your current
    settings.
  - A single batch request may contain at most 32 transactions.

If the API returns an effect or value type introduced after your extension
version was released, SignLens displays it explicitly as an unrecognized item
rather than hiding it. Closing the window or closing the requesting dapp tab
refuses the request. Below each explanation, a feedback bar lets you rate
whether the explanation was clear.

### RPC simulations and on-chain lookups

- **Simulations** run on your configured RPC and are presented as unverified
  RPC claims cross-checked against the decoded instructions: if the simulation
  reports more funds leaving your accounts than the decoded instructions state,
  SignLens raises a finding; if they agree, it shows a quiet confirmation line.
  On Ethereum and Base the RPC set for the chain runs the transaction
  without sending it (`eth_simulateV1`), and what would leave and reach
  your account, and who would be allowed to take from it later, is shown
  the same way. A call that cannot be explained stays blocked, whatever the
  simulation says: a contract can act differently once you sign.
- **Unlisted tokens** outside SignLens's built-in verified list are resolved
  via your RPC and token list and explicitly marked as unverified claims.
- **Account-dependent instructions**: Some instructions only reference an
  on-chain account whose contents determine what actually happens—for example,
  approving a Squads multisig proposal signs a reference to an on-chain
  proposal account that holds the inner transaction, and a Jupiter DAO vote
  signs an option index defined in the proposal account. When the API reports
  which accounts it needs to read, SignLens fetches those accounts from your
  RPC, re-queries the API with their data, and displays the result as an
  unverified RPC claim (which can never downgrade a warning or block finding).

## Privacy

### What is sent to the SignLens API

When explaining a transaction, the extension sends the SignLens API:
- The raw transaction bytes
- The addresses resolved from any Address Lookup Tables (ALTs)
- The RPC simulation outcome (if simulation is enabled)
- Your configured wallet addresses (or the watched address in watch-only mode)
  so the explanation can label them as *"you"*
- The addresses in your address book, so SignLens can distinguish saved
  contacts from lookalike (address-poisoning) addresses
- Your languages: the one chosen in the settings, if any, then the ones your
  browser asks for, at most eight in all, so that the explanation is worded in
  the first of them SignLens has

**Your contact names never leave your browser.** Each contact is sent with a
fresh random placeholder per request that reveals nothing about the label, and
the extension substitutes your real contact name locally when rendering the
window.

If an explanation requires on-chain account data (and account lookup is
enabled), the extension fetches those accounts from your RPC and re-queries the
API up to twice. Similarly, if the transaction involves unlisted tokens (and
token lookup is enabled), the extension re-queries the API with their resolved
symbols. These requests happen automatically when a dapp requests a signature,
even when **"Show the explanation and ask first"** is turned off.

With **"Explain Ethereum requests"** on, an Ethereum request you are
asked to sign through SignLens is sent to the API as the dapp made it: its
method and parameters (the text, the typed data or the transaction) and the
chain your wallet says it is on. The site's origin is sent only with a sign-in
message, which is checked against it, and in Firefox only once you allow
SignLens to send the sites you use: Firefox asks from the button the setup
page and the settings show under "Explain Ethereum requests" until you allow it (and when you
first rate an explanation), and "Permissions and
data" in its add-ons manager changes the answer. Without it, the window
warns that SignLens could not check the site, and asks you to make sure
the address bar shows the one the message names. Your Ethereum addresses from "Your
addresses" go with it, at most eight, so that the explanation can say "you";
the one that signs is in the request already, as the dapp wrote it. The
Ethereum addresses in your address book go with it too, each with a random
placeholder for its name as for Solana, so that a lookalike of a contact is
flagged. So do your languages, as above. Your Solana addresses and contacts do not go with an Ethereum
request, nor your Ethereum ones with a Solana transaction.
SignLens also reads from the wallet itself, which asks you nothing: its
chain and its account. The chain is therefore the page's word. The
window says which chain a transaction was explained for, under its
verdict: check that your wallet shows the same network before you approve
there. A transaction that names another chain than the wallet's is
blocked. After Continue the wallet is asked for its chain again: a
transaction is refused when that is not the chain it was explained for, or
the wallet does not say, and nothing is signed. A message or typed data is
the same signature on any chain, and a `wallet_sendCalls` that names its
chain runs there, so those go on. The window then says it was explained
for the chain it names, and warns when the wallet is on another.

What an explanation rests on beyond that is read from an RPC, by
SignLens itself and never through the page, which could answer in the
wallet's place: for each contract a transaction calls, the one storage
slot that says which code a proxy points to or, when it is empty, the
contract's own answer to that question (`implementation()`), and the one that says which
code a diamond runs the function called in; and, when a request names a
Uniswap (v3 or v4) or Aerodrome liquidity position only by its number, the
position's two tokens and, for v3 and Aerodrome, who holds it. All of it
goes with the request, and the explanation shows
the tokens as what your RPC reports. See "What is
sent to your RPC" below.

### IP addresses and Cloudflare

All requests to the SignLens API pass through Cloudflare, which sees your IP
address just like any other Cloudflare-hosted website. The SignLens API uses
your IP address only in memory as a keyed cryptographic hash for rate limiting
and never writes it to disk or logs.

### What is sent to your RPC and token list

Your configured RPC (by default `solana-rpc.publicnode.com`) is queried for:
- Address Lookup Tables used by a transaction
- The full transaction when **Simulation** is enabled
- Specific on-chain accounts named by an explanation (such as a multisig
  proposal or DAO governance proposal) when **Account lookup** is enabled
- Mint accounts of unlisted tokens when **Token lookup** is enabled (these mint
  addresses are also queried against your configured token list, by default
  Jupiter's `lite-api.jup.ag`)

For an Ethereum request to send a transaction, the RPC set for its chain
(for a `wallet_sendCalls` the one it names, whichever the wallet is on)
(by default `ethereum-rpc.publicnode.com` and `base-rpc.publicnode.com`)
is asked which code each contract the transaction calls points to, if it
is a proxy, and which code runs the function called, if it is a diamond:
the RPC sees those contracts' addresses, and could tell from the second
question which of their functions is called. It is also asked one more
thing: the tokens of each liquidity position a call to one of Uniswap's
position managers (v3 or v4), or to Aerodrome's on Base, names by number,
eight at most, and for a position of v3 or Aerodrome who holds it, since
anyone can add liquidity to such a position and a page could have you pay
into one that is not yours. The RPC sees the
position's number and your IP address. With no answer, the call is
explained without the tokens' names, or refused.

When **Simulation** is enabled, the same RPC is also asked what the
transaction would do, and for that sees your address and the whole
transaction. When it would give a spender an allowance, the RPC is asked
how much that spender was allowed before. With simulation off, nothing of
the request is sent to it but what the paragraph above says.

Simulation, account lookup, and token lookup are enabled by default and can
each be turned off in settings. Even if a dapp labels a request as targeting a
non-mainnet cluster, SignLens queries the same configured RPC (since the
cluster label is self-reported by the dapp) and displays the cluster name the
dapp claimed.

### What the SignLens API logs

For each explanation, the API logs only:
- The verdict
- The finding codes
- The invoked program names
- The transaction byte size and processing latency
- A hash of the transaction message

The API retains **nothing else** from an explanation request. Full transaction
bytes are stored **only** if you explicitly check *"Send this transaction to
SignLens so it can be looked into"* in the feedback bar.

For an Ethereum request, the API logs the verdict, the finding codes, the
request's method (such as `personal_sign`) and its chain, the size and
latency, and for a message the Keccak-256 hash that is signed. It never
writes the text, the typed data, your addresses or the site. Whoever has the
message, the site that asked among them, can compute the same hash and so
match a log line to it.

### Feedback ratings

The feedback bar sends nothing unless you submit a rating, and explains what
data will be sent before you click. When you submit a rating, the extension
sends (for each transaction in the request):
- Your rating and optional comment (up to 2,000 characters)
- The explanation digest (a hash of the transaction message)
- The requesting site's hostname and the extension version *(in Firefox, only
  after you grant permission when prompted on your first rating; you can change
  this anytime under "Permissions and data" in Firefox's add-on manager)*
- The wallet method called by the dapp
- What the window displayed to you: the verdict, the one-line summary (with any
  contact names redacted to `"a contact"`), the finding codes and severities,
  and the program IDs read from the transaction with the title each
  instruction had
- The language the explanation was in

The raw transaction bytes (and its resolved lookup table addresses) are
included **only** if you check **"Send this transaction to SignLens so it can
be looked into"** (unchecked by default), allowing our team to reproduce an
explanation that was marked **OK** but looked wrong to you. Ratings are sent
when you click **"Clear"** or when you finish deciding on the transaction
(including closing the window).

A rating of an Ethereum message names it by the hash that is signed; the
message, its typed data and the site's request never go with a rating, and
the box that would send them is not offered. An Ethereum transaction has no
such hash, so there is nothing to rate it by and no feedback bar.

### Local-only data

- **Solana's off-chain messages (`signMessage`)** never leave the extension:
  SignLens shows them as they are. An Ethereum message to sign is sent to the
  API to be explained, as above, when Ethereum requests are on.
- **"Save the request"** writes the request, as the engine reads it, to a file
  on your computer; nothing is sent.
- **Connected dapps** never learn the explanation or verdict, nor do they learn
  your watched address in watch-only mode unless you click **Allow**.
- **Custom endpoints:** Every endpoint URL is visible in settings. You can point
  the extension at your own RPC and token list; the API URL setting is provided
  for local development, as the backend engine source is not public.
