# 两阶段交互 SSH 插件设计

日期：2026-08-17  
状态：待实现  
仓库：`dsh-plugin`  
包名：`dsh-ssh-interact`  
路径：`packages/dsh-ssh-interact/`（根目录的 `dsh-grok-usage` 不动）

## 1. 目标

做独立可安装的 DSH 插件，让 Agent 能走通阿里云堡垒机这类 **两阶段交互 SSH**：

1. 密钥连上堡垒机后，聊天弹窗向用户要 **短信验证码**。
2. 验证通过后出现 **主机列表**；调用方给了能唯一匹配的 `target`（或配置了 `defaultTarget`）就自动选，否则把菜单问用户。
3. 选中后保持 **同一条 PTY 会话**，同时支持 `exec`（发命令、读到提示符）和多轮 `send` / `read`。

成功标准：

- `sshx_add` 配上 `~/.ssh/aliyun_bastionhost_ed25519` 后，`sshx_connect` 能要到短信、选到主机、会话进入 `ready`。
- 不带 `target`：列出菜单并按用户选择进入目标机；带唯一 `target`：自动选中。
- `ready` 之后 `sshx_exec` 能跑通 `whoami`；同一会话上 `sshx_send` / `sshx_read` 可继续交互。
- 取消短信弹窗后无残留会话；验证码不写配置文件。

第一台打通：`chenhaijie@fswbsglldd-public.bastionhost.aliyuncs.com:60022`。

## 2. 非目标

- 不修改、不依赖现有 `@linxin666/dsh-ssh`；不读 `~/.dsh/dsh-ssh.json`。
- 不改 `dsh-grok-usage`。
- v1 不做 Web 面板、Web 终端、SFTP、隧道、集群。
- 不做 TOTP 自动生成、不代收短信。
- 不把菜单选中后的目标机伪装成第二条 SSH exec/SFTP 通道。
- 不断线自动重连（重连会再发短信）。
- 不从 `dsh-ssh` 或 `~/.ssh/config` 自动同步主机（可手抄同一把钥匙）。

## 3. 架构

仅 Host + Agent 工具。v1 无 Client UI。

```text
Agent 工具                Host 插件                     堡垒机
---------                --------                     ------
sshx_connect  ──►  聊天弹窗要短信验证码
              ──►  ssh2 交互 PTY  ──►  密钥握手
              ──►  解析主机菜单   ──►  自动选 / 再问你
sshx_exec     ──►  同一条 PTY 会话 ──►  发命令，读到提示符
sshx_send/read──►  同一条 PTY 会话 ──►  多轮交互
sshx_sessions / sshx_close
```

- 短信、选机、exec、交互都走 **同一条 PTY**。
- 配置独立：`~/.dsh/dsh-ssh-interact.json`（0600）。条目是堡垒机入口，不是目标机。
- 与 `dsh-ssh` 并存：普通直连 SSH 仍走那边；短信 + 菜单走本插件。

## 4. 组件

| 单元 | 职责 | 不做什么 |
| --- | --- | --- |
| `ConfigStore` | 读写 `~/.dsh/dsh-ssh-interact.json` | 不读 `dsh-ssh.json`；不存验证码 |
| `PtySession` | 一条 ssh2 PTY：写、读、超时、关闭 | 不复用 dsh-ssh 连接池 |
| `PromptDriver` | 根据握手事件或 PTY 输出推进状态 | 不把原文当 JSON 整包序列化 |
| `SessionHub` | 按 `sessionId` 保住活会话；空闲 30 分钟断开 | 不自动重连 |
| `src/tools.ts` | 注册 8 个 Agent 工具 | 不注册 HTTP 面板路由 |
| `src/index.ts` | Host `apply`：store + hub + tools | 无 Client |

会话状态：`connecting` → `awaiting-sms` → `awaiting-host` → `ready` → `closed`。

`PromptDriver` 同时认两种短信入口，状态机相同：

- SSH `keyboard-interactive` 里出现验证码提示。
- PTY 输出匹配短信提示（验证码 / verification code / SMS）。

主机菜单只从 PTY 文本解析。shell 提示符（选机后的 `$` `#` `>` 行尾）视为 `ready`。

## 5. 配置契约

文件：`~/.dsh/dsh-ssh-interact.json`，权限 0600，目录 0700，原子写入。

```ts
interface InteractFile {
  version: 1
  hosts: InteractHost[]
}

interface InteractHost {
  alias: string
  host: string
  port: number          // 默认 60022
  user: string
  keyPath: string       // 必填；v1 只支持密钥
  passphrase?: string   // 仅当私钥本身加密
  defaultTarget?: string  // 主机名或 IP；connect 未传 target 时使用
  createdAt: number
  updatedAt: number
}
```

v1 不支持密码登录。密钥文件必须在 `sshx_connect` 时存在。

## 6. Agent 工具

| 工具 | 作用 |
| --- | --- |
| `sshx_list` | 列出已配堡垒机（无密钥内容） |
| `sshx_add` | 加或更新一条堡垒机（`alias` `host` `user` `keyPath`，可选 `port` `passphrase` `defaultTarget`） |
| `sshx_connect` | 连 `alias`；可选 `target`、`reset`。唯一会向用户弹窗的工具 |
| `sshx_exec` | 在 `ready` 会话发一条命令，读到提示符后返回 |
| `sshx_send` | 往会话写原始输入，不等提示符 |
| `sshx_read` | 读上次以来的输出 |
| `sshx_sessions` | 列会话：id、alias、状态、当前目标机 |
| `sshx_close` | 关掉一条（`sessionId`）或该 alias 全部 |

`sshx_connect`：

- 默认复用同 `alias` 的 `ready` 会话；`reset: true` 则先关再走两阶段。
- 要短信时用 DSH 聊天提问（与 `ask_user_question` 同类），超时 3 分钟。
- 菜单能唯一匹配 `target` 或 `defaultTarget` 则直选；0 个或多个命中则把列表问用户。
- 成功返回 `{ sessionId, alias, target, status: 'ready' }`。

`sshx_exec`：

- 参数：`alias` 或 `sessionId`（至少一个）、`command`、可选 `timeoutMs`（默认 60000）。
- 在 PTY 写入 `command + \n`，读到下一个提示符或超时。
- 输出上限 2MB。超时返回已读文本 + `timedOut: true`，**会话保留**。

`sshx_send` / `sshx_read` 必须带 `sessionId`（或该 alias 仅有一条会话时可用 `alias`）。

工具名前缀 `sshx_`，避免与 `dsh-ssh` 的 `ssh_*` 冲突。

## 7. 连接数据流

```text
密钥握手
   │
   ▼
PTY / keyboard-interactive ──短信提示──► awaiting-sms
   │                                        │
   │                                        ▼
   │                                聊天弹窗要验证码（原样写入，不校验位数）
   │                                写入 PTY 或响应 keyboard-interactive
   │                                        │
   ▼                                        ▼
主机菜单 ◄─────────────────────────────────┘
   │
   ├─ target 或 defaultTarget 唯一匹配 ──► 自动写入序号或名字
   └─ 否则 ──► 把菜单问用户，写入选择
                    │
                    ▼
               等到 shell 提示符 → ready
```

选机匹配：对菜单行的主机名、IP 做大小写不敏感包含匹配。命中恰好 1 条才自动选。用户回答可以是序号或名字。

菜单解析：从输出里抽 `(index, name, ip?)`。典型行含序号和主机名或 IPv4；解析失败则把最近一屏原文交给用户，或提示改用 `sshx_send` 手选。

## 8. 失败处理

| 情况 | 行为 |
| --- | --- |
| 别名不存在 / `keyPath` 文件没有 | 立刻失败，提示 `sshx_add` 或检查路径 |
| 握手超时、主机不可达 | 失败，不创建会话 |
| 短信弹窗超时或取消 | 关掉 PTY，返回「用户未提供验证码」 |
| 验证码错误 | 再问，最多 3 次；第 3 次仍错则关闭会话 |
| 菜单解析失败 | 返回最近一屏原文；会话停在 `awaiting-host`，可用 `sshx_send` |
| `target` 匹配 0 个或多个 | 不瞎选，改问完整列表 |
| exec 超时 | 已读输出 + timed out；会话保留，可用 `sshx_read` |
| 远端断开 | 标 `closed`；写操作失败并说明需重新 `connect` |
| 插件停止 / 进程退出 | 关掉全部 PTY；不持久化会话 |

原则：验证码和选机结果不写配置；不自动重连；错误带明文原因和必要的堡垒机原文。

## 9. 并发与生命周期

- 同一 `alias` 同时只允许一次 `connect` 或一次 `exec`。
- 不同 alias 可并行。
- `ready` 会话空闲 30 分钟断开。
- 进程退出不恢复会话。

## 10. 安全

- 配置文件 0600。`passphrase` 若存在则以明文放在该私有文件（与 `dsh-ssh` 同一信任模型）。
- 短信验证码只在内存里转手写入 PTY，不落盘、不进工具参数日志、不进 `sshx_sessions` 输出。
- 不把私钥内容送到模型上下文；`sshx_list` 只报 `keyPath` 是否存在。
- 远程 PTY 输出原样返回，可能含敏感信息（与 `ssh_exec` 相同口径）。

## 11. 测试

不拿生产堡垒机当单测。

**单测（假 PTY / 假提问）**

- PromptDriver：短信提示、验证码错误、主机菜单、shell 提示符、keyboard-interactive。
- 选机：`target` 唯一 / 0 个 / 多个；用户回序号或名字。
- 状态机：`connecting` → `awaiting-sms` → `awaiting-host` → `ready` → `closed`。
- `sshx_exec`：命令写入、提示符截断、超时保留会话。
- 验证码不写 store；取消/超时拆除会话。

**组件测（本地假堡垒机）**

用 ssh2 Server 模拟：先要短信，再打菜单，选中后给 shell。走 `sshx_connect` → 回码 → 选机 → `exec`。

**手工验收（真机，实现后由你触发）**

钥匙用 `~/.ssh/aliyun_bastionhost_ed25519`（本机已有；`~/.ssh/config` 的 `3dm-bastion` 也指向它）。新插件不继承 `dsh-ssh` 主机表，需 `sshx_add`。

1. 不带 `target`：要短信 → 列出主机 → 你选一台 → `whoami`。
2. 带 `target=115.227.41.21`：要短信 → 自动选中 → `exec`。
3. 取消短信弹窗：会话消失，无残留。

完成定义：假服务器两阶段走通 + 上述三次真机验收通过。

## 12. 安装

```sh
pnpm install && pnpm --filter dsh-ssh-interact build
dsh plugin --profile web add link:$(pwd)/packages/dsh-ssh-interact
# 重启 dsh web
```

该包的 `cordis.patch.yml` 只插入 Host 行。向 Agent 宣告工具说明（与 `dsh-ssh` 的 announce 同类）。

## 13. 已知限制

- `exec` 是 PTY 伪 exec：命令输出里若打印疑似提示符，可能提前截断。
- 短信和菜单文案按常见中英文模式匹配；对不上时返回原文，不猜。
- 仅密钥认证；v1 无密码登录、无 Web UI。
- 空闲或进程退出后必须重新走短信。
