import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Page, Stagehand } from "@browserbasehq/stagehand";

import { createRunId, type AppConfig } from "../config.js";
import type { ArtifactRecord, OperationKind, StagehandStore, TabRecord } from "./store.js";

type ManagedTab = {
  record: TabRecord;
  page: Page;
  queue: Promise<unknown>;
};

export type OperationResponse = {
  ok: true;
  runId: string;
  tab: TabRecord;
  result: unknown;
  artifacts: Record<string, string>;
};

type OperationInput = Record<string, unknown>;

export class TabManager {
  private readonly tabs = new Map<string, ManagedTab>();

  constructor(
    private readonly config: AppConfig,
    private readonly store: StagehandStore,
    private readonly stagehand: Stagehand,
  ) {}

  async init(): Promise<void> {
    await this.stagehand.init();
    const activeTabs = this.store.listActiveTabs();

    for (const tab of activeTabs) {
      const page = await this.stagehand.context.newPage();
      if (tab.url) {
        await page.goto(tab.url, {
          waitUntil: "domcontentloaded",
          timeoutMs: this.config.navigationTimeoutMs,
        }).catch(() => null);
      }
      const hydrated = await this.refreshTabRecord(tab.id, page, tab.name);
      this.tabs.set(tab.id, {
        record: hydrated,
        page,
        queue: Promise.resolve(),
      });
    }
  }

  async close(): Promise<void> {
    await this.stagehand.close().catch(() => undefined);
  }

  listTabs(): TabRecord[] {
    return this.store.listTabs();
  }

  async createTab(input: { name?: string; url?: string }): Promise<TabRecord> {
    if (input.name) {
      const existing = this.store.getActiveTabsByName(input.name);
      if (existing.length > 0) {
        throw new HttpError(409, `Active tab name already exists: ${input.name}`);
      }
    }

    const now = new Date().toISOString();
    const id = createTabId();
    const page = await this.stagehand.context.newPage();
    const record: TabRecord = {
      id,
      name: input.name ?? null,
      url: null,
      title: null,
      status: "active",
      createdAt: now,
      updatedAt: now,
      lastUsedAt: null,
    };

    this.store.createTab(record);
    this.tabs.set(id, {
      record,
      page,
      queue: Promise.resolve(),
    });

    if (input.url) {
      const response = await this.goto(id, { url: input.url });
      return response.tab;
    }

    return record;
  }

  async getTab(tabRef: string): Promise<TabRecord> {
    return this.getManagedTab(tabRef).record;
  }

  async closeTab(tabRef: string): Promise<TabRecord> {
    const tab = this.getManagedTab(tabRef);
    await tab.page.close().catch(() => undefined);
    const now = new Date().toISOString();
    this.store.closeTab(tab.record.id, now);
    this.tabs.delete(tab.record.id);
    const closed = this.store.getTabById(tab.record.id);
    if (!closed) {
      throw new HttpError(500, "Closed tab record disappeared");
    }
    return closed;
  }

  goto(tabRef: string, input: { url: string }): Promise<OperationResponse> {
    if (!input.url) {
      throw new HttpError(400, "Missing url");
    }

    return this.runOperation(tabRef, "goto", input, async ({ page }) => {
      await page.goto(input.url, {
        waitUntil: "domcontentloaded",
        timeoutMs: this.config.navigationTimeoutMs,
      });
      return { navigated: true };
    });
  }

  act(tabRef: string, input: { instruction: string }): Promise<OperationResponse> {
    if (!input.instruction) {
      throw new HttpError(400, "Missing instruction");
    }

    return this.runOperation(tabRef, "act", input, async ({ page }) => {
      return this.stagehand.act(input.instruction, { page });
    });
  }

  observe(tabRef: string, input: { instruction?: string }): Promise<OperationResponse> {
    return this.runOperation(tabRef, "observe", input, async ({ page }) => {
      if (input.instruction) {
        return this.stagehand.observe(input.instruction, { page });
      }
      return this.stagehand.observe({ page });
    });
  }

  extract(tabRef: string, input: { instruction?: string }): Promise<OperationResponse> {
    return this.runOperation(tabRef, "extract", input, async ({ page }) => {
      if (input.instruction) {
        return this.stagehand.extract(input.instruction, { page });
      }
      return this.stagehand.extract({ page });
    });
  }

  screenshot(tabRef: string, input: { fullPage?: boolean }): Promise<OperationResponse> {
    return this.runOperation(tabRef, "screenshot", input, async () => {
      return { captured: true };
    }, {
      captureBefore: false,
      captureAfter: true,
      fullPage: input.fullPage ?? true,
    });
  }

  private runOperation(
    tabRef: string,
    operation: OperationKind,
    input: OperationInput,
    handler: (context: { page: Page; runDir: string; runId: string }) => Promise<unknown>,
    options: { captureBefore?: boolean; captureAfter?: boolean; fullPage?: boolean } = {},
  ): Promise<OperationResponse> {
    const tab = this.getManagedTab(tabRef);

    const run = tab.queue.then(async () => {
      const runId = createRunId();
      const runDir = path.join(this.config.runsDir, runId);
      await mkdir(runDir, { recursive: true });

      const startedAt = new Date().toISOString();
      this.store.createRun({
        id: runId,
        tabId: tab.record.id,
        operation,
        inputJson: JSON.stringify(input),
        outputJson: null,
        status: "running",
        error: null,
        createdAt: startedAt,
        finishedAt: null,
      });

      const artifactUrls: Record<string, string> = {};

      try {
        if (options.captureBefore ?? operation !== "screenshot") {
          artifactUrls.before = await this.captureArtifact(tab.record.id, runId, "before", tab.page, runDir, true);
        }

        const result = await handler({ page: tab.page, runDir, runId });

        if (options.captureAfter ?? true) {
          artifactUrls.after = await this.captureArtifact(
            tab.record.id,
            runId,
            operation === "screenshot" ? "screenshot" : "after",
            tab.page,
            runDir,
            options.fullPage ?? true,
          );
        }

        const refreshed = await this.refreshTabRecord(tab.record.id, tab.page, tab.record.name);
        tab.record = refreshed;

        const resultPath = path.join(runDir, "result.json");
        artifactUrls.result = await this.createArtifact(tab.record.id, runId, "result", resultPath, "application/json");

        const output = {
          ok: true,
          runId,
          tab: refreshed,
          result,
          artifacts: artifactUrls,
        } satisfies OperationResponse;

        await writeFile(resultPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");

        const finishedAt = new Date().toISOString();
        this.store.finishRun(runId, "completed", JSON.stringify(output), null, finishedAt);

        return {
          ...output,
          artifacts: artifactUrls,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.store.finishRun(runId, "failed", null, message, new Date().toISOString());
        throw error;
      }
    });

    tab.queue = run.catch(() => undefined);
    return run;
  }

  private getManagedTab(tabRef: string): ManagedTab {
    const byId = this.tabs.get(tabRef);
    if (byId) {
      return byId;
    }

    const matches = [...this.tabs.values()].filter((tab) => tab.record.name === tabRef);
    if (matches.length === 1) {
      return matches[0]!;
    }
    if (matches.length > 1) {
      throw new HttpError(409, `Tab name is not unique: ${tabRef}`);
    }

    throw new HttpError(404, `Tab not found: ${tabRef}`);
  }

  private async refreshTabRecord(id: string, page: Page, name: string | null): Promise<TabRecord> {
    const url = safePageUrl(page);
    const title = await page.title().catch(() => null);
    const now = new Date().toISOString();
    this.store.touchTab(id, url, title, now);
    const record = this.store.getTabById(id);
    if (!record) {
      throw new HttpError(500, `Tab record missing after refresh: ${id}`);
    }
    return {
      ...record,
      name,
    };
  }

  private async captureArtifact(
    tabId: string,
    runId: string,
    kind: string,
    page: Page,
    runDir: string,
    fullPage: boolean,
  ): Promise<string> {
    const fileName = `${kind}.png`;
    const filePath = path.join(runDir, fileName);
    await page.screenshot({ path: filePath, fullPage });
    return this.createArtifact(tabId, runId, kind, filePath, "image/png");
  }

  private async createArtifact(
    tabId: string,
    runId: string,
    kind: string,
    filePath: string,
    mimeType: string,
  ): Promise<string> {
    const artifact: ArtifactRecord = {
      id: `${runId}:${kind}`,
      runId,
      tabId,
      kind,
      path: filePath,
      mimeType,
      createdAt: new Date().toISOString(),
    };
    this.store.createArtifact(artifact);
    return `/artifacts/${encodeURIComponent(runId)}/${encodeURIComponent(path.basename(filePath))}`;
  }
}

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function createTabId(): string {
  return `tab_${crypto.randomUUID().replace(/-/g, "")}`;
}

function safePageUrl(page: Page): string | null {
  try {
    return page.url();
  } catch {
    return null;
  }
}
