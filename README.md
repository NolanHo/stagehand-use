# Stagehand Use

Local Stagehand server and CLI runner for driving a real Chrome browser with an OpenAI-compatible model endpoint.

This project wraps [Browserbase Stagehand](https://github.com/browserbase/stagehand) for local use. It runs one persistent browser instance, exposes browser-native tabs over HTTP, stores tab/run/artifact metadata in SQLite, and makes screenshots/results retrievable through HTTP URLs.

## Features

- Local Chrome automation with Stagehand.
- OpenAI-compatible model support through a custom OpenAI client.
- Long-running HTTP server with one browser instance and multiple tabs.
- SQLite-backed tab, run, and artifact metadata.
- HTTP artifact retrieval for screenshots and JSON results.
- Persistent Chrome profile, downloads, cache, and run outputs under `data/`.
- One-shot CLI runner for `act`, `observe`, and `extract`.

## Requirements

- Node.js 24.8.0 or newer.
- pnpm 10.x.
- Google Chrome or Chromium.
- An OpenAI-compatible chat completions endpoint.

The server uses Node's built-in `node:sqlite` module. Node may print an experimental SQLite warning depending on your runtime version.

## Installation

```bash
git clone git@github.com:NolanHo/stagehand-use.git
cd stagehand-use
pnpm install
cp .env.example .env
```

Edit `.env` and configure your model endpoint:

```env
STAGEHAND_MODEL=openai/deepseek-v4-flash
STAGEHAND_BASE_URL=https://api.deepseek.com
STAGEHAND_API_KEY=your-api-key
```

`STAGEHAND_MODEL` should use Stagehand's provider/model format. For OpenAI-compatible endpoints, keep the `openai/` prefix.

## Configuration

Common environment variables:

```env
CHROME_EXECUTABLE_PATH=/usr/bin/google-chrome-stable
HEADLESS=false

SERVER_HOST=127.0.0.1
SERVER_PORT=35791

NAVIGATION_TIMEOUT_MS=30000
VERBOSE=1
```

For headful Chrome on a Linux desktop session, the process must have access to the display environment. Example KDE/Wayland values:

```env
DISPLAY=:1
WAYLAND_DISPLAY=wayland-0
XAUTHORITY=/run/user/1000/xauth_JwQJVe
XDG_RUNTIME_DIR=/run/user/1000
XDG_CURRENT_DESKTOP=KDE
XDG_SESSION_TYPE=wayland
```

If the server is started by a user systemd service, import the desktop environment first:

```bash
systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_TYPE DBUS_SESSION_BUS_ADDRESS XAUTHORITY XDG_RUNTIME_DIR
```

## Usage

Start the HTTP server:

```bash
pnpm run server
```

Create a tab:

```bash
curl -X POST http://127.0.0.1:35791/tabs \
  -H 'Content-Type: application/json' \
  -d '{"name":"example","url":"https://example.com"}'
```

Observe available actions:

```bash
curl -X POST http://127.0.0.1:35791/tabs/example/observe \
  -H 'Content-Type: application/json' \
  -d '{"instruction":"Find the useful actions on this page"}'
```

Extract page content:

```bash
curl -X POST http://127.0.0.1:35791/tabs/example/extract \
  -H 'Content-Type: application/json' \
  -d '{"instruction":"Summarize the main content"}'
```

Take a screenshot:

```bash
curl -X POST http://127.0.0.1:35791/tabs/example/screenshot \
  -H 'Content-Type: application/json' \
  -d '{"fullPage":true}'
```

Operation responses include artifact URLs such as `/artifacts/<runId>/after.png`. Fetch them from the same server:

```bash
curl -o screenshot.png http://127.0.0.1:35791/artifacts/<runId>/after.png
```

## HTTP API

```txt
GET    /health
POST   /tabs
GET    /tabs
GET    /tabs/:tab
DELETE /tabs/:tab

POST   /tabs/:tab/goto
POST   /tabs/:tab/act
POST   /tabs/:tab/observe
POST   /tabs/:tab/extract
POST   /tabs/:tab/screenshot

GET    /artifacts/:runId/:file
```

`:tab` can be either a tab id or a unique tab name.

## CLI Runner

The one-shot CLI runner remains available:

```bash
pnpm run run -- --mode extract --url https://example.com --instruction "Summarize this page"
pnpm run run -- --mode observe --url https://example.com --instruction "Find available actions"
pnpm run run -- --mode act --url https://example.com --instruction "Click the Learn more link"
```

Each CLI run writes screenshots and `result.json` under `data/runs/<runId>/`.

## Persistence

Runtime data is stored under `data/`:

- `data/browser-profile`: persistent Chrome profile.
- `data/downloads`: browser downloads.
- `data/cache`: Stagehand cache.
- `data/runs/<runId>`: screenshots and JSON results.
- `data/stagehand.sqlite`: tab, run, and artifact metadata.

The server persists logical tab state. On restart, active tabs are recreated as new browser pages and navigated to their last recorded URL. The original in-memory browser `Page` objects cannot survive a process restart.

## Development

```bash
pnpm run check
```

## Security

This server is intended for local or trusted-network use. It can drive a real browser, access your configured Chrome profile, and expose screenshots/results over HTTP. Do not expose it publicly without adding authentication and network controls.

Keep `.env` private. It is ignored by git.

## License

MIT
