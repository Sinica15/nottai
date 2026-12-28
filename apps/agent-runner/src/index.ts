import { ClaudeCliAdapter, MockAdapter, type AgentAdapter } from "@pos/agent-adapters";
import { type AgentEvent, RunAssignmentSchema, type RunAssignment } from "@pos/contracts";
import { mkdirSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const SERVER = process.env.SERVER_URL ?? "http://localhost:8787";
const TOKEN = process.env.RUNNER_TOKEN ?? "";
const NAME = process.env.RUNNER_NAME ?? hostname();
const DEFAULT_CWD = resolve((process.env.RUNNER_DEFAULT_CWD ?? "~/pos-scratch").replace(/^~/, homedir()));
if (!TOKEN || TOKEN.startsWith("change-me")) { console.error("Set RUNNER_TOKEN (see .env.example)."); process.exit(1); }

const runnerId = process.env.RUNNER_ID ?? `${NAME}-${randomUUID().slice(0, 8)}`;
// MCP + approvals are enabled only when a scoped MCP token is configured.
const MCP_TOKEN = process.env.MCP_TOKEN;
const mcp = MCP_TOKEN && !MCP_TOKEN.startsWith("change-me")
  ? { command: process.execPath, args: ["--import", import.meta.resolve("tsx/esm"), fileURLToPath(import.meta.resolve("@pos/mcp-server/server"))], env: { POS_URL: SERVER, POS_TOKEN: MCP_TOKEN } }
  : undefined;
const adapters: AgentAdapter[] = [
  new MockAdapter(),
  new ClaudeCliAdapter({
    allowedTools: (process.env.CLAUDE_ALLOWED_TOOLS ?? "Read,Glob,Grep").split(",").filter(Boolean),
    permissionMode: process.env.CLAUDE_PERMISSION_MODE || undefined,
    mcp,
  }),
];

const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(path: string, body: unknown, signal?: AbortSignal) {
  return fetch(SERVER + path, { method: "POST", headers, body: JSON.stringify(body), signal });
}

async function execute(adapter: AgentAdapter, a: RunAssignment) {
  // cwd: only the configured default root or an existing absolute path the user bound to the workspace.
  const cwd = a.cwd ? resolve(a.cwd) : DEFAULT_CWD;
  mkdirSync(cwd, { recursive: true });
  const abort = new AbortController();
  let seq = 0;
  let buffer: { seq: number; event: AgentEvent }[] = [];
  let cancelled = false;

  const flush = async () => {
    const batch = buffer; buffer = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await post(`/runner/runs/${a.runId}/events`, { events: batch });
        if (res.ok) {
          const { cancel } = (await res.json()) as { cancel: boolean };
          if (cancel && !cancelled) { cancelled = true; abort.abort(); }
          return;
        }
      } catch { /* retry */ }
      await sleep(500 * (attempt + 1));
    }
    console.error("could not deliver events for", a.runId);
  };
  // flush at most every 100ms; also acts as heartbeat/cancel poll every 5s when idle
  const timer = setInterval(() => void flush(), 100);
  const hb = setInterval(() => { if (!buffer.length) void flush(); }, 5_000);
  let terminal = false;
  try {
    for await (const event of adapter.run({ assignment: a, cwd, signal: abort.signal })) {
      if (event.type === "run_completed" || event.type === "run_failed") terminal = true;
      buffer.push({ seq: ++seq, event });
    }
    if (!terminal && !cancelled) buffer.push({ seq: ++seq, event: { type: "run_failed", message: "Adapter ended without a result." } });
  } catch (e: any) {
    buffer.push({ seq: ++seq, event: { type: "run_failed", message: String(e?.message ?? e) } });
  } finally {
    clearInterval(timer); clearInterval(hb);
  }
  await flush();
  if (cancelled) await post(`/runner/runs/${a.runId}/cancelled`, {});
}

async function main() {
  const ready: AgentAdapter[] = [];
  for (const ad of adapters) {
    const s = await ad.isAvailable();
    console.log(`[runner] ${ad.id}: ${s.ok ? "available" : "UNAVAILABLE — " + s.reason}${ad.capabilities().mock ? " (mock)" : ""}`);
    if (s.ok) ready.push(ad);
  }
  console.log(`[runner] MCP/approvals: ${mcp ? "on" : "off (set MCP_TOKEN)"}`);
  console.log(`[runner] ${runnerId} → ${SERVER}, default cwd ${DEFAULT_CWD}`);
  for (;;) {
    try {
      // Re-check availability each loop so `claude auth login` is picked up without restart.
      const live: AgentAdapter[] = [];
      for (const ad of adapters) if ((await ad.isAvailable()).ok) live.push(ad);
      const res = await post("/runner/claim", { runnerId, name: NAME, agents: live.map((a) => a.id) });
      if (res.status === 204) continue;
      if (!res.ok) { console.error("claim failed", res.status); await sleep(3000); continue; }
      const a = RunAssignmentSchema.parse(await res.json());
      const adapter = live.find((x) => x.id === a.agent);
      console.log(`[runner] run ${a.runId} (${a.agent})`);
      if (!adapter) { await post(`/runner/runs/${a.runId}/events`, { events: [{ seq: 1, event: { type: "run_failed", message: `agent ${a.agent} unavailable on this runner` } }] }); continue; }
      void execute(adapter, a).then(() => console.log(`[runner] run ${a.runId} done`));
    } catch (e: any) {
      console.error("[runner] server unreachable:", e?.cause?.code ?? e?.message);
      await sleep(3000);
    }
  }
}
void main();
