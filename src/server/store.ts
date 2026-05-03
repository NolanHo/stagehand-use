import { DatabaseSync } from "node:sqlite";

export type TabStatus = "active" | "closed";
export type RunStatus = "running" | "completed" | "failed";
export type OperationKind = "goto" | "act" | "observe" | "extract" | "screenshot";

export type TabRecord = {
  id: string;
  name: string | null;
  url: string | null;
  title: string | null;
  status: TabStatus;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
};

export type RunRecord = {
  id: string;
  tabId: string;
  operation: OperationKind;
  inputJson: string;
  outputJson: string | null;
  status: RunStatus;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type ArtifactRecord = {
  id: string;
  runId: string;
  tabId: string;
  kind: string;
  path: string;
  mimeType: string;
  createdAt: string;
};

type TabRow = {
  id: string;
  name: string | null;
  url: string | null;
  title: string | null;
  status: TabStatus;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
};

type RunRow = {
  id: string;
  tab_id: string;
  operation: OperationKind;
  input_json: string;
  output_json: string | null;
  status: RunStatus;
  error: string | null;
  created_at: string;
  finished_at: string | null;
};

type ArtifactRow = {
  id: string;
  run_id: string;
  tab_id: string;
  kind: string;
  path: string;
  mime_type: string;
  created_at: string;
};

export class StagehandStore {
  private readonly database: DatabaseSync;

  constructor(databasePath: string) {
    this.database = new DatabaseSync(databasePath);
    this.database.exec("PRAGMA journal_mode = WAL");
    this.database.exec("PRAGMA foreign_keys = ON");
  }

  migrate(): void {
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS tabs (
        id TEXT PRIMARY KEY,
        name TEXT,
        url TEXT,
        title TEXT,
        status TEXT NOT NULL CHECK (status IN ('active', 'closed')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_used_at TEXT
      );

      CREATE UNIQUE INDEX IF NOT EXISTS tabs_active_name_unique
        ON tabs(name)
        WHERE status = 'active' AND name IS NOT NULL;

      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        tab_id TEXT NOT NULL REFERENCES tabs(id),
        operation TEXT NOT NULL,
        input_json TEXT NOT NULL,
        output_json TEXT,
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
        error TEXT,
        created_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS runs_tab_id_created_at_idx
        ON runs(tab_id, created_at);

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES runs(id),
        tab_id TEXT NOT NULL REFERENCES tabs(id),
        kind TEXT NOT NULL,
        path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS artifacts_run_id_idx
        ON artifacts(run_id);
    `);
  }

  close(): void {
    this.database.close();
  }

  createTab(tab: TabRecord): void {
    this.database.prepare(`
      INSERT INTO tabs (id, name, url, title, status, created_at, updated_at, last_used_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(tab.id, tab.name, tab.url, tab.title, tab.status, tab.createdAt, tab.updatedAt, tab.lastUsedAt);
  }

  listTabs(): TabRecord[] {
    const rows = this.database.prepare(`
      SELECT * FROM tabs
      ORDER BY status ASC, COALESCE(last_used_at, updated_at) DESC
    `).all() as TabRow[];
    return rows.map(mapTab);
  }

  listActiveTabs(): TabRecord[] {
    const rows = this.database.prepare(`
      SELECT * FROM tabs
      WHERE status = 'active'
      ORDER BY created_at ASC
    `).all() as TabRow[];
    return rows.map(mapTab);
  }

  getTabById(id: string): TabRecord | null {
    const row = this.database.prepare("SELECT * FROM tabs WHERE id = ?").get(id) as TabRow | undefined;
    return row ? mapTab(row) : null;
  }

  getActiveTabsByName(name: string): TabRecord[] {
    const rows = this.database.prepare(`
      SELECT * FROM tabs
      WHERE status = 'active' AND name = ?
      ORDER BY created_at ASC
    `).all(name) as TabRow[];
    return rows.map(mapTab);
  }

  touchTab(id: string, url: string | null, title: string | null, now: string): void {
    this.database.prepare(`
      UPDATE tabs
      SET url = ?, title = ?, updated_at = ?, last_used_at = ?
      WHERE id = ?
    `).run(url, title, now, now, id);
  }

  closeTab(id: string, now: string): void {
    this.database.prepare(`
      UPDATE tabs
      SET status = 'closed', updated_at = ?
      WHERE id = ?
    `).run(now, id);
  }

  createRun(run: RunRecord): void {
    this.database.prepare(`
      INSERT INTO runs (id, tab_id, operation, input_json, output_json, status, error, created_at, finished_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      run.id,
      run.tabId,
      run.operation,
      run.inputJson,
      run.outputJson,
      run.status,
      run.error,
      run.createdAt,
      run.finishedAt,
    );
  }

  finishRun(id: string, status: RunStatus, outputJson: string | null, error: string | null, finishedAt: string): void {
    this.database.prepare(`
      UPDATE runs
      SET status = ?, output_json = ?, error = ?, finished_at = ?
      WHERE id = ?
    `).run(status, outputJson, error, finishedAt, id);
  }

  getRun(id: string): RunRecord | null {
    const row = this.database.prepare("SELECT * FROM runs WHERE id = ?").get(id) as RunRow | undefined;
    return row ? mapRun(row) : null;
  }

  createArtifact(artifact: ArtifactRecord): void {
    this.database.prepare(`
      INSERT INTO artifacts (id, run_id, tab_id, kind, path, mime_type, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      artifact.id,
      artifact.runId,
      artifact.tabId,
      artifact.kind,
      artifact.path,
      artifact.mimeType,
      artifact.createdAt,
    );
  }

  listArtifactsForRun(runId: string): ArtifactRecord[] {
    const rows = this.database.prepare(`
      SELECT * FROM artifacts
      WHERE run_id = ?
      ORDER BY created_at ASC
    `).all(runId) as ArtifactRow[];
    return rows.map(mapArtifact);
  }
}

function mapTab(row: TabRow): TabRecord {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
  };
}

function mapRun(row: RunRow): RunRecord {
  return {
    id: row.id,
    tabId: row.tab_id,
    operation: row.operation,
    inputJson: row.input_json,
    outputJson: row.output_json,
    status: row.status,
    error: row.error,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function mapArtifact(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    runId: row.run_id,
    tabId: row.tab_id,
    kind: row.kind,
    path: row.path,
    mimeType: row.mime_type,
    createdAt: row.created_at,
  };
}
