// From the repo root: node src/lib/scrapingdog/smoke.mjs [--live]
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "vite";

const args = process.argv.slice(2);
if (args.length === 0) {
  const run = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "src/lib/scrapingdog"],
    { stdio: "inherit" });
  process.exitCode = run.status ?? 1;
} else if (args.length === 1 && args[0] === "--live") {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  if (!process.env.SCRAPINGDOG_API_KEY || process.env.ENABLE_LIVE_SCRAPING === "false") {
    throw new Error("Live verification requires Scrapingdog credentials and enabled scraping.");
  }
  const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: "custom" });
  try {
    const { fetchYouTubeData } = await server.ssrLoadModule("/src/lib/scrapingdog/youtube.ts");
    const { videos } = await fetchYouTubeData({ videoId: "SD6UZaCFM1o" });
    if (!videos[0]?.transcript.length) throw new Error("The provider returned no transcript segments.");
    console.log("Verified transcript segments:", videos[0].transcript.length);
  } finally {
    await server.close();
  }
} else {
  throw new Error("Usage: node src/lib/scrapingdog/smoke.mjs [--live]");
}
