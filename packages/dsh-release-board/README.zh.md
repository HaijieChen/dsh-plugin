# dsh-release-board — 环境发布单

[English](README.md) | 中文

给 DeepSeek Harness Web 用的插件：按环境维护发布待办池。事项分 **SQL / 环境变量 / 其他**。人在侧边栏勾选；当前会话 agent 用工具读清单、自己去执行、再回写完成状态。

本插件**不执行 SQL、不改远程环境变量、不调 SSH**。执行交给当前会话已有工具（bash / `dsh-ssh` 等）。

## 能力

- 侧边栏「发布单」：自维护环境列表，当前环境待办按三类分组，勾选归档，历史可反开。
- 当前会话工具：

| 工具 | 作用 |
| --- | --- |
| `release_envs` | 列环境；可选 `op=create\|rename\|delete` |
| `release_items` | 必填 `envId`；`status=open\|archived`，默认 `open` |
| `release_add` | 必填 `envId` `type` `title` + 类型字段 |
| `release_update` | 改 title / 当前类型字段 / `note` |
| `release_done` | 归档 |
| `release_reopen` | 拉回待办 |

数据默认 `<工作区>/.dsh/release-board.json`（文件 `0600`）。配置绝对路径 `storePath` 后多项目共用同一文件。

插件配置：`enabled`（总开关，默认 true）、`storePath`（可选绝对路径）、`announceToAgent`（是否向 Agent 宣告说明，默认 true）。

## 安装

```sh
cd packages/dsh-release-board
pnpm install && pnpm test && pnpm build
dsh plugin --profile web add link:$(pwd)
# 重启 dsh web
```

## 成功标准

- web profile 安装并重启后，侧边栏有「发布单」。
- 能自建 / 改名 / 删除环境；按 `sql` / `env` / `other` 三类加事项。
- 勾选归档进该环境历史，能反开回待办。
- 当前会话 agent 能列出待办、写 `note`、归档；刷新侧边栏与文件一致。
- 未配自定义路径时，换工作区看到另一份数据；配置了 `storePath` 后多项目共用同一文件。

## 限制

- 文件可能含环境变量明文，是否提交由用户决定；插件不改工作区 `.gitignore`。
- 单人本机后写覆盖，无合并。
- 仅 Web 侧边栏 + 当前会话工具；无 TUI。
- 不执行变更，执行对错取决于 agent 与远端环境。
