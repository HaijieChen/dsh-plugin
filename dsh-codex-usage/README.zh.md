# dsh-codex-usage

在 DSH Web 输入条模型选择器右侧显示 Codex / ChatGPT 订阅额度。徽章取更紧的那一档（例如 5 小时窗 vs 周额度）。

未登录时点 **登录 Codex**，执行 `codex login` 打开系统浏览器，登录态写回 `~/.codex/auth.json`。

## 安装

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

与 `dsh-grok-usage` 可同时安装。重启 `dsh web` 后出现 `Codex …%` 徽章。

## 限制

- 用量来自 ChatGPT `wham/usage` 接口；字段变更时显示 `Codex --`
- 仅 Web
