# DSH 密码箱自管 Keychain

日期：2026-08-18  
状态：待实现  
包名：`dsh-vault`  
相对：修订 `2026-08-17-dsh-vault-design.md` 的存值后端

## 1. 目标

密码箱不再使用 `ctx.credentials` / keyringseam。值写入本机登录钥匙串（`/usr/bin/security` generic password）。卸掉 keyringseam 后，密码箱不得掉进 `~/.dsh/.credentials.yaml`。

成功标准：

- Host 不 `inject` `credentials`，不调用 `credentialRef`。
- 密码只出现在 Keychain 条目 `service=dsh-vault` / `account=DSH_VAULT_<ID>` 与 reveal / `vault_get` 的返回值。
- `~/.dsh/dsh-vault.json` 仍无 password。
- 非 macOS 上插件拒绝存取并提示「密码箱需要 macOS Keychain」。
- 现有 GUI / `vault_list` / 需批准的 `vault_get` 行为保持。

## 2. 非目标

- 不复制 keyringseam 的 Broker、Touch ID、私有 access group。
- 不自动迁移已在 keyringseam 或 `.credentials.yaml` 里的旧值；用户在 GUI 里重新保存。
- 不挡同 UID 进程调用 `security find-generic-password -s dsh-vault -w`。
- 不改模型 API key 路径（设置 → 模型仍走官方凭据）。
- 不卸载 keyringseam（用户自行卸）。

## 3. 架构

```text
侧边栏「密码箱」
        │  原 HTTP
        ▼
Host：dsh-vault
        ├─ 目录 ~/.dsh/dsh-vault.json
        └─ KeychainStore → /usr/bin/security
              service: dsh-vault
              account: DSH_VAULT_<ID>
```

`VaultSecrets` 仍吃 `CredentialPort`（测试继续内存 Map）。生产 port 换成 `KeychainStore`，不再适配 `ctx.credentials`。

`create()` 不再为环境遮蔽换 id：钥匙串条目与进程环境无关。`describe` 只回答「钥匙串里有没有这条」。

## 4. 组件

| 单元 | 职责 | 不做什么 |
|------|------|----------|
| `src/keychain.ts` | `execFile('/usr/bin/security', …)` 实现 get/set/unset/has | 不碰 yaml、不碰 credentials |
| `src/secrets.ts` | 校验密码、映射取消/缺失 | 不再映射 `shadowed`（生产路径无此源） |
| `src/index.ts` | `inject` 去掉 `credentials` | 不注册凭据提供方 |
| 测试 | mock `execFile` | 不打真钥匙串 |

## 5. 命令契约

固定：`SECURITY=/usr/bin/security`，`SERVICE=dsh-vault`。

| 方法 | argv | 成功 | 缺失 |
|------|------|------|------|
| `has(ref)` | `find-generic-password -s dsh-vault -a <ref>` | exit 0 | exit 44 → false |
| `get(ref)` | 同上加 `-w` | stdout  trim 后非空 | exit 44 或空 → undefined |
| `set(ref, password)` | `add-generic-password -U -s dsh-vault -a <ref> -w <password>` | exit 0 | — |
| `unset(ref)` | `delete-generic-password -s dsh-vault -a <ref>` | exit 0 → deleted | exit 44 → already-missing |

`describe(ref)`：`has` 真 → `{ configured: true, source: 'macos-keychain', writable: true }`；否则 `{ configured: false, writable: true }`。

取消 / 锁：stderr 或 message 匹配 `/cancel|User canceled|-128|timed out|auth/i` → `cancelled`。

`set` 的 `-w` 会把密码放进 argv，短暂可见于本机进程列表。这是 A 档代价，不另做 helper。

## 6. 失败与文案

| 情况 | GUI / Agent |
|------|-------------|
| 找不到 | `missing-secret` / 「值缺失」 |
| 取消或钥匙串锁 | `cancelled` / 「已取消认证」 |
| 非 darwin | 所有 secret 操作失败：「密码箱需要 macOS Keychain」 |
| 目录损坏 | 与旧 spec 相同 |

不再出现「被环境遮蔽」（生产路径）。

`VAULT_GUIDANCE` 改为：密码经本插件写入 macOS 登录钥匙串（`security`，service `dsh-vault`）；不依赖 keyringseam；同用户仍可能用 `security -w` 读取；`vault_get` 需批准。

## 7. 测试

- `test/keychain.test.ts`：mock `execFile`，覆盖 has/get/set/unset、exit 44、cancel。
- 现有 service / http / tools 测试仍用内存 port，不改业务断言。
- `index.ts` 不再引用 `@deepseek-ai/dsh-credentials`（可从 `package.json` devDependencies 去掉，若无其它引用）。

## 8. 已知限制

- 无 Touch ID 门闩；钥匙串已解锁则静默读写。
- 同 UID 可用 `security` 枚举/读取 `dsh-vault` 条目。
- 写入时密码出现在 argv。
- 旧 keyringseam 条目不会出现在本目录；需重存。
