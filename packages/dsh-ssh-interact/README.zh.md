# dsh-ssh-interact — 两阶段交互 SSH（DSH）

[English](README.md) | 中文

给 DeepSeek Harness 用的插件：侧边栏「堡垒机」只配置网关和资产；Agent 先确定目标主机，连接时在当前对话里向你要 **短信验证码**，再按 **主机菜单** 自动选中目标，并在该对话拥有的 **同一条 PTY** 上 `exec` / `send` / `read`。

与 [`dsh-ssh`](https://github.com/zhu1090093659/dsh-web-ui/tree/main/packages/dsh-ssh) 并存：普通直连、SFTP、隧道、侧边栏终端仍走那边。本插件不改、不读 `dsh-ssh`。侧边栏「堡垒机」紧挨在「SSH」下面。

## 能力

| 工具 | 作用 |
| --- | --- |
| `sshx_list` | 列出已配堡垒机（无密钥内容） |
| `sshx_add` | 加或更新一条堡垒机（`alias` `host` `user` `keyPath`，可选 `port` `passphrase` `defaultTarget`） |
| `sshx_connect` | 两阶段握手：当前对话要短信，再按 Agent 提供的 `target` 自动选机。唯一会向用户弹窗的工具 |
| `sshx_exec` | 在 `ready` 会话发一条命令，读到提示符后返回 |
| `sshx_send` / `sshx_read` | 同一条 PTY 上写原始输入 / 读增量输出 |
| `sshx_sessions` / `sshx_close` | 列出会话或关闭会话 |

同一对话内，同 alias 的 `ready` 会话默认复用；不同对话的 MFA、锁和 PTY 完全隔离。`reset: true` 才重新走两阶段。空闲 30 分钟断开。**不自动重连**（重连会再发短信）。

## 安全

- 配置存 `~/.dsh/dsh-ssh-interact.json`（文件 0600，目录 0700）。
- 若有密钥 `passphrase`，以明文放在该私有文件（与 `dsh-ssh` 同一信任模型）。
- 短信验证码只在内存里转手写入 PTY，不落盘、不进工具参数日志、不进 `sshx_sessions`。
- `sshx_list` 只报 `keyPath` 是否存在，私钥内容不到达模型。
- 远程 PTY 输出原样返回，可能含敏感信息。

## 安装

```sh
cd packages/dsh-ssh-interact
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# restart dsh web
```

插件配置：`enabled`（总开关，默认 true）、`announceToAgent`（是否向 Agent 宣告工具说明，默认 true）。

## 手工验收

钥匙用 `~/.ssh/aliyun_bastionhost_ed25519`（本机已有；`~/.ssh/config` 的 `3dm-bastion` 也指向它）。新插件不继承 `dsh-ssh` 主机表，在侧边栏「堡垒机」里添加，或让 Agent 调用 `sshx_add`。

1. 不带 `target`：要短信 → 返回主机菜单给 Agent，不选择任意机器。
2. 带 `target=115.227.41.21`：要短信 → 自动选中 → `exec`。
3. 在两个对话同时连接同一 alias：分别显示 MFA、分别维护 PTY，互不 busy。
4. 取消短信弹窗：仅当前对话的会话消失，无残留。

## 限制

- 仅密钥认证。v1 配置面板不做连接/终端，无 SFTP / 隧道 / 集群。
- `exec` 是 PTY 伪 exec：命令输出里若打印疑似提示符，可能提前截断。
- 短信和菜单文案按常见中英文模式匹配；对不上时返回原文，不猜。
- 空闲或进程退出后必须重新走短信。
