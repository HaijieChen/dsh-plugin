# dsh-codex-usage

Host 提供 Codex 用量接口。设置里的「订阅额度」面板（由 `dsh-grok-usage` 注册）会一并展示 Codex 余量。未登录可在该面板点 **登录 Codex**。

## 安装

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

与 `dsh-grok-usage` 同时安装。重启 `dsh web` 后在设置 → 订阅额度查看。

## 限制

- 用量来自 ChatGPT `wham/usage` 接口；字段变更时显示 `Codex --`
- 仅 Web
