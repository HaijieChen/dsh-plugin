# 环境发布单插件设计

日期：2026-08-17  
状态：待实现  
仓库：`dsh-plugin`  
包名：`dsh-release-board`  
路径：`packages/dsh-release-board/`（根目录的 `dsh-grok-usage` 不动）

## 1. 目标

做独立可安装的 DSH Web 插件，给每个工作区维护一份**按环境划分的发布待办池**：记录发布时要跑的 SQL、要改的环境变量、以及其他事项。人在侧边栏勾选；当前会话 agent 用工具读清单、自己去执行、再回写完成状态。

成功标准：

- web profile 安装并重启后，侧边栏有「发布单」。
- 能自建 / 改名 / 删除环境；按 `sql` / `env` / `other` 三类加事项。
- 勾选归档进该环境历史，能反开回待办。
- 当前会话 agent 能列出待办、写 `note`、归档；刷新侧边栏与文件一致。
- 未配自定义路径时，换工作区看到另一份数据；配置了 `storePath` 后多项目共用同一文件。

## 2. 非目标

- 不执行 SQL，不写远程环境变量，不调 SSH。执行完全交给当前会话 agent 已有工具（bash / `dsh-ssh` 等）。
- 不另开执行会话，不接任务看板，不定时调度。
- 不改 `dsh-grok-usage`、不改 `dsh-task-board`、不改 DSH 本体。
- 不做多端冲突合并、OT、文件锁等待、自动备份轮转。
- 不做拖拽排序、指派、截止日期、模板库、富文本；不改事项类型、不把事项挪到别的环境。
- 不把环境变量值打进日志。

## 3. 架构

独立可安装 DSH 插件，Host + Client。

```text
工作区文件（默认可改）
  <workspace>/.dsh/release-board.json
        ▲
        │  原子读写（0600）
        │
   Host
   · model：纯函数变更
   · store：路径解析 + 读/写
   · routes：给侧边栏
   · tools：给本会话 agent
        │
        ├─ GET/POST /plugins/dsh-release-board/*
        └─ release_envs / release_items / release_add
           release_update / release_done / release_reopen
        ▼
   Client：侧边栏「发布单」
   · 自维护环境列表
   · 当前环境待办（三类）
   · 该环境历史
   · 人可增删改、勾选归档
```

约定：

- 一份文件 = 该存储路径下的全部环境 + 待办 + 历史。
- Client 与工具只交换叶子 JSON，不传文件句柄或 Cordis 对象。
- 侧边栏与 SSH / 任务看板同级，不占会话区、不占右侧预览面板。具体 slot id 实现时按当时 Client Slot 树选择。

## 4. 组件

| 单元 | 职责 | 不做什么 |
|------|------|----------|
| `src/types.ts` | 文件与事项类型 | — |
| `src/model.ts` | 增删改、归档、校验（纯函数） | 不 IO |
| `src/paths.ts` | 解析 `storePath` 或工作区默认路径 | 不读文件 |
| `src/store.ts` | 原子读/写 JSON，缺文件当空店 | 不碰 git、不加密 |
| `src/routes.ts` | localhost HTTP | 不对外暴露 |
| `src/tools.ts` | 6 个当前会话工具 | 不执行 SQL / SSH |
| `src/index.ts` | Host `apply`：store + routes + tools | — |
| `src/client/App.tsx` | 侧边栏页 | 不占预览面板 |
| `src/client/forms.tsx` | 三类表单 | 不做富文本 |

配置（schemastery，均可选）：

| 键 | 默认 | 含义 |
|----|------|------|
| `enabled` | `true` | 总开关 |
| `storePath` | 空 → `<workspace>/.dsh/release-board.json` | 多项目共用时填绝对路径 |

## 5. 数据契约

文件：`ReleaseFile`，`version` 固定为 `1`。权限 `0600`，所在目录若不存在则首次写入时创建。

```ts
type ItemType = 'sql' | 'env' | 'other'
type ItemStatus = 'open' | 'archived'
type EnvAction = 'set' | 'unset'

interface Environment {
  id: string
  name: string
  createdAt: string // ISO-8601
}

interface ReleaseItem {
  id: string
  envId: string
  type: ItemType
  title: string
  status: ItemStatus
  createdAt: string
  updatedAt: string
  archivedAt?: string
  note?: string
  sql?: { statement: string; database?: string }
  env?: { key: string; value?: string; action: EnvAction }
  other?: { detail?: string }
}

interface ReleaseFile {
  version: 1
  environments: Environment[]
  items: ReleaseItem[]
}
```

校验：

- `name`、`title` 去空白后非空；同一文件内环境名不重复（大小写敏感）。
- `sql` 必须有 `statement`；`env` 必须有 `key`；`unset` 时 `value` 可空；`set` 时 `value` 必填（允许空字符串）。
- `other` 至少有 `title`；`detail` 可选。
- 缺文件或空文件：视为 `{ version: 1, environments: [], items: [] }`，不自动创建环境。
- `id` 用 `crypto.randomUUID()`。

排序：待办按 `createdAt` 升序（先建先做）；历史按 `archivedAt` 降序。v1 不支持手排。

删环境：该环境仍有 `open` 项则拒绝。无 open 项时删除环境，并**级联删除**该环境全部 `archived` 项（历史随环境走，避免孤儿记录）。

归档已归档 / 反开未归档：幂等成功，不改 `archivedAt`（已归档再归档保持原时间）。

## 6. 路径解析

1. 配置了非空 `storePath`：必须是绝对路径，否则报错。所有会话共用该文件。
2. 否则用当前会话工作区：`<workspace>/.dsh/release-board.json`。
3. 工作区未知且未配 `storePath`：不写盘。侧边栏展示说明；工具返回明确错误，提示先打开项目或配置 `storePath`。

文件不写入 `storePath` 字段。换工作区换文件；自定义路径则跨项目同一份。

## 7. HTTP 与工具

路由前缀：`/plugins/dsh-release-board`。仅 loopback；拒绝 `sec-fetch-site: cross-site`；Origin 主机须与 Host 一致。

| 方法 | 路径 | 作用 |
|------|------|------|
| GET | `/snapshot` | 整份叶子快照 + 解析后的实际文件路径 |
| POST | `/envs` | `{ name }` 建环境 |
| PATCH | `/envs/:id` | `{ name }` 改名 |
| DELETE | `/envs/:id` | 删环境（规则见 §5） |
| POST | `/items` | 按类型创建 |
| PATCH | `/items/:id` | 改 title / 当前类型字段 / note；不可改 `type` 或 `envId` |
| POST | `/items/:id/archive` | 归档 |
| POST | `/items/:id/reopen` | 反开 |

写操作成功返回新快照。失败返回 `{ error: string }` 与 4xx/5xx。

当前会话工具（与上面同一套 model）：

| 工具 | 作用 |
|------|------|
| `release_envs` | 列环境；可选 `op=create\|rename\|delete` |
| `release_items` | 必填 `envId`；`status=open\|archived`，默认 `open` |
| `release_add` | 必填 `envId` `type` `title` + 类型字段 |
| `release_update` | 改 title / 当前类型字段 / `note`；不可改 `type` 或 `envId` |
| `release_done` | 归档 |
| `release_reopen` | 拉回待办 |

工具描述须写明：本插件不执行 SQL / 不改远程环境；agent 应先 `release_items`，用 bash 或 SSH 执行，失败把原因写入 `note` 且不要 `release_done`，成功再归档。

## 8. 数据流

**读：** Client 打开侧边栏或 agent 调工具 → Host 解析路径 → 缺文件当空店 → 只返回叶子字段。

**人写：** 侧边栏 POST/PATCH/DELETE → `model` 算下一版 → 原子写整份 JSON → 返回新快照。并发以后写覆盖为准（单人本机）。

**agent 写：** 用户在当前会话说「把测试环境的 SQL 跑了」→ agent `release_items` → 自行执行 → `release_update` 写 note → 成功则 `release_done`。失败保持 `open`。侧边栏下次请求看到同一文件。

## 9. 错误处理

| 情况 | 行为 |
|------|------|
| 工作区未知且未配 `storePath` | 侧边栏说明；工具报错；不写盘 |
| JSON 损坏 / `version` ≠ 1 | 拒绝覆盖；提示先备份；不自动修 |
| 写盘失败 | 操作失败，不假装已保存 |
| 环境名空 / 重名 | 拒绝 |
| 删环境时还有 open 项 | 拒绝 |
| 事项缺必填 | 拒绝创建/更新 |
| 自定义路径父目录不存在 | 首次写入时创建；失败则报错 |
| agent 执行 SQL/SSH 失败 | 插件不管执行；约定不归档、原因写入 `note` |

## 10. UI

侧边栏页「发布单」：

- 左：环境列表 + 新建。当前环境高亮。改名 / 删除在环境菜单里。
- 中：当前环境待办，按类型分组（SQL / 环境变量 / 其他）。每条显示 title、关键字段摘要、`note`；勾选即归档。
- 下：该环境历史（可折叠，默认展开），可反开。不另开一页。
- 空态：无环境时引导先建环境；有环境无待办时显示「没有待办」。
- 无工作区且未配路径：只显示说明，不给编辑。

文案中文。表单按类型切换字段：SQL 为语句 + 可选库名；环境变量为 key / value / set|unset；其他为说明。

Client 不轮询。写成功用响应快照刷新；切环境或点刷新再 GET。

## 11. 安全

- 路由仅 loopback，拒绝跨站，Origin 与 Host 一致。
- 文件 `0600`。环境变量值视为敏感：不打日志、不进工具默认 echo。
- 快照会把 value 给本机 UI 和本机会话 agent（执行需要），不发到非 loopback。
- 不把 Host 内部对象序列化给 Client。

## 12. 测试

以 `model` + `paths` 单测为主。不测真 SSH、不测浏览器。

| 覆盖 | 断言 |
|------|------|
| 空 / 缺文件 | 读成空店 |
| 增环境、重名、空名 | 成功 / 拒绝 |
| 三类必填 | sql 要 statement；env 要 key；set 要 value；other 要 title |
| 归档 / 反归档 | 状态与 `archivedAt`；重复操作幂等 |
| 删环境有 open 项 | 拒绝 |
| 删环境仅剩历史 | 环境与其 archived 项一并删除 |
| `storePath` 空 vs 绝对路径 | 解析到工作区默认或指定文件 |
| 相对 `storePath` | 拒绝 |
| 损坏 JSON / 错误 version | 读失败，不写回 |

Host 路由与 Client 只做冒烟（能挂上、空态能渲染）。不写 E2E。

## 13. 安装

```sh
cd packages/dsh-release-board
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
# 重启 dsh web
```

`cordis.patch.yml` 插入 Host `dsh-release-board` 与 Client `dsh-release-board/client`。

## 14. 已知限制

- 文件可能含环境变量明文，是否提交由用户决定；插件不改工作区 `.gitignore`。
- 单人本机后写覆盖，无合并。
- 仅 Web 侧边栏 + 当前会话工具；无 TUI。
- 不执行变更，执行对错取决于 agent 与远端环境。
