import { join } from "node:path";
import { buildApp } from "./app";
import { openDb } from "./db";

const apiToken = process.env.API_TOKEN;
const runnerToken = process.env.RUNNER_TOKEN;
if (!apiToken || !runnerToken || apiToken.startsWith("change-me") || runnerToken.startsWith("change-me")) {
  console.error("Set API_TOKEN and RUNNER_TOKEN (see .env.example). Refusing to start with default tokens.");
  process.exit(1);
}
const dataDir = process.env.DATA_DIR ?? "./data";
const { db } = openDb(join(dataDir, "personal-os.db"));
const app = buildApp(db, { apiToken, runnerToken, dataDir, mcpToken: process.env.MCP_TOKEN || undefined, mcpWrite: process.env.MCP_WRITE === "1", workspacesRoot: process.env.WORKSPACES_ROOT || undefined, researchTtlDays: process.env.RESEARCH_TTL_DAYS ? Number(process.env.RESEARCH_TTL_DAYS) : undefined, engine: process.env.ENGINE_URL && process.env.ENGINE_GATEWAY_TOKEN ? { url: process.env.ENGINE_URL, token: process.env.ENGINE_GATEWAY_TOKEN } : undefined });
const port = Number(process.env.PORT ?? 8787);
app.listen({ port, host: "0.0.0.0" }).catch((e) => { console.error(e); process.exit(1); });
