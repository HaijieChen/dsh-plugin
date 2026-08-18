# dsh-grok-usage

设置 → **订阅额度** 面板展示 SuperGrok 与 Codex 的剩余百分比。未登录时点登录，走系统浏览器 OAuth。

额度在会话从 running 回到 idle（一轮结束）时强制重拉；另有 5 分钟后台轮询与面板手动刷新。登录 token 在过期前 60 秒或 401/403 时自动续期。

## 安装

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

重启 `dsh web` 后，打开设置即可看到「订阅额度」。

## 要求

- `PATH` 上有 Grok Build CLI（`grok`）
- 已登录 SuperGrok（`grok login` 或面板按钮）

## 限制

- 额度来自 Grok CLI 未文档化的 billing 接口；字段变更时显示 `Grok --`
- 不支持团队账号额度
- 仅 Web
