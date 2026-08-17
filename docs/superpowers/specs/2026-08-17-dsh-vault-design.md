# DSH 密码箱插件设计

日期：2026-08-17  
状态：待实现  
包名：`dsh-vault`  
实现形态：独立可安装 DSH 插件（Host + Client），不改 DSH 本体，不改 `dsh-grok-usage`

## 1. 目标

在 DSH Web GUI 里维护一组**任意账号密码**。目录在侧边栏可见、可增删改查；密码值只进 macOS Keychain（经已安装的 `keyringseam` / `ctx.credentials`）。Agent 只能列元数据，取某一条值必须经用户批准。

成功标准：

- 侧边栏有「密码箱」入口；能新建、编辑、删除、复制密码，无需离开 DSH。
- 列表与目录文件从不包含密码明文。
- 显示 / 保存 / 删除密码时走 `credentials.get|set|unset`，由 keyringseam 弹出 Touch ID / 锁屏密码。
- `vault_list` 只返回名称、账号、备注、标签；`vault_get` 默认需批准，批准后才返回那一条的密码。
- 装进 web profile 并重启 `dsh web` 后入口仍在。

## 2. 非目标

- 不上 OpenBao / HashiCorp Vault 服务端，不对接已有 Vault HTTP API。
- 不替代 **设置 → 模型** 的 API key；模型凭据继续走官方 `apiKeyEnv`。
- 不做 TOTP、附件、多行密码、密码生成器、浏览器自动填充。
- 不扫描钥匙串里「有值无目录」的孤儿项。
- 不把 `plugins/vault/init-keys.json` 一类 unseal / root token 导入本插件。
- 不做跨设备同步（跟系统钥匙串走；本插件不自建同步）。
- 不在 TUI 提供界面。

## 3. 架构

```text
侧边栏「密码箱」GUI
        │  localhost HTTP（仅 loopback）
        ▼
Host：dsh-vault
        ├─ 目录 ~/.dsh/dsh-vault.json     元数据，0600
        └─ ctx.credentials.set/get/unset  仅 password
                └─ keyringseam（优先）→ macOS Keychain
                   未装时退回 dsh-credentials-local → ~/.dsh/.credentials.yaml
```

每条记录一个 POSIX 凭据引用：`DSH_VAULT_<ID>`。`<ID>` 为 8 位大写十六进制（例如 `A1B2C3D4`），与目录里的 `id`（小写 `a1b2c3d4`）一一对应。

Agent 工具与 GUI 共用同一份目录和同一套 credentials 调用。

## 4. 组件

| 单元 | 职责 | 不做什么 |
|------|------|----------|
| `src/store.ts` | 读/写目录；原子替换；权限 0600；坏 JSON 拒写 | 不读写密码 |
| `src/secrets.ts` | 对 `ctx.credentials` 做 set/get/unset；把取消/遮蔽/缺失映射成错误码 | 不缓存明文 |
| `src/id.ts` | 生成 `id` / `ref`；校验 POSIX 引用 | — |
| `src/routes.ts` | GUI 用 HTTP：list / create / update / reveal / delete | 响应里默认不含 password；仅 reveal 成功时带一次 |
| `src/tools.ts` | 注册 `vault_list`、`vault_get` | 不注册 `vault_set` |
| `src/index.ts` | Host `apply`：挂路由、工具、侧边栏宣告 | — |
| `src/client/VaultPage.tsx` | 列表、新建/编辑表单、掩码、显示、复制、删除 | 不替换整块 sidebar |
| `src/client/index.ts` | 注册侧边栏入口与页面 Slot | — |

配置（schemastery）：

| 键 | 默认 | 含义 |
|----|------|------|
| `enabled` | `true` | 总开关 |
| `announceToAgent` | `true` | 是否向 Agent 宣告工具 |
| `indexPath` | `$DSH_HOME/dsh-vault.json` | 目录文件 |

## 5. 数据契约

### 5.1 目录文件

```ts
interface VaultIndex {
  version: 1
  items: VaultItemMeta[]
}

interface VaultItemMeta {
  id: string          // 8 位小写 hex
  ref: string         // DSH_VAULT_<ID大写>
  name: string        // 1–80 字，列表主标题
  username: string    // 可空，明文元数据
  notes: string       // 可空，单行，最多 500 字
  tags: string[]      // 小写，最多 8 个，每个 1–20 字
  createdAt: string   // ISO-8601
  updatedAt: string
}
```

约束：

- `name` trim 后非空；同目录 `name+username` 允许重复（用 `id` 区分）。
- `notes` / `username` / `tags` 不得含 NUL 或换行。
- 文件必须是单一 mapping；`version` 必须为 `1`；未知字段读取时保留、写回时原样带上（避免以后加字段被擦掉）。
- 目录缺失视为空库并在首次成功写入时创建；目录存在但无法解析则**所有写入失败**，GUI 显示「目录损坏，拒绝覆盖」。

### 5.2 钥匙串中的值

- 只存密码字符串。
- 必须非空、单行、无 `\0\r\n`、UTF-8 长度 ≤ 16384（与 keyringseam 一致）。
- 禁止把 `NAME=value` 整行或成对引号包裹的值当作密码写入（与模型页同一条粘贴防护）。

### 5.3 GUI / RPC JSON

列表与编辑回读只传 `VaultItemMeta`。  
`POST /reveal` 成功才多一个 `password` 字段，且只用于当前打开的详情，不写入 Client 持久状态。

## 6. 在 DSH 里怎么维护

侧边栏新增「密码箱」（与 SSH 同级，additive 入口，不替换整个 sidebar）。

- **列表**：名称、账号、标签、更新时间；密码列恒为 `••••`。
- **新建**：名称（必填）、账号、密码、备注、标签。保存：先校验 → `credentials.set` → 成功后再写入目录。Keychain 成功而目录失败：立即 `unset` 回滚，并报「目录写入失败，已撤回钥匙串」。
- **编辑元数据**（名称/账号/备注/标签）：只改目录，不碰 Keychain，不弹 Touch ID。
- **改密码**：空密码框表示保持原值；填了才 `credentials.set`。
- **显示**：调用 reveal；Touch ID 通过后在详情里明文一次，离开详情或 30s 后重新掩码并丢弃内存中的值。
- **复制密码**：先 reveal，再写系统剪贴板；不把密码写进聊天、toast、日志。
- **删除**：确认框 → `credentials.unset` → 再删目录项。unset 因「本来就没有」成功时仍删目录；unset 因用户取消则不删目录。

## 7. Agent 工具

| 工具 | 入参 | 返回 | 批准 |
|------|------|------|------|
| `vault_list` | 可选 `query`（匹配 name/username/tags） | `{ items: VaultItemMeta[] }` | 否 |
| `vault_get` | `id` 或精确 `name`（重名时必须用 id） | `{ id, name, username, password }` | 是（ask） |

不提供 `vault_set` / `vault_delete`。改库只走 GUI。

`announceToAgent` 为 false 时不注册工具。

## 8. 数据流

1. 启动：读目录；坏文件则标记 `index: corrupt`，只允许只读诊断，禁止 set。
2. `GET /items`：返回当前元数据列表（无密码）。
3. 新建：生成 `id`/`ref` → `describe(ref)` 若 `writable===false` 则换一个 id 重试（最多 3 次）→ `set` → 写目录。
4. reveal/get：`resolve(ref)`；无值则错误码 `missing-secret`。
5. 不在 Host 或 Client 缓存密码。每次显示/复制/agent get 都重新 `resolve`。

优先级与官方凭据相同：进程环境 > Keychain（或 local yaml）> `.env`。环境里若已有 `DSH_VAULT_*`，该项只读。

## 9. 失败处理

| 情况 | GUI | Agent |
|------|-----|-------|
| Touch ID 取消 / 超时 | 密文保持掩码；文案「已取消认证」 | `vault_get` 失败，不含值 |
| 环境变量遮蔽 `DSH_VAULT_*` | 该项只读；提示被环境遮蔽 | `vault_get` 仍可读值；不能暗示可写 |
| 目录有、钥匙串没有 | 行上标「值缺失」；可删目录或重新保存密码 | `vault_get` → `missing-secret` |
| 钥匙串有、目录没有 | 当不存在；v1 不扫描 | 不可见 |
| 目录 JSON 损坏 | 横幅「目录损坏，拒绝覆盖」 | 两工具都失败 |
| 未装 keyringseam | 仍可用；设置页提示值会进 `.credentials.yaml`，隔离弱 | 行为相同 |
| `vault_get` 已批准 | — | 密码进入该次对话；详情页有一句说明 |

日志只记 `id`、`ref`、错误码。不记密码、不记 username、不记 notes。

## 10. 安全

- HTTP 仅 loopback，拒绝 `sec-fetch-site: cross-site`；Origin 必须与 Host 一致。
- 目录 `0700` 目录 + `0600` 文件；已有文件带 group/other 位则拒读并提示 `chmod 600`。
- Client 不把 `password` 写入 localStorage。
- 不把 `VaultIndex` 或 credentials 活对象 `JSON.stringify` 进日志或 Tool 渲染。
- 同 UID 的 bash 仍可能读目录文件（无密文）和 `.credentials.yaml`（若无 keyringseam）。隔离强度等于当前凭据提供方，本插件不宣称强于 keyringseam。
- 用户批准 `vault_get` 之后，密码对模型可见——这是刻意的使用路径，不是漏洞；UI 与 Tool 描述必须写明。

## 11. 测试

单测（必做，mock `credentials`，不弹真 Touch ID）：

- 目录：空文件、正常读写、坏 JSON 拒写、权限过宽拒读、原子写后内容完整。
- id：`id`/`ref` 往返、非法字符拒绝。
- 密码校验：空、换行、超长、`NAME=value` 粘贴拒绝。
- 新建事务：set 成功 + 目录失败 → 调用 unset。
- 删除：unset 取消则目录仍在；missing secret 仍删目录。
- `vault_list` 不含 password 字段；`vault_get` 重名必须用 id。

手动（实现后本机）：

- 装了 keyringseam：保存 / 显示弹 Touch ID；取消后仍掩码。
- 未装：值出现在 `.credentials.yaml` 对应 `DSH_VAULT_*`，目录文件仍无密码。

## 12. 安装

独立包，源码放与本仓库并列的 `dsh-vault` 目录（`/Users/chenhaijie/workspace/dsh-vault`），不并进 `dsh-grok-usage` 运行时。安装方式与现有 web 插件相同：

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:/Users/chenhaijie/workspace/dsh-vault
# 重启 dsh web
```

`cordis.patch.yml` 插入 Host `dsh-vault` 与 Client `dsh-vault/client`。不 disable `dsh-credentials-local`（那是 keyringseam 的职责）。

## 13. 已知限制

- 每次显示 / 改密 / 删除都会认证，是 keyringseam 边界，v1 不做会话内解锁缓存。
- 密码必须单行。
- 无 keyringseam 时同 UID agent 可读 yaml，本插件挡不住。
- 目录丢失则 GUI 列表为空；值仍在钥匙串但 v1 不回收。
- 仅 Web。
