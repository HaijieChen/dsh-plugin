# dsh-codex-usage

Show Codex / ChatGPT subscription usage beside the DSH Web model picker. The badge uses the tighter window when both a 5-hour and weekly limit exist.

## Install

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

Can be installed next to `dsh-grok-usage`. Restart `dsh web`.
