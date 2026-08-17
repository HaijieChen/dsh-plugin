# Grok 订阅额度插件设计

日期：2026-08-17  
状态：待实现  
仓库：`dsh-plugin`  
包名：`dsh-grok-usage`

## 1. 目标

在 DSH Web 面板输入条的模型选择器右侧，常驻显示当前 SuperGrok **订阅周期额度**的已用百分比和重置倒计时。未登录时，弹层提供「登录 SuperGrok」按钮，在系统浏览器完成 OAuth，写回本机 `~/.grok/auth.json`，然后自动拉额度。

成功标准：

- 本机已 `grok login`（或通过本插件按钮登录）时，徽章显示 `Grok {n}% · {倒计时}`，百分比与 Grok CLI billing 同一量级。
- 未登录时徽章为 `Grok 需登录`；点击后可用按钮完成浏览器 OAuth，无需去终端敲命令。
- 安装进 web profile 后，重启 `dsh web` 徽章仍在。

## 2. 非目标

- 不重做模型路由。本机已有 `grok-oauth`（`dsh-everything-oauth`），本插件不注册 provider、不改默认模型。
- 不显示会话 token / TPS（`dsh-live-stats` 已有）。
- 不抓 grok.com cookie，不走 grok.com gRPC-web。
- 不把额度写入 everything-oauth 的 `.everything-oauth.json`。
- 不注册 agent 工具，不写设置页（装上即开）。
- 不做团队账号额度（`principal_type === team` 标不可用）。

## 3. 架构

独立可安装 DSH 插件，Host + Client，不改 DSH 本体。

```text
~/.grok/auth.json          cli-chat-proxy.grok.com/v1/billing
        ▲                              ▲
        │ grok login --oauth           │ Bearer + X-XAI-Token-Auth: xai-grok-cli
        │                              │
   Host：读/续期 token、拉 billing、缓存
        │  启动/取消浏览器 OAuth
        │
        │  GET  /plugins/dsh-grok-usage/status
        │  POST /plugins/dsh-grok-usage/refresh
        │  POST /plugins/dsh-grok-usage/login
        │  POST /plugins/dsh-grok-usage/login/cancel
        ▼
   Client：conversation.input.right 徽章
        文案：Grok 37% · 3天后重置
        点击：明细弹层；未登录时主按钮「登录 SuperGrok」
```

徽章座位是 `conversation.input.right`（list，additive）。DSH 的模型选择器在输入条 `conversation.input.model`，该座位紧挨其右侧、发送按钮左侧。不替换模型选择器，不占会话顶栏。

## 4. 组件

| 单元 | 职责 | 不做什么 |
|------|------|----------|
| `src/auth.ts` | 读 `~/.grok/auth.json`，选择 SuperGrok 条目（`https://auth.x.ai::<client-id>`），过期则用 `refresh_token` 续期并写回同文件 | 不实现授权页 |
| `src/billing.ts` | `GET https://cli-chat-proxy.grok.com/v1/billing?format=credits`，解析为内部快照 | 不走 grok.com |
| `src/login.ts` | 启动/取消 `grok login --oauth` 子进程，解析它打开浏览器的进度 | 不自己发 OIDC 请求 |
| `src/store.ts` | 内存缓存快照、登录进程状态、上次成功/失败时间 | 不把额度落盘 |
| `src/routes.ts` | 注册上述 4 条 localhost-only HTTP 路由 | 不注册 agent 工具 |
| `src/index.ts` | Host `apply`：webServer 路由 + 定时刷新 | — |
| `src/client/Badge.tsx` | 输入条徽章 | 不替换模型选择器 |
| `src/client/Popover.tsx` | 明细与登录/刷新按钮 | 不做设置页 |
| `src/format.ts` | 百分比、倒计时、周期标签、阈值色（纯函数） | — |
| `src/parse.ts` | billing JSON → 快照（纯函数） | — |

配置（schemastery，均可选）：

| 键 | 默认 | 含义 |
|----|------|------|
| `enabled` | `true` | 总开关 |
| `pollIntervalMs` | `300000` | 成功缓存 TTL / 后台轮询间隔（5 分钟） |

## 5. 数据契约

客户端只消费 Host 抽出的叶子 JSON，不传 `auth.json` 原文、不传 token。

```ts
type UsageStatus = 'ok' | 'logged-out' | 'expired' | 'unavailable' | 'logging-in'

interface UsageSnapshot {
  status: UsageStatus
  percent: number | null       // 0–100，已用/总额，四舍五入到整数
  used: number | null
  limit: number | null
  resetsAt: string | null      // ISO-8601
  cycle: 'weekly' | 'monthly' | 'unknown'
  tier: string | null          // 如 SuperGrok / SuperGrok Heavy；没有则 null
  message: string | null       // 给人看的一句中文
  fetchedAt: string | null
  email: string | null         // 仅用于弹层身份行；没有则不展示
}
```

百分比计算（按顺序，命中即停）：

1. 若响应有有限数字 `config.creditUsagePercent`，使用它（已是 0–100）。
2. 否则 `used = config.used.val ?? config.usage.totalUsed.val`，`limit = config.monthlyLimit.val`；两者均为有限正数时 `percent = round(used / limit * 100)`。
3. 否则若存在可解析的当前周期但没有用量字段，视为 `percent = 0`。
4. 否则 `status = unavailable`，`message = billing 响应已变化`。

周期：`resetsAt` 距 `billingPeriodStart`（或 `currentPeriod.start`）约 6–8 天为 `weekly`，约 27–32 天为 `monthly`，否则 `unknown`。倒计时文案不依赖该标签。

## 6. 数据流

1. 插件启动：读 auth；token 未过期则立刻拉 billing；过期且有 `refresh_token` 则先续期再拉。
2. `GET /status`：5 分钟内的成功快照直接返回。登录中返回 `status: 'logging-in'`。
3. Client 挂载后拉 `/status`；`document.visibilitychange` 变为可见时再拉一次。
4. `POST /refresh` 绕过缓存强制拉 billing（弹层「刷新」）。
5. 只认 SuperGrok 条目。`principal_type === team` → `unavailable`，不猜个人额度。
6. 后台按 `pollIntervalMs` 刷新缓存，供下次 `/status` 使用。

续期：先用现有 `key` 打 billing；若 401/403，再按该条目的 `oidc_issuer` 取 `/.well-known/openid-configuration` 的 `token_endpoint`（issuer 缺省 `https://auth.x.ai`，token 端点缺省 `{issuer}/oauth/token`），以 `grant_type=refresh_token`、`refresh_token`、`client_id=oidc_client_id` 换新 access token。把新 `key`、`expires_at`、若返回则新的 `refresh_token` 写回同一 JSON 键，权限保持 `0600`。续期失败视为 `expired`。不在 Client 做续期。

## 7. 登录流（系统浏览器 OAuth）

未登录或过期时，弹层主按钮为 **「登录 SuperGrok」**。

1. Client `POST /login`（仅 127.0.0.1，且拒绝 cross-site）。
2. Host 若已有进行中的登录进程，直接返回 `{ started: true }`。
3. 否则 `spawn('grok', ['login', '--oauth'], { env 继承, 不挂 TTY })`。`grok` 从 `PATH` 解析；找不到则返回错误「未找到 grok CLI，请先安装 Grok Build」。
4. 子进程自行打开系统浏览器（`grok login --oauth` 的既有行为）。插件不自己 `open` URL，避免双开。
5. Host 将内存状态标为 `logging-in`；徽章文案 `Grok 登录中`。
6. 子进程 exit 0：重新读 `auth.json`，拉 billing，状态回到 `ok` 或相应失败态。
7. 非 0 或 10 分钟超时：杀掉子进程，状态回到 `logged-out` / `expired`，`message` 带 CLI 尾部输出的安全摘要（截断、不含 token）。
8. `POST /login/cancel`：SIGTERM 子进程，回到登录前状态。

明确不做设备码 UI，不在面板里展示 verification URL。

## 8. UI

徽章（一行，输入条高度预算内）：

- `ok`：`Grok {percent}% · {倒计时}`
  - 倒计时：剩余 `< 1h` → `Mm后重置`；`< 48h` → `Nh后重置`；否则 `N天后重置`
  - 颜色：`< 60` 使用主题主文字色；`60–84` 琥珀；`≥ 85` 错误红。颜色只来自主题 CSS 变量。
- `logged-out` / `expired`：`Grok 需登录`
- `logging-in`：`Grok 登录中`
- `unavailable`：`Grok --`（title / 悬停为 `message`）

弹层：

- `ok`：档位、邮箱（有则显示）、已用/总额、周期标签、重置时间、上次刷新时间、「刷新」
- `logged-out` / `expired`：「登录 SuperGrok」主按钮 + 一句说明（将打开系统浏览器完成 xAI 授权）
- `logging-in`：「等待浏览器确认…」+「取消」
- `unavailable`：`message` +「刷新」；team 账号不显示登录按钮

失败不 toast、不打断对话。

## 9. 失败处理

| 情况 | 徽章 | 弹层 |
|------|------|------|
| 无 `auth.json` 或无 key | `Grok 需登录` | 「登录 SuperGrok」 |
| refresh 失败 / 401 且无法续期 | `Grok 需登录` | 同上 |
| 网络 / 5xx | 保留上次成功快照并降低对比度；从未成功则 `Grok --` | 上次时间 + 错误句 |
| JSON 对不上 | `Grok --` | billing 响应已变化 |
| team 账号 | `Grok --` | 团队额度暂不可用 |
| 无 `grok` CLI | `Grok 需登录` | 未找到 grok CLI |
| 登录超时 / 取消 | 回到登录前 | 可再点登录 |

## 10. 安全

- 路由仅接受 loopback，且拒绝 `sec-fetch-site: cross-site`；Origin 必须与 Host 一致（与 everything-oauth 相同口径）。
- 不把 access / refresh token、完整 `auth.json` 送到浏览器。
- `email` 仅弹层展示，可为空。
- 写回 `auth.json` 时保持 `0600`。
- 不在日志里打印 token。

## 11. 测试

纯函数（必做）：

- `parse.ts`：`used/limit`、自带 percent、缺字段、零用量、坏 JSON、team 判定输入
- `format.ts`：四舍五入、阈值色、倒计时、周期标签
- 缓存：TTL 内 `/status` 不打网；`/refresh` 强制拉（可用 fake clock + fake fetch）

手动对照（实现后本机验证，不自动化打真实 xAI）：

- 已登录：徽章百分比与 `GET /v1/billing?format=credits` 一致
- 未登录：按钮能拉起系统浏览器；完成后徽章变为百分比

## 12. 安装

本仓库根目录即插件包（`package.json` 的 `dsh.bundle.patch` + `dsh.client`）。

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
# 重启 dsh web
```

`cordis.patch.yml` 插入一行 Host `dsh-grok-usage` 与 Client `dsh-grok-usage/client`。

## 13. 已知限制

- billing 接口是 Grok CLI 使用的未文档化 REST，字段变更时走 `unavailable`，不猜。
- `grok login --oauth` 依赖本机已安装 Grok CLI，且能打开默认浏览器。
- 团队 workspace 无个人额度面。
- 仅 Web；无 TUI 徽章。
