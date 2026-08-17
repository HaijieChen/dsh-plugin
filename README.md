# dsh-grok-usage

Show SuperGrok subscription usage next to the DSH Web model picker.

The badge reads `Grok 37% · 3d until reset`. Click it for used/limit, cycle, and reset time. If you are logged out, **Sign in to SuperGrok** runs `grok login --oauth` and opens the system browser. Credentials stay in `~/.grok/auth.json`.

## Install

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

Restart `dsh web`. The badge appears to the right of the model selector.

## Requirements

- Grok Build CLI (`grok`) on `PATH`
- A SuperGrok login (`grok login` or the in-panel button)

## Limits

- Billing comes from the undocumented Grok CLI endpoint. If the payload changes, the badge shows `Grok --`.
- Team workspaces are not supported.
- Web only.
