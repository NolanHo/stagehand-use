import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";

import { ensureDataDirectories, resolveAppConfig } from "./config.js";
import { createStagehand } from "./stagehand.js";
import { HttpError, TabManager } from "./server/tab-manager.js";
import { StagehandStore } from "./server/store.js";

type JsonBody = Record<string, unknown>;

async function main(): Promise<void> {
  const config = resolveAppConfig();
  await ensureDataDirectories(config);

  const store = new StagehandStore(config.databasePath);
  store.migrate();

  const stagehand = createStagehand(config);
  const tabManager = new TabManager(config, store, stagehand);
  await tabManager.init();

  const server = createServer(async (request, response) => {
    try {
      await routeRequest(request, response, tabManager, store, config.runsDir);
    } catch (error) {
      sendError(response, error);
    }
  });

  const shutdown = async () => {
    server.close();
    await tabManager.close();
    store.close();
  };

  process.once("SIGINT", () => {
    shutdown().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    shutdown().finally(() => process.exit(0));
  });

  server.listen(config.port, config.host, () => {
    console.log(JSON.stringify({
      ok: true,
      server: `http://${config.host}:${config.port}`,
      headless: config.headless,
      databasePath: config.databasePath,
      dataRoot: config.dataRoot,
    }, null, 2));
  });
}

async function routeRequest(
  request: IncomingMessage,
  response: ServerResponse,
  tabs: TabManager,
  store: StagehandStore,
  runsDir: string,
): Promise<void> {
  const requestUrl = new URL(request.url ?? "/", "http://localhost");
  const parts = requestUrl.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  const method = request.method ?? "GET";

  if (method === "GET" && parts.length === 1 && parts[0] === "health") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (method === "GET" && parts.length === 0) {
    sendJson(response, 200, {
      ok: true,
      endpoints: [
        "GET /health",
        "POST /tabs",
        "GET /tabs",
        "GET /tabs/:tab",
        "DELETE /tabs/:tab",
        "POST /tabs/:tab/goto",
        "POST /tabs/:tab/act",
        "POST /tabs/:tab/observe",
        "POST /tabs/:tab/extract",
        "POST /tabs/:tab/screenshot",
        "GET /artifacts/:runId/:file",
      ],
    });
    return;
  }

  if (parts[0] === "artifacts" && method === "GET") {
    await sendArtifact(response, store, runsDir, parts[1], parts[2]);
    return;
  }

  if (parts[0] !== "tabs") {
    throw new HttpError(404, "Not found");
  }

  if (method === "POST" && parts.length === 1) {
    const body = await readJsonBody(request);
    const tab = await tabs.createTab({
      name: asOptionalString(body.name),
      url: asOptionalString(body.url),
    });
    sendJson(response, 201, { ok: true, tab });
    return;
  }

  if (method === "GET" && parts.length === 1) {
    sendJson(response, 200, { ok: true, tabs: tabs.listTabs() });
    return;
  }

  const tabRef = parts[1];
  if (!tabRef) {
    throw new HttpError(404, "Missing tab");
  }

  if (method === "GET" && parts.length === 2) {
    sendJson(response, 200, { ok: true, tab: await tabs.getTab(tabRef) });
    return;
  }

  if (method === "DELETE" && parts.length === 2) {
    sendJson(response, 200, { ok: true, tab: await tabs.closeTab(tabRef) });
    return;
  }

  if (method !== "POST" || parts.length !== 3) {
    throw new HttpError(404, "Not found");
  }

  const action = parts[2];
  const body = await readJsonBody(request);

  if (action === "goto") {
    sendJson(response, 200, await tabs.goto(tabRef, { url: requireString(body.url, "url") }));
    return;
  }
  if (action === "act") {
    sendJson(response, 200, await tabs.act(tabRef, { instruction: requireString(body.instruction, "instruction") }));
    return;
  }
  if (action === "observe") {
    sendJson(response, 200, await tabs.observe(tabRef, { instruction: asOptionalString(body.instruction) }));
    return;
  }
  if (action === "extract") {
    sendJson(response, 200, await tabs.extract(tabRef, { instruction: asOptionalString(body.instruction) }));
    return;
  }
  if (action === "screenshot") {
    sendJson(response, 200, await tabs.screenshot(tabRef, { fullPage: asOptionalBoolean(body.fullPage) }));
    return;
  }

  throw new HttpError(404, `Unknown tab action: ${action}`);
}

async function sendArtifact(
  response: ServerResponse,
  store: StagehandStore,
  runsDir: string,
  runId: string | undefined,
  fileName: string | undefined,
): Promise<void> {
  if (!runId || !fileName) {
    throw new HttpError(404, "Artifact not found");
  }

  const artifacts = store.listArtifactsForRun(runId);
  const artifact = artifacts.find((item) => path.basename(item.path) === fileName);
  if (!artifact) {
    throw new HttpError(404, "Artifact not found");
  }

  const resolvedRunsDir = path.resolve(runsDir);
  const resolvedArtifactPath = path.resolve(artifact.path);
  if (!resolvedArtifactPath.startsWith(`${resolvedRunsDir}${path.sep}`)) {
    throw new HttpError(403, "Artifact path is outside runs directory");
  }

  const fileStat = await stat(resolvedArtifactPath);
  response.writeHead(200, {
    "content-type": artifact.mimeType,
    "content-length": String(fileStat.size),
    "cache-control": "no-store",
  });
  createReadStream(resolvedArtifactPath).pipe(response);
}

async function readJsonBody(request: IncomingMessage): Promise<JsonBody> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1_000_000) {
      throw new HttpError(413, "JSON body is too large");
    }
    chunks.push(buffer);
  }

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }

  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new HttpError(400, "JSON body must be an object");
  }

  return parsed as JsonBody;
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(`${JSON.stringify(payload, null, 2)}\n`);
}

function sendError(response: ServerResponse, error: unknown): void {
  const statusCode = error instanceof HttpError ? error.statusCode : 500;
  const message = error instanceof Error ? error.message : String(error);
  sendJson(response, statusCode, {
    ok: false,
    error: message,
  });
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function requireString(value: unknown, field: string): string {
  const parsed = asOptionalString(value);
  if (!parsed) {
    throw new HttpError(400, `Missing ${field}`);
  }
  return parsed;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  return undefined;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
