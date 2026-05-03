import OpenAI from "openai";
import { CustomOpenAIClient, Stagehand } from "@browserbasehq/stagehand";

import type { AppConfig } from "./config.js";

export function createStagehand(config: AppConfig): Stagehand {
  const upstreamModelName = config.model.startsWith("openai/")
    ? config.model.slice("openai/".length)
    : config.model;

  const llmClient = new CustomOpenAIClient({
    modelName: upstreamModelName,
    client: new OpenAI({
      baseURL: config.baseURL,
      apiKey: config.apiKey,
    }),
  });

  return new Stagehand({
    env: "LOCAL",
    disableAPI: true,
    verbose: config.verbose,
    selfHeal: true,
    waitForCaptchaSolves: true,
    cacheDir: config.cacheDir,
    llmClient,
    localBrowserLaunchOptions: {
      args: [
        "--ozone-platform=wayland",
        "--disable-gpu",
        "--disable-software-rasterizer",
      ],
      executablePath: config.chromeExecutablePath,
      userDataDir: config.browserProfileDir,
      preserveUserDataDir: true,
      downloadsPath: config.downloadsDir,
      acceptDownloads: true,
      headless: config.headless,
      viewport: {
        width: 1440,
        height: 960,
      },
    },
    model: config.model,
  });
}
