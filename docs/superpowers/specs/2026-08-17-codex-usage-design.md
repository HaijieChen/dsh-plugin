# Codex 订阅额度插件设计

日期：2026-08-17  
状态：待实现  
包名：`dsh-codex-usage`  
路径：仓库子目录 `dsh-codex-usage/`（不改根目录已定版的 `dsh-grok-usage`）

## 1. 目标

在 DSH Web 输入条模型选择器右侧，与 Grok 徽章并排，常驻显示 Codex / ChatGPT 订阅额度百分比和重置倒计时。未登录时可在弹层一键走系统浏览器 `codex login`。一轮会话结束后强制刷新。

成功标准：

- 已登录时徽章为 `Codex {n}% · {倒计时}`，百分比与 Codex/ChatGPT 用量接口同一量级。
- 接口若返回多个窗口（如 5 小时窗与周限额），徽章显示**剩余更少**的那一档。
- 未登录为 `Codex 需登录`，按钮可完成浏览器登录。
- 不修改 `dsh-grok-usage` 的源码、版本和行为。

## 2. 非目标

- 不注册模型路由，不替代 `codex-oauth` / everything-oauth。
- 不改 Grok 插件，不合并成多供应商包。
- 不抓浏览器 cookie。
- 不注册 agent 工具，不写设置页。
- 不做团队账号额度猜测。

## 3. 架构

独立可安装 DSH 插件，Host + Client。

```text
~/.codex/auth.json          Codex/ChatGPT usage API
        ▲                              ▲
        │ codex login                  │ Bearer tokens.access_token
        │
   Host：读/续期 token、拉用量、缓存
        │
        │  GET  /plugins/dsh-codex-usage/status
        │  POST /plugins/dsh-codex-usage/refresh
        │  POST /plugins/dsh-codex-usage/login
        │  POST /plugins/dsh-codex-usage/login/cancel
        ▼
   Client：conversation.input.right
        id: dsh-codex-usage
        文案：Codex 37% · 3h后重置
```

安装：

```sh
cd dsh-codex-usage
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
# 重启 dsh web
```

根目录 `package.json` 仍是 `dsh-grok-usage`。两个插件各自 `link`。

## 4. 组件

| 单元 | 职责 |
|------|------|
| `auth.ts` | 读 `~/.codex/auth.json`，取 `tokens.access_token` / `refresh_token` / `last_refresh`；过期续期写回，权限 `0600` |
| `billing.ts` | 用 access token 拉官方/CLI 使用的用量接口，解析窗口列表 |
| `pick.ts` | 纯函数：从窗口列表选出剩余更少的一档作为 primary |
| `store.ts` | 内存缓存 + 登录态 |
| `login.ts` | `codex login`（系统浏览器 OAuth），10 分钟超时，可取消 |
| `routes.ts` | 四条 loopback JSON 路由 |
| `index.ts` | Host apply：路由、5 分钟轮询、`agent/status === idle` 时 refresh |
| `client/Badge.tsx` | 徽章 + 弹层；`running → idle` 时 `POST /refresh` |

配置：`enabled` 默认 true；`pollIntervalMs` 默认 300000。

## 5. 数据契约

```ts
type UsageStatus = 'ok' | 'logged-out' | 'expired' | 'unavailable' | 'logging-in'

interface UsageWindow {
  id: string                 // 如 '5h' | 'weekly'
  label: string              // 给人看：5小时窗 / 周额度
  percent: number            // 0–100，已用/总额
  used: number | null
  limit: number | null
  resetsAt: string | null    // ISO-8601
}

interface UsageSnapshot {
  status: UsageStatus
  windows: UsageWindow[]
  primary: UsageWindow | null
  message: string | null
  fetchedAt: string | null
  email: string | null
}
```

primary 选取：`windows` 中 `percent` 最大者（先用完的那档）。并列时取 `resetsAt` 更近者；再并列取列表顺序前者。

徽章：

- `ok`：`Codex {primary.percent}% · {倒计时}`；`<60` 主色，`60–84` 琥珀，`≥85` 红
- 倒计时：`<1h` → `Mm后重置`；`<48h` → `Nh后重置`；否则 `N天后重置`
- `logged-out` / `expired`：`Codex 需登录`
- `logging-in`：`Codex 登录中`
- `unavailable`：`Codex --`

弹层列出全部 `windows`，未登录显示「登录 Codex」。

## 6. 数据流

1. 启动：读 auth；token 有效或可续则拉用量。
2. `GET /status`：5 分钟内成功快照直接返回。
3. 强制拉：`POST /refresh`、窗口重新可见、会话 `running → idle`、Host `agent/status idle`。
4. 续期：`expires_at`/`last_refresh` 推算过期前 60 秒，或用量接口 401/403，用 `refresh_token` 换新 access token，写回同一 `auth.json`。
5. 登录：`POST /login` 启动 `codex login`（不自己 open URL）；`PATH` 无 `codex` 则报「未找到 Codex CLI」。

用量接口以实现时本机探测为准：优先 Codex CLI / ChatGPT 账号用量 REST（Bearer = `tokens.access_token`）。字段对不上走 `unavailable`，不猜。

## 7. 失败处理

| 情况 | 徽章 | 弹层 |
|------|------|------|
| 无 auth.json / 无 access_token | `Codex 需登录` | 登录按钮 |
| 续期失败 | `Codex 需登录` | 登录按钮 |
| 网络 / 5xx | 保留上次成功并降对比度 | 上次时间 + 错误句 |
| JSON 对不上 | `Codex --` | 用量响应已变化 |
| 无 `codex` CLI | `Codex 需登录` | 未找到 Codex CLI |
| 登录超时 / 取消 | 回到登录前 | 可再点登录 |

失败不 toast、不打断对话。不把 token 送到浏览器。

## 8. 安全

- 路由仅 loopback，拒绝 `sec-fetch-site: cross-site`，Origin 与 Host 一致。
- 不传输 access / refresh token。
- 写回 `auth.json` 保持 `0600`。
- 日志不打印 token。

## 9. 测试

纯函数：窗口解析、primary 选取、倒计时、阈值色、TTL 缓存、token 是否该续。

本机对照（不自动化打真实账号）：登录后徽章百分比与用量接口一致。

## 10. 已知限制

- 用量接口未文档化时，字段变更走 `unavailable`。
- `codex login` 依赖本机 Codex CLI 与默认浏览器。
- 仅 Web。
- 与 Grok 徽章并排，窄屏时可能挤输入条右侧。
