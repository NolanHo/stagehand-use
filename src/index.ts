import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  createRunId,
  ensureDataDirectories,
  parseBoolean,
  resolveAppConfig,
  type AppConfig,
} from "./config.js";
import { createStagehand } from "./stagehand.js";

type RunMode = "act" | "extract" | "observe";

type ParsedArgs = {
  mode?: string;
  url?: string;
  instruction?: string;
  headless?: string;
  help?: boolean;
};

type RuntimeConfig = {
  app: AppConfig;
  mode: RunMode;
  url: string;
  instruction?: string;
};

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    switch (arg) {
      case "--mode":
        parsed.mode = next;
        index += 1;
        break;
      case "--url":
        parsed.url = next;
        index += 1;
        break;
      case "--instruction":
        parsed.instruction = next;
        index += 1;
        break;
      case "--headless":
        parsed.headless = next;
        index += 1;
        break;
      case "--help":
      case "-h":
        parsed.help = true;
        break;
      default:
        break;
    }
  }

  return parsed;
}

function printHelp(): void {
  console.log(`Usage:
  pnpm run run -- --mode <act|extract|observe> --url <url> [--instruction <text>] [--headless true|false]

Examples:
  pnpm run run -- --mode extract --url https://example.com --instruction "总结页面内容"
  pnpm run run -- --mode act --url https://example.com --instruction "点击页面上的 More information 链接"
  pnpm run run -- --mode observe --url https://example.com --instruction "看看这个页面可以做什么"
`);
}

function resolveConfig(args: ParsedArgs): RuntimeConfig {
  const app = resolveAppConfig(args.headless);
  const mode = (args.mode ?? process.env.DEFAULT_MODE ?? "extract") as RunMode;
  if (!["act", "extract", "observe"].includes(mode)) {
    throw new Error(`Unsupported mode: ${mode}`);
  }

  const url = args.url ?? process.env.DEFAULT_URL;
  if (!url) {
    throw new Error("Missing target URL. Set DEFAULT_URL in .env or pass --url.");
  }

  const instruction = args.instruction ?? process.env.DEFAULT_INSTRUCTION ?? undefined;
  if ((mode === "act" || mode === "observe") && !instruction) {
    throw new Error(`Mode ${mode} requires an instruction. Pass --instruction or set DEFAULT_INSTRUCTION.`);
  }

  return {
    app: {
      ...app,
      headless: parseBoolean(args.headless ?? process.env.HEADLESS, app.headless),
    },
    mode,
    url,
    instruction,
  };
}

function sanitizeConfig(config: RuntimeConfig): Record<string, unknown> {
  return {
    mode: config.mode,
    url: config.url,
    instruction: config.instruction,
    model: config.app.model,
    baseURL: config.app.baseURL,
    chromeExecutablePath: config.app.chromeExecutablePath,
    headless: config.app.headless,
    navigationTimeoutMs: config.app.navigationTimeoutMs,
    verbose: config.app.verbose,
    dataRoot: config.app.dataRoot,
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const config = resolveConfig(args);
  await ensureDataDirectories(config.app);

  const runId = createRunId();
  const runDir = path.join(config.app.runsDir, runId);
  await mkdir(runDir, { recursive: true });

  const startedAt = new Date();
  const stagehand = createStagehand(config.app);

  try {
    await stagehand.init();

    const page = stagehand.context.pages()[0] ?? (await stagehand.context.newPage());
    await page.goto(config.url, {
      waitUntil: "domcontentloaded",
      timeoutMs: config.app.navigationTimeoutMs,
    });

    const beforeScreenshotPath = path.join(runDir, "before.png");
    const afterScreenshotPath = path.join(runDir, "after.png");
    await page.screenshot({ path: beforeScreenshotPath, fullPage: true });

    let result: unknown;
    if (config.mode === "act") {
      result = await stagehand.act(config.instruction!);
    } else if (config.mode === "observe") {
      result = await stagehand.observe(config.instruction!);
    } else if (config.instruction) {
      result = await stagehand.extract(config.instruction);
    } else {
      result = await stagehand.extract();
    }

    await page.screenshot({ path: afterScreenshotPath, fullPage: true });

    const endedAt = new Date();
    const payload = {
      runId,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationMs: endedAt.getTime() - startedAt.getTime(),
      config: sanitizeConfig(config),
      artifacts: {
        beforeScreenshotPath,
        afterScreenshotPath,
        runDir,
      },
      result,
      metrics: await stagehand.metrics,
      history: await stagehand.history,
    };

    const resultPath = path.join(runDir, "result.json");
    await writeFile(resultPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

    console.log(JSON.stringify({
      ok: true,
      runId,
      mode: config.mode,
      url: config.url,
      resultPath,
      beforeScreenshotPath,
      afterScreenshotPath,
    }, null, 2));
  } finally {
    await stagehand.close().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
