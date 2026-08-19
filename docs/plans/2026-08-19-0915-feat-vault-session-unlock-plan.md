---
title: 密码箱按对话会话解锁
date: 2026-08-19
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
origin: session brainstorm — GUI always auth; agent unlocks per DSH conversation
omt: EPIC-0002
---

# 密码箱按对话会话解锁

## Goal Capsule

**Objective.** 同一条 DSH 对话里本机认证一次后，Agent 可反复 `vault_get` 而不再弹 Touch ID；侧边栏 GUI 每次仍认证。

**Means.** Host 用 `Set<SessionId>` 记住已解锁对话。`vault_get` 在 `execute(args, exec)` 里带上 `exec.agent?.id`；已解锁则跳过 `KeychainStore.authorize`。HTTP 路由不传 session。不缓存明文。

**Stop.** GUI 漏认证、或跨对话共享解锁、或把密码留在内存，即停。

## Product Contract

### Actors

- 侧边栏用户：维护密码，每次保存/显示/删除要 Touch ID。
- 对话 Agent：`vault_get` 取一条密码进对话；第一次本机认证 + 批准，之后同对话不再弹 Touch ID。

### Requirements

- **R1.** GUI `POST /reveal`、create、update-password、delete 每次调用 `authorize`。
- **R2.** 同一 `exec.agent.id` 下，第一次成功的 `vault_get` 本机认证通过后，后续 `vault_get` 跳过 Touch ID。
- **R3.** 无 `agent.id` 的 `vault_get` 每次认证（fail-closed）。
- **R4.** 新对话 / 重启 Host 后集合为空，再要认证。
- **R5.** 仍从钥匙串现读，不缓存 password。
- **R6.** `vault_get` 的 `tools/pre-execute` ask 批准保持不变。
- **R7.** `vault_list` / `describe` 不弹认证（与现状一致）。

### Acceptance examples

- AE1. 对话 A `vault_get` 两次：第一次弹 Touch ID，第二次不弹，两次都返回钥匙串现值。
- AE2. 对话 B 第一次 `vault_get` 仍弹。
- AE3. GUI 连续点两次「显示」弹两次认证。
- AE4. 取消第一次认证：不记解锁，第二次仍弹。

### Scope

- In: `dsh-vault` Host（keychain / secrets / tools / tests / guidance / README）。
- Out: GUI 会话绑定、明文缓存、取消批准卡、keyringseam。

## Planning Contract

### Key Technical Decisions

1. **KTD1 — 解锁键是 `exec.agent.id`（SessionId）**  
   Agent 接口把 `id` 定义为与 session 同一身份。`(session-settled: user-directed — chosen over process-wide unlock: 按对话走)`

2. **KTD2 — 只记「已认证」布尔，不记密码**  
   跳过 `authorize`，`resolve` 仍跑 `security -w`。

3. **KTD3 — GUI 无 session 则永不写入解锁集**  
   HTTP 继续 `new KeychainStore()` 默认每次认证。`(session-settled: user-directed)`

4. **KTD4 — 批准卡与 Touch ID 分离**  
   同对话后续 `vault_get` 仍 ask。密码进模型是独立门。

5. **KTD5 — 不订阅 session 销毁**  
   进程内集合随 Host 生命周期；对话结束残留一个 id 可接受。重启清空。

### Technical design

```
vault_get(exec)
  sessionId = exec.agent?.id
  secrets.reveal(id, { sessionId })
    if sessionId && unlocked.has(sessionId) -> skip authorize
    else authorize(); if sessionId && success -> unlocked.add(sessionId)
    security find -w
```

`VaultSecrets` / `KeychainStore` 增加可选 `sessionId`；`describe` / GUI 路径不传。

### Assumptions

- `exec.agent` 在对话工具调用上存在。缺失则每次认证。
- 子 agent 若共用父 `id` 则共享解锁；若不同 id 则各自认证。不为此特判。

### Sequencing

U1 → U2 → U3（U3 依赖前两者的公开 API）。

## Implementation Units

### U1. KeychainStore 可选跳过 authorize

**Files:** `dsh-vault/src/keychain.ts`, `dsh-vault/test/keychain.test.ts`

**Does:** `resolve`/`set`/`unset` 接受可选 `{ sessionId?: string }`。内部 `Set`：有 sessionId 且已解锁则不调 `authorize`；认证成功且有 sessionId 则加入。取消不加入。

**Test scenarios:** 同 session 第二次 resolve 不调 authorize；不同 session 仍调；取消后同 session 再调；无 sessionId 每次都调。

### U2. VaultSecrets / Service 透传 sessionId

**Files:** `dsh-vault/src/secrets.ts`, `dsh-vault/src/service.ts`, `dsh-vault/test/service.test.ts`

**Does:** `get`/`set`/`unset`/`reveal` 增加可选 sessionId 并传给 port。`list`/`describe`/`index` 不变。

**Test scenarios:** memory port 记录是否被要求授权的语义由 U1 覆盖；此处断言 sessionId 传到 port（可在 fake port 上计数 authorize 或新增 optional hook）。最小：fake port 的 get 被调用次数与 session 无关——本单位只保证参数传到 KeychainStore。可用包装 port 计数 `resolve` 调用即可。

### U3. vault_get 注入 session；GUI 不传

**Files:** `dsh-vault/src/tools.ts`, `dsh-vault/src/index.ts`, `dsh-vault/test/tools.test.ts`, `dsh-vault/README.zh.md`

**Does:** `execute(args, exec)` 把 `exec.agent?.id` 传入 `reveal`。Guidance 补一句：同对话后续 `vault_get` 不再弹本机认证。README 同步。

**Test scenarios:** fake exec 带同一 agent.id 两次 reveal 只 authorize 一次（需真实 KeychainStore + mock authorize，或 service 包装）。无 agent 时每次 authorize。

## Verification Contract

```sh
cd dsh-vault && pnpm test && pnpm typecheck && pnpm build
```

手工：重启 dsh web；GUI 连续显示两次均弹认证；同一对话两次 `vault_get` 只第一次弹 Touch ID，批准卡仍在。

## Definition of Done

- R1–R7 有对应测试或手工步骤。
- 全量 `pnpm test` 绿。
- EPIC-0002 子票完成并 append 结论。
- 不把 password 写入 Host 长期状态。

## Appendix

OMT: `EPIC-0002` → `STORY-0005` → `TICKET-0008` (U1), `TICKET-0009` (U2), `TICKET-0010` (U3)。
