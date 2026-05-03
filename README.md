# Stagehand Local Runner

这个目录已经按“本机浏览器 + 你自己的 OpenAI-compatible 模型接口”起好了。

## 目录

- `data/browser-profile`: Chrome 持久化 profile
- `data/downloads`: 浏览器下载目录
- `data/cache`: Stagehand 缓存目录
- `data/runs/<timestamp>`: 每次执行的截图和 `result.json`
- `data/stagehand.sqlite`: server 的 tab/run/artifact 元数据

## 准备

1. 编辑 `.env`
2. 填好下面三项：

```env
STAGEHAND_MODEL=openai/your-model-name
STAGEHAND_BASE_URL=http://127.0.0.1:8000/v1
STAGEHAND_API_KEY=sk-local-or-any-non-empty-string
```

说明：

- `STAGEHAND_MODEL` 必须是 `provider/model` 格式。这里固定用 `openai/<你的模型名>`。
- 如果你的网关不校验 API key，也仍然建议填一个非空字符串。
- 当前机器已检测到 Chrome：`/usr/bin/google-chrome-stable`。

## 运行

启动常驻 server：

```bash
pnpm run server
```

创建 tab：

```bash
curl -X POST http://127.0.0.1:35791/tabs \
  -H 'Content-Type: application/json' \
  -d '{"name":"axi","url":"https://axi.moe"}'
```

对 tab 执行 observe：

```bash
curl -X POST http://127.0.0.1:35791/tabs/axi/observe \
  -H 'Content-Type: application/json' \
  -d '{"instruction":"看看这个页面可以做什么"}'
```

返回里的 `/artifacts/<runId>/<file>` 可以直接用 HTTP 获取截图或结果 JSON。

一次性 CLI runner 仍然可用。

抽取页面：

```bash
pnpm run run -- --mode extract --url https://example.com --instruction "总结这个页面的主要内容"
```

执行动作：

```bash
pnpm run run -- --mode act --url https://example.com --instruction "点击 More information 链接"
```

观察页面可执行动作：

```bash
pnpm run run -- --mode observe --url https://example.com --instruction "看看这个页面能做什么"
```

输出会写到 `data/runs/<timestamp>/result.json`，同时保存执行前后截图。

## 检查

```bash
pnpm run check
```

## 备注

- server 是单浏览器实例、多 tab。
- tab 元数据会写入 SQLite；server 重启后会恢复 active tab，并导航到上次记录的 URL。
- 浏览器真实 `Page` 对象不能跨进程恢复，所以恢复的是逻辑 tab，不是原进程里的页面对象。
- 当前机器 KDE/Wayland 的有头环境需要 `DISPLAY=:1`、`WAYLAND_DISPLAY=wayland-0` 等变量；`.env` 已包含这些默认值。
