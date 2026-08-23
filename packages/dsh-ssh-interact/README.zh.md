# dsh-ssh-interact — 两阶段交互 SSH（DSH）

[English](README.md) | 中文

给 DeepSeek Harness 用的插件：侧边栏「堡垒机」只配置网关和资产；Agent 先确定目标主机，连接时在当前对话里向你要 **短信验证码**，再按 **主机菜单** 自动选中目标，并在该对话拥有的 **同一条 PTY** 上 `exec` / `send` / `read`。

与 [`dsh-ssh`](https://github.com/zhu1090093659/dsh-web-ui/tree/main/packages/dsh-ssh) 并存：普通直连、SFTP、隧道、侧边栏终端仍走那边。本插件不改、不读 `dsh-ssh`。侧边栏「堡垒机」紧挨在「SSH」下面。

## 能力

| 工具 | 作用 |
| --- | --- |
| `sshx_list` | 列出已配堡垒机及库存数量/freshness 汇总（无资源候选和密钥内容） |
| `sshx_add` | 加或更新一条堡垒机（`alias` `host` `user` `keyPath`，可选 `port` `passphrase` `defaultTarget`） |
| `sshx_search_assets` | 唯一公开资源发现入口；默认只查缓存，可显式完整刷新，并返回结构化匹配、freshness 与 reset 状态 |
| `sshx_connect` | 连接 Agent 提供的精确 `target`；缓存直连捷径会复验，否则回到实时菜单校验 |
| `sshx_exec` | 在 `ready` 会话发一条命令，读到提示符后返回 |
| `sshx_send` / `sshx_read` | 同一条 PTY 上写原始输入 / 读增量输出 |
| `sshx_sessions` / `sshx_close` | 列出会话或关闭会话 |

同一对话内，只有 alias 与已解析资源身份都一致时才复用 `ready` 会话；目标不一致会保留旧 PTY，并要求显式 `reset: true` 二次确认。不同对话的 MFA、锁和 PTY 完全隔离。空闲 30 分钟断开。**不自动重连**（重连会再发短信）。

## 资源解析流程

1. 先调用不带 `refresh` 的 `sshx_search_assets(alias, query)`。这条 cache-only 路径不需要 Agent owner，不联网、不触发 MFA、也不创建实时会话。
2. 只按结构化 `status` 决策：`ambiguous` / `no-match` 改进查询；`refresh-required` 才显式以 `refresh: true` 重试。
3. 刷新若返回 `reset-required`，再以 `refresh: true, reset: true` 二次确认。第一次是完全无副作用的预检；重置只影响当前对话的该 alias。
4. 只有 `status: unique` 且存在 `resolvedTarget` 才调用 `sshx_connect(alias, target)`。成功刷新保留 `awaiting-host` PTY，随后连接不会再发一次短信。

资源机必须由 Agent 决定；人只处理短信 MFA，绝不负责选资源机。人工录入和 `legacy-preserved` 资产可以搜索，但不能单独授权 `user@ip` 直连，最终仍由实时菜单校验。本插件不强制依赖云效或任何部署系统；Agent 可从项目上下文或外部部署信息取得初始 query。

## 安全

- 配置和带修订号的资源库存存 `~/.dsh/dsh-ssh-interact.json`（文件 0600，目录 0700），经唯一临时文件和 atomic rename 提交；legacy 文件首次写入元数据前会生成一份精确的 mode-0600 同级备份，后续不覆盖也不自动恢复。
- 若有密钥 `passphrase`，以明文放在该私有文件（与 `dsh-ssh` 同一信任模型）。
- 短信验证码只在内存里转手写入 PTY，不落盘、不进 search/refresh 输出、不进工具参数日志、不进 `sshx_sessions`。
- `sshx_list` 只报堡垒机配置和库存数量/freshness，不返回资源名、IP、菜单 index 或私钥内容；资源候选只从 `sshx_search_assets` 获取。
- 远程 PTY 输出原样返回，可能含敏感信息。

## 安装

```sh
cd packages/dsh-ssh-interact
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# restart dsh web
```

插件配置：`enabled`（总开关，默认 true）、`announceToAgent`（是否向 Agent 宣告统一流程，默认 true）、`inventoryTtlMs`（权威库存 freshness TTL，默认 24 小时；合法范围 1 秒到 365 天）。

## 手工验收

钥匙用 `~/.ssh/aliyun_bastionhost_ed25519`（本机已有；`~/.ssh/config` 的 `3dm-bastion` 也指向它）。新插件不继承 `dsh-ssh` 主机表，在侧边栏「堡垒机」里添加，或让 Agent 调用 `sshx_add`。

1. 不带 `refresh` 搜索已知主机：无短信、无实时会话，只返回结构化缓存状态。
2. 以 `refresh: true` 搜索：完成短信 MFA，采集完整库存，返回 unique/ambiguous/no-match 与 `awaiting-host` handoff。
3. 用 unique 的 `resolvedTarget` 调 `sshx_connect`：复用同一 PTY，不再发第二次短信，再执行 `sshx_exec`。
4. 对已有 ready 的同 alias 刷新：第一次应为 `reset-required`；再以 `reset: true` 确认，并验证其它 alias/对话不受影响。
5. 取消短信刷新：旧权威库存与 freshness 不变。

## 限制

- 仅密钥认证。v1 配置面板不做连接/终端，无 SFTP / 隧道 / 集群。
- `exec` 是 PTY 伪 exec：命令输出里若打印疑似提示符，可能提前截断。
- 短信和菜单文案按常见中英文模式匹配；普通 connect/read 可能返回未识别 PTY 原文，但结构化 search/refresh 绝不带 raw screen。
- 空闲或进程退出后必须重新走短信。
