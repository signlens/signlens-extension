## The header: the API's status, the access SignLens needs, and your address

popup-checking = 正在检查 SignLens API…
popup-engine-unsafe = 未使用 SignLens API：设置中的 API 地址不是 SignLens 可以调用的地址。
popup-engine-down = 无法连接 SignLens API：{ $error }
popup-languages = { $count ->
    [0] 以英文解释。
   *[other] 以英文解释；当您的浏览器要求或您在设置中选择时，也以下列语言解释：{ $languages }。
}
popup-language = { $review ->
    [reviewed] { $language }，审核于 { $on }
   *[other] { $language }，未经审核
}
popup-language-named = { $name }（{ $tag }）
popup-languages-separator = { "；" }
popup-permissions = 此浏览器尚未允许本扩展程序访问 API、RPC 和代币列表。
popup-setup-ask = 请添加您的钱包显示的地址，这样 SignLens 就不必询问哪个地址是您的。
popup-setup-added = 已添加。从现在起，SignLens 会称它为“您”；您的地址都在设置中。

## The two views, as tabs

popup-views =
    .aria-label = 视图
popup-tab-requests = 请求
popup-tab-settings = 设置
popup-unseen = 新增 { $count } 条

## The requests

popup-newest-first = 最新的在前
popup-clear = 清除
    .aria-label = 清除请求记录
popup-clear-failed = 未能清除请求记录，请重试。
popup-empty = 暂无。请在 DApp 中连接“SignLens”，然后发起一笔交易。
popup-verdict-connect = 连接
popup-decision-refused = 已拒绝
popup-decision-allowed = 已允许
popup-decision-denied = 您已拒绝
popup-decision-watch-only = 仅观察
popup-decision-passed-on = 已转交
popup-decision-passed-on-unasked = 已转交，未询问
popup-decision-rejected = 您已拒绝
popup-refused = SignLens 已拒绝：{ $reason }

## The settings: the heading of each group. Solana and Ethereum are names of chains.


## The settings: what happens to a request

popup-not-saved = 未保存：{ $error }
popup-mode-legend = 解释请求之后
popup-mode-pass = <strong>转交给您的钱包</strong>签名，保持原样
popup-mode-watch = <strong>拒绝该请求</strong>（仅观察，不涉及私钥）
popup-upstream-label = Solana 钱包
popup-upstream-ask = 页面有多个钱包时询问我
popup-upstream-elsewhere = { $wallet }（不在此页面上）
popup-upstream-found = 在 { $site } 上找到：{ $wallets }。
popup-upstream-found-here = 在此页面上找到：{ $wallets }。
popup-upstream-none = 未找到其他钱包。请打开一个 DApp，然后回到这里。
popup-no-wallet-elsewhere = SignLens 不在此页面上运行。请打开一个 DApp（https 页面），然后重新打开此弹出窗口。
popup-no-wallet-reload = SignLens 尚未在此标签页中运行。请重新加载此标签页（安装或更新 SignLens 后需要重新加载一次），然后重新打开此弹出窗口。
popup-no-wallet-page = 此标签页中未找到其他钱包。请打开一个 DApp，然后回到这里。
popup-list-separator = { "、" }

## The settings: your addresses, and the address watch-only mode connects as

popup-yours-title = 您的地址
popup-yours-note = 只有这些地址会被称为“您”。当网站把另一个地址称为您的地址时，SignLens 会先询问您；如果关闭了“显示解释并先询问”，则会拒绝该请求。请从您的钱包中复制这些地址。
popup-address-label = 连接时使用的地址
popup-address-field =
    .placeholder = 任意 Solana 地址
popup-address-bad = 不是 Solana 地址（应为 32 字节的 base58 编码）。
popup-sites-title = 可查看该地址的网站
popup-sites-empty = 暂无：网站首次连接时会先询问。
popup-revoke = 撤销
popup-revoke-label = 撤销 { $site } 查看 { $address } 的权限
popup-revoke-failed = 未能撤销 { $site } 的权限，请重试。
popup-other-address = 另一个地址

## The settings: the choices, each named by its bold words (…-name) and described by the rest of its line (…-more)

popup-ask-first-name = 显示解释并先询问
popup-ask-first-more = 关闭后，请求会直接转交给您的钱包，即使带有警告也是如此。只有已拦截、未能解释或含有“高危”检查结果的请求仍会先询问您。
popup-simulate-name = 通过 RPC 模拟交易
popup-simulate-more = 将余额变动与解释对照。会将整笔交易发送给 RPC。
popup-accounts-name = 读取解释所需的账户
popup-accounts-more = 例如多签提案中存储的交易或治理提案的选项。会将这些账户的地址发送给 RPC。
popup-tokens-name = 显示未收录代币的名称
popup-tokens-more = 向 RPC 和代币列表查询名称，并显示为未验证。会将该代币的地址发送给它们。

## The settings: the address book

popup-contacts-title = 地址簿
popup-contacts-note = 解释会以名称显示这些地址，并在出现仅仅与它们相似的地址时发出警告。名称留在您的浏览器中。

popup-api-label = SignLens API
popup-rpc-label = Solana 的 RPC
popup-token-list-label = 代币列表
popup-endpoint-kept = 未使用：{ $problem }。SignLens 仍在使用 { $kept }。
popup-endpoint-none = { $endpoint ->
    [apiUrl] 未使用：{ $problem }。修正之前，SignLens 不会向任何 API 发出请求。
    [rpcUrl] 未使用：{ $problem }。修正之前，SignLens 不会向任何 RPC 发出请求。
   *[tokenApiUrl] 未使用：{ $problem }。修正之前，SignLens 不会向任何代币列表发出请求。
}
popup-setup-again = 打开初始设置页面

## Ethereum

popup-evm-name = 解释以太坊请求
popup-evm-more = 开启后，SignLens 也会出现在以太坊和 Base DApp 的钱包列表中。
popup-evm-upstream-label = 以太坊钱包
popup-evm-upstream-found = 此页面上的以太坊钱包：{ $wallets }。
popup-ethereum-rpc-label = 以太坊的 RPC
popup-base-rpc-label = Base 的 RPC
popup-evm-upstream-none = 此页面上未找到以太坊钱包。请打开一个 DApp，然后回到这里。

popup-engine-ready = 已连接 SignLens API
popup-engine-details = 详情
popup-engine-more = 引擎 { $engine }：{ $programs } 个 Solana 程序，{ $contracts } 个以太坊和 Base 合约，{ $tokens } 种已验证代币。{ $languages }
popup-saved = 已保存
popup-group-wallets = 您的钱包
popup-wallets-note = SignLens 会解释每个请求，然后原样转交给在此选择的钱包。
popup-group-window = 转交请求之前
popup-group-checks = 通过 RPC 查询
popup-group-servers = 服务器
popup-advanced = 高级
popup-watch-note = <strong>仅观察模式已开启。</strong>每个请求都会得到解释并被拒绝，不会转交给任何钱包。可在“高级”中更改。
popup-ask-first-more-watch = 关闭后，请求会直接被拒绝，不打开此窗口。解释可在“请求”中查看。
popup-use-default = 使用默认地址
popup-sent-title = 发送的内容和去向
popup-sent-api = 每笔请您签名的交易，连同 RPC 对它的查询结果、您的地址和您地址簿中的地址；名称留在您的浏览器中。在以太坊上还包括每条消息、所在的链，登录时还包括网站。Solana 消息不会发送。服务器记录结论、程序名称、检查结果代码和一个哈希值，不记录发送的内容。只有在您评价时才会发送评价；只有当您勾选“将交易本身发送给 SignLens，以便调查”时，才会保存该交易。
popup-sent-rpc = 交易中指明的查找表和账户，以及未收录代币的地址。模拟交易时，还包括整笔交易。
popup-sent-tokens = 未收录代币的地址。
popup-sent-evm-title = 以太坊和 Base 的 RPC
popup-sent-evm = 交易调用的合约的地址以及所调用的函数，用于查询当前运行的代码；交易在 Uniswap 和 Aerodrome 上的流动性仓位编号，用于查询其代币和持有者。模拟交易时，还包括您的地址和整笔交易。
popup-sent-ip = 以上各方也会看到您的 IP 地址。
