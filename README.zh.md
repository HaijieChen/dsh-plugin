# dsh-grok-usage

在 DSH Web 输入条的模型选择器右侧显示 SuperGrok 订阅周期已用百分比。

徽章文案：`Grok 37% · 3天后重置`。点击查看已用/总额、周期和重置时间。未登录时点 **登录 SuperGrok**，会执行 `grok login --oauth` 打开系统浏览器，登录态写回 `~/.grok/auth.json`。

额度在会话从 running 回到 idle（一轮结束）时强制重拉；另有 5 分钟后台轮询、窗口重新可见、弹层手动刷新。登录 token 在过期前 60 秒或 billing 401/403 时自动续期。

## 安装

```sh
pnpm install && pnpm build
dsh plugin --profile web add link:$(pwd)
```

重启 `dsh web` 后，模型选择器右侧出现徽章。

## 要求

- `PATH` 上有 Grok Build CLI（`grok`）
- 已登录 SuperGrok（`grok login` 或面板按钮）

## 限制

- 额度来自 Grok CLI 未文档化的 billing 接口；字段变更时显示 `Grok --`
- 不支持团队账号额度
- 仅 Web
