import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import dotenv from "dotenv";

dotenv.config();

const currentFile = fileURLToPath(import.meta.url);
export const projectRoot = path.resolve(path.dirname(currentFile), "..");
export const dataRoot = path.join(projectRoot, "data");

export type AppConfig = {
  projectRoot: string;
  dataRoot: string;
  browserProfileDir: string;
  downloadsDir: string;
  cacheDir: string;
  runsDir: string;
  databasePath: string;
  model: string;
  baseURL: string;
  apiKey: string;
  chromeExecutablePath?: string;
  headless: boolean;
  navigationTimeoutMs: number;
  verbose: 0 | 1 | 2;
  host: string;
  port: number;
};

export function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "y", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "n", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

export function parseInteger(
  value: string | undefined,
  fallback: number,
  min = Number.MIN_SAFE_INTEGER,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(parsed, min), max);
}

export function resolveAppConfig(headlessOverride?: string): AppConfig {
  const model = process.env.STAGEHAND_MODEL;
  const baseURL = process.env.STAGEHAND_BASE_URL;
  const apiKey = process.env.STAGEHAND_API_KEY;

  if (!model) {
    throw new Error("Missing STAGEHAND_MODEL in .env. Use provider/model format, e.g. openai/deepseek-v4-flash.");
  }
  if (model === "openai/your-model-name") {
    throw new Error("STAGEHAND_MODEL is still using the placeholder value. Update .env before running.");
  }
  if (!baseURL) {
    throw new Error("Missing STAGEHAND_BASE_URL in .env.");
  }
  if (!apiKey) {
    throw new Error("Missing STAGEHAND_API_KEY in .env. If your gateway ignores auth, use any non-empty string.");
  }

  return {
    projectRoot,
    dataRoot,
    browserProfileDir: path.join(dataRoot, "browser-profile"),
    downloadsDir: path.join(dataRoot, "downloads"),
    cacheDir: path.join(dataRoot, "cache"),
    runsDir: path.join(dataRoot, "runs"),
    databasePath: path.join(dataRoot, "stagehand.sqlite"),
    model,
    baseURL,
    apiKey,
    chromeExecutablePath: process.env.CHROME_EXECUTABLE_PATH || undefined,
    headless: parseBoolean(headlessOverride ?? process.env.HEADLESS, false),
    navigationTimeoutMs: parseInteger(process.env.NAVIGATION_TIMEOUT_MS, 30_000, 1_000),
    verbose: parseInteger(process.env.VERBOSE, 1, 0, 2) as 0 | 1 | 2,
    host: process.env.SERVER_HOST ?? "127.0.0.1",
    port: parseInteger(process.env.SERVER_PORT, 35791, 1, 65_535),
  };
}

export async function ensureDataDirectories(config: AppConfig): Promise<void> {
  await Promise.all([
    mkdir(config.dataRoot, { recursive: true }),
    mkdir(config.browserProfileDir, { recursive: true }),
    mkdir(config.downloadsDir, { recursive: true }),
    mkdir(config.cacheDir, { recursive: true }),
    mkdir(config.runsDir, { recursive: true }),
  ]);
}

export function createRunId(): string {
  const timestamp = new Date().toISOString().replace(/[.:]/g, "-");
  return `${timestamp}-${randomUUID().slice(0, 8)}`;
}
