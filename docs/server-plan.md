# Stagehand Local Server Plan

## Requirements

- Run one long-lived local browser instance.
- Expose browser-native tabs as the only stateful browsing unit. Do not introduce a session abstraction.
- Allow callers to create and address tabs by a stable `id` and an optional human-readable `name`.
- Keep all data under `/home/nolan/infra/stagehand/data`.
- Persist tab metadata, runs, and artifacts in SQLite so the server can recover logical state after restart.
- Restore active logical tabs on server startup by opening new browser pages and navigating to their last known URL.
- Return structured `/observe` results and expose screenshots/artifacts through HTTP URLs, not local-only paths.
- Serialize operations per tab to avoid concurrent actions fighting over the same page.

## Runtime Environment

The host has KDE on Wayland, but non-desktop shells may not inherit display variables. Headful Chrome needs these variables:

```env
HEADLESS=false
DISPLAY=:1
WAYLAND_DISPLAY=wayland-0
XAUTHORITY=/run/user/1000/xauth_JwQJVe
XDG_RUNTIME_DIR=/run/user/1000
XDG_CURRENT_DESKTOP=KDE
XDG_SESSION_TYPE=wayland
```

If the server is launched by a user systemd service, import the desktop environment first:

```bash
systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XDG_CURRENT_DESKTOP XDG_SESSION_TYPE DBUS_SESSION_BUS_ADDRESS
```

## Persistence Model

Persist logical state only. The browser process, Playwright context, and `Page` objects are process memory and cannot be reused after restart.

SQLite tables:

- `tabs`: `id`, `name`, `url`, `title`, `status`, timestamps.
- `runs`: one row per `goto`, `act`, `observe`, `extract`, or `screenshot`.
- `artifacts`: screenshots and JSON result files addressable through HTTP.

Startup recovery:

1. Start Stagehand and the local browser once.
2. Load `tabs` where `status = 'active'`.
3. For each row, create a new browser tab.
4. Navigate to the persisted `url` when present.
5. Rebuild the in-memory `tabId -> page` map.

## HTTP API

Initial endpoints:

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

`tab` accepts either `id` or unique `name`. If names collide, the API should reject the request instead of guessing.

## Response Shape

Operation endpoints return the run id, current tab state, result payload, and artifact URLs:

```json
{
  "ok": true,
  "runId": "2026-05-03T14-00-00-000Z",
  "tab": {
    "id": "tab_...",
    "name": "axi",
    "url": "https://axi.moe",
    "title": "..."
  },
  "result": {},
  "artifacts": {
    "before": "/artifacts/2026-05-03T14-00-00-000Z/before.png",
    "after": "/artifacts/2026-05-03T14-00-00-000Z/after.png",
    "result": "/artifacts/2026-05-03T14-00-00-000Z/result.json"
  }
}
```

## Execution Steps

1. Factor shared config, directory creation, LLM client creation, and Stagehand creation out of `src/index.ts`.
2. Keep the existing CLI runner working.
3. Add a SQLite store using Node's `node:sqlite`.
4. Add a lightweight HTTP server using Node's built-in `node:http`.
5. Add a tab manager with one Stagehand instance, multiple pages, and per-tab operation queues.
6. Add artifact creation and safe artifact retrieval with path traversal protection.
7. Add `pnpm run server` and verify with typecheck plus basic curl smoke tests.
