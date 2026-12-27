### The toolbar popup (static/popup.html, ui/popup.ts, ui/pages.ts): the
### requests a site made, the settings, and whether the API answers.

## The header: the API's status, the access SignLens needs, and your address

# The status line while the popup asks the API whether it answers.
popup-checking = Checking the SignLens API…
# The status line when the API's address in the settings is not one SignLens may call (plain http to another machine, say).
popup-engine-unsafe = SignLens API not used: its address in the settings is not one SignLens may call.
# $error: why the API did not answer, as the browser or the API says it.
popup-engine-down = SignLens API not reachable: { $error }
# The status line when the API answers.
popup-engine-ready = Connected to the SignLens API
# Beside popup-engine-ready: a button that shows popup-engine-more under it.
popup-engine-details = Details
# What the API carries. $engine: the engine's version (0.3.0); $programs: how many Solana programs it describes; $contracts: how many contracts on Ethereum and Base; $tokens: how many tokens it knows as verified; $languages: the sentence on the languages it explains in (popup-languages).
popup-engine-more = Engine { $engine }: { $programs } Solana programs, { $contracts } Ethereum and Base contracts, { $tokens } verified tokens. { $languages }
# Ends popup-engine-more: the languages the API explains in. $count: how many besides English; $languages: each of them (popup-language), separated by popup-languages-separator.
popup-languages = { $count ->
    [0] Explains in English.
   *[other] Explains in English, and in { $languages }, when your browser asks for it or you choose it in the settings.
}
# One language the API explains in. $language: its name (popup-language-named), or its code where the browser has no name for it; $review: reviewed or not; $on: the day it was reviewed (2026-11-02).
popup-language = { $review ->
    [reviewed] { $language }, reviewed on { $on }
   *[other] { $language }, not reviewed
}
# $name: a language's name in the browser's language (Simplified Chinese); $tag: its code (zh-Hans).
popup-language-named = { $name } ({ $tag })
# Between two languages in popup-languages.
popup-languages-separator = { "; " }
# Shown when the browser has not let SignLens reach the sites it needs; a button that asks for that access follows it.
popup-permissions = This browser has not let the extension reach the API, the RPC and the token list yet.
# Over the requests while pass-through mode has none of your addresses; a field to add one follows.
popup-setup-ask = Add the address your wallet shows, so SignLens need not ask which is yours.
# In place of popup-setup-ask once an address was added there.
popup-setup-added = Added. SignLens calls it “you” from now on; your addresses are in the settings.

## The two views, as tabs

# Names the row of tabs for screen readers.
popup-views =
    .aria-label = Views
popup-tab-requests = Requests
popup-tab-settings = Settings
# After the Requests tab's name: how many requests came since the popup was last open. $count: that number.
popup-unseen = { $count } new

## The requests

# Over the list of requests.
popup-newest-first = Newest first
# The button that empties the list of requests.
popup-clear = Clear
    .aria-label = Clear requests
popup-clear-failed = The requests could not be cleared; try again.
# “SignLens” is the wallet's name in the dapp's list of wallets.
popup-empty = None yet. Connect “SignLens” in a dapp and start a transaction.
# In place of a verdict, on a row where a site asked to see the watched address.
popup-verdict-connect = connect
# What became of a request, beside its verdict: SignLens refused it (the page closed, say).
popup-decision-refused = refused
# What became of a site's request to see the watched address.
popup-decision-allowed = allowed
popup-decision-denied = denied
# A request in watch-only mode, which passes nothing on to a wallet.
popup-decision-watch-only = watch-only
# Passed on to your wallet, after you chose to in SignLens's window.
popup-decision-passed-on = passed on
# Passed on to your wallet without SignLens's window asking you (its “ask first” setting off).
popup-decision-passed-on-unasked = passed on, not asked
# You rejected it in SignLens's window.
popup-decision-rejected = rejected
# Under a request SignLens refused. $reason: why, a lowercase clause (“the page closed or reloaded”).
popup-refused = Refused by SignLens: { $reason }

## The settings: the heading of each group, and what is said of a whole group

# Over the choices of the wallet on Solana and on Ethereum.
popup-group-wallets = Your wallets
popup-wallets-note = SignLens explains each request, then passes it on, unchanged, to the wallet chosen here.
# Over the one choice of whether SignLens's window opens for each request (popup-ask-first-name).
popup-group-window = Before a request goes on
# Under Advanced: over what SignLens looks up to explain a transaction better (popup-simulate-name and the two after it).
popup-group-checks = Looked up over the RPC
# Under Advanced: over the addresses of the API, the RPCs and the token list.
popup-group-servers = Servers
# Opens the settings most readers never change. popup-watch-note names it.
popup-advanced = Advanced
# Over the settings while watch-only mode (popup-mode-watch) is on.
popup-watch-note = <strong>Watch-only is on.</strong> Each request is explained and refused; none goes to a wallet. Change it under Advanced.

## The settings: what happens to a request

# At the foot of the settings, for a moment after a change: it is kept.
popup-saved = Saved
popup-not-saved = Not saved: { $error }
popup-mode-legend = After explaining a request
popup-mode-pass = <strong>Pass it to your wallet</strong> to sign, unchanged
popup-mode-watch = <strong>Refuse it</strong> (watch-only, no keys involved)
popup-upstream-label = Solana wallet
# The first choice of the wallet to pass requests to, Solana's and Ethereum's alike: none named. SignLens then asks at a connect when the page has several, and takes the only one it has without asking.
popup-upstream-ask = Ask me when a page has several
# A wallet chosen before that the page in the current tab does not have. $wallet: its name.
popup-upstream-elsewhere = { $wallet } (not on this page)
# Under the wallet choice. $site: the page's host (jup.ag); $wallets: the wallets it has, separated by popup-list-separator.
popup-upstream-found = Found on { $site }: { $wallets }.
# As popup-upstream-found, for a page whose host is not known.
popup-upstream-found-here = Found on this page: { $wallets }.
popup-upstream-none = No other wallet found. Open a dapp, then come back here.
popup-no-wallet-elsewhere = SignLens does not run on this page. Open a dapp (an https page), then open this popup again.
popup-no-wallet-reload = SignLens is not running in this tab yet. Reload the tab (needed once after installing or updating SignLens), then open this popup again.
popup-no-wallet-page = No other wallet found in this tab. Open a dapp, then come back here.
# Between the items of a list: wallet names, line numbers.
popup-list-separator = { ", " }

## The settings: your addresses, and the address watch-only mode connects as

popup-yours-title = Your addresses
# “you”: the explanations' word for the reader. The quoted words are the name of the choice popup-ask-first-name.
popup-yours-note = Only these addresses are called “you”. When a site names another as yours, SignLens asks first, or refuses with “Show the explanation and ask first” off. Copy them from your wallet.
popup-address-label = Address to connect as
popup-address-field =
    .placeholder = Any Solana address
popup-address-bad = Not a Solana address (base58 of 32 bytes).
popup-sites-title = Sites that may see it
popup-sites-empty = None yet: a site asks the first time it connects.
# The button that takes back a site's access to the watched address.
popup-revoke = Revoke
# Names the Revoke button for screen readers. $site: the site's host; $address: the watched address, shortened (7s3s…L7Qp).
popup-revoke-label = Revoke { $site } for { $address }
popup-revoke-failed = { $site } could not be revoked; try again.
# Beside a site allowed to see an address other than the one in the settings.
popup-other-address = another address

## The settings: the choices

# A choice, named by its bold words (…-name); the line under them says what it does (…-more). The other pages and the notes quote this one by its name.
popup-ask-first-name = Show the explanation and ask first
# What happens with popup-ask-first-name off. In watch-only mode popup-ask-first-more-watch stands in its place.
popup-ask-first-more = When off, a request goes straight to your wallet, even with a warning. Only one that is blocked, could not be explained, or has a finding marked High still asks.
popup-ask-first-more-watch = When off, a request is refused without this window. Its explanation is under Requests.
popup-simulate-name = Simulate over the RPC
popup-simulate-more = Compares the balance changes with the explanation. Sends the whole transaction to the RPC.
popup-evm-name = Explain Ethereum requests
popup-evm-more = SignLens is then in the wallet list of Ethereum and Base dapps too.
# The label of a choice: the Ethereum wallet SignLens passes requests to.
popup-evm-upstream-label = Ethereum wallet
# Under the choice of the Ethereum wallet. $wallets: the names of the Ethereum wallets the page in the current tab has, joined by popup-list-separator.
popup-evm-upstream-found = Ethereum wallets on this page: { $wallets }.
# The RPCs asked for what an Ethereum request names and does not say. Ethereum and Base are names of chains; RPC is the term.
popup-ethereum-rpc-label = RPC for Ethereum
popup-base-rpc-label = RPC for Base
popup-evm-upstream-none = No Ethereum wallet found on this page. Open a dapp, then come back here.
popup-accounts-name = Read the accounts an explanation needs
popup-accounts-more = Such as a multisig proposal's stored transaction or a DAO proposal's options. Sends their addresses to the RPC.
popup-tokens-name = Name unlisted tokens
popup-tokens-more = Asks the RPC and the token list for a name, shown as unverified. Sends them the token's address.

## The settings: the address book

popup-contacts-title = Address book
popup-contacts-note = Explanations show these addresses by name, and warn of one that only looks like them. The names stay in your browser.

## The settings: the API, the RPC and the token list

popup-api-label = SignLens API
# Solana is the name of a chain; RPC is the term.
popup-rpc-label = RPC for Solana
# The list that gives the names of tokens SignLens does not know as verified.
popup-token-list-label = Token list
# Under an address SignLens does not use. $problem: what is wrong with it, a lowercase clause (“not a URL”); $kept: the address SignLens uses instead.
popup-endpoint-kept = Not used: { $problem }. SignLens keeps using { $kept }.
# Under an address SignLens does not use, with none to use instead. $problem: what is wrong with it, a lowercase clause (“not a URL”); $endpoint: which field it is.
popup-endpoint-none = { $endpoint ->
    [apiUrl] Not used: { $problem }. SignLens asks no API until it is fixed.
    [rpcUrl] Not used: { $problem }. SignLens asks no RPC until it is fixed.
   *[tokenApiUrl] Not used: { $problem }. SignLens asks no token list until it is fixed.
}
# Beside the name of a server whose address is not the one SignLens came with: puts that one back.
popup-use-default = Use default

## What is sent, and where: a list, each server by its name in the settings, and what it is sent

popup-sent-title = What is sent, and where
# The quoted words are the box under an explanation that sends its transaction with a rating.
popup-sent-api = Each transaction you are asked to sign, with what the RPC answered about it, your addresses and those in your address book; the names stay in your browser. On Ethereum also each message, the chain, and for a sign-in the site. A Solana message is not sent. The server logs the verdict, the program names, the finding codes and a hash, not what was sent. A rating is sent when you give one, and the transaction is kept only when you tick “Send this transaction to SignLens so it can be looked into”.
popup-sent-rpc = The lookup tables and accounts a transaction names, and the addresses of unlisted tokens. To simulate it, the whole transaction.
popup-sent-tokens = The addresses of unlisted tokens.
# Names the two servers popup-ethereum-rpc-label and popup-base-rpc-label at once.
popup-sent-evm-title = RPCs for Ethereum and Base
# Uniswap and Aerodrome are names.
popup-sent-evm = The addresses of the contracts a transaction calls, and which of their functions, to learn which code runs now. The numbers of its liquidity positions on Uniswap and Aerodrome, to learn their tokens and who holds them. To simulate a transaction, your address and the whole transaction.
popup-sent-ip = Each of these also sees your IP address.

popup-setup-again = Open the setup page
