// Supervisor + authenticated bridge for the Claudexor daemon (runs inside the agent-engine container).
// The daemon stays bound to 127.0.0.1 with its own bearer token (upstream contract, not patched). This process
//  1. spawns/restarts claudexord with a scrubbed environment (no provider API keys can leak in),
//  2. exposes /v2/* on the compose-private network, requiring ENGINE_GATEWAY_TOKEN, injecting the daemon token itself,
//  3. refuses credential/recovery/trust-mutation routes, so Personal OS clients can never read or alter raw secrets.
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { readFileSync, mkdirSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";

const env = process.env;
const GATEWAY_PORT = Number(env.GATEWAY_PORT ?? 7800), DAEMON_PORT = Number(env.CLAUDEXOR_CONTROL_PORT ?? 7799);
const CONFIG_DIR = env.CLAUDEXOR_CONFIG_DIR ?? `${env.HOME}/.claudexor/v3`;
const ENTRY = env.CLAUDEXORD_ENTRY ?? "/opt/claudexor/claudexord.bundle.cjs";
const TOKEN = env.ENGINE_GATEWAY_TOKEN ?? "";
if (TOKEN.length < 24) { console.error(JSON.stringify({ level: "fatal", msg: "ENGINE_GATEWAY_TOKEN missing or shorter than 24 chars" })); process.exit(2); }
const log = (level, msg, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }));

// Allow-list environment for the daemon: subscription-only execution means no *_API_KEY may be inherited.
const KEEP = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"];
const daemonEnv = Object.fromEntries(KEEP.filter((k) => env[k]).map((k) => [k, env[k]]));
Object.assign(daemonEnv, { CLAUDEXOR_CONFIG_DIR: CONFIG_DIR, CLAUDEXOR_CONTROL_PORT: String(DAEMON_PORT) });

mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 }); // the daemon requires the root to exist
let child = null, stopping = false, backoff = 1000, startedAt = 0;
function startDaemon() {
  startedAt = Date.now();
  child = spawn("node", [ENTRY], { env: daemonEnv, stdio: ["ignore", "pipe", "pipe"] });
  log("info", "daemon starting", { pid: child.pid, port: DAEMON_PORT });
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level: "daemon", msg: String(d).trimEnd().slice(0, 2000) }) + "\n"));
  child.on("exit", (code, sig) => {
    log(stopping ? "info" : "error", "daemon exited", { code, sig });
    child = null; if (stopping) return;
    backoff = Date.now() - startedAt > 60_000 ? 1000 : Math.min(backoff * 2, 30_000);
    setTimeout(startDaemon, backoff);
  });
}

let tokenCache = { v: "", at: 0 };
const daemonToken = () => {
  if (Date.now() - tokenCache.at < 3000 && tokenCache.v) return tokenCache.v;
  try { tokenCache = { v: readFileSync(`${CONFIG_DIR}/daemon/token`, "utf8").trim(), at: Date.now() }; } catch { tokenCache = { v: "", at: 0 }; }
  return tokenCache.v;
};
const authed = (h) => { const m = /^Bearer (.+)$/.exec(h ?? ""); if (!m) return false; const a = Buffer.from(m[1]), b = Buffer.from(TOKEN); return a.length === b.length && timingSafeEqual(a, b); };
// Routes that would expose or change credentials/trust/recovery state are never proxied.
const DENY = [/^\/v2\/secrets/, /^\/v2\/recovery\//, /^\/v2\/accounts-migration\//, /^\/v2\/trust$/, /^\/v2\/maintenance\/gc$/];
const denied = (method, path) => DENY.some((r) => r.test(path)) && !(path === "/v2/trust" && method === "GET");

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x"); const path = url.pathname;
  if (path === "/gateway/health") { // unauthenticated, minimal: used by the Docker healthcheck
    return probe().then((up) => { res.writeHead(up ? 200 : 503, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: up })); });
  }
  if (!authed(req.headers.authorization)) { res.writeHead(401, { "content-type": "application/json" }); return res.end('{"error":"unauthorized"}'); }
  if (!path.startsWith("/v2/") && path !== "/healthz") { res.writeHead(404); return res.end('{"error":"not found"}'); }
  if (denied(req.method ?? "GET", path)) { res.writeHead(403, { "content-type": "application/json" }); return res.end('{"error":"route not exposed by gateway"}'); }
  const dt = daemonToken(); if (!dt && path !== "/healthz") { res.writeHead(503, { "content-type": "application/json" }); return res.end('{"error":"daemon token not ready"}'); }
  const headers = { ...req.headers, host: `127.0.0.1:${DAEMON_PORT}`, authorization: `Bearer ${dt}` };
  delete headers.connection;
  const up = request({ host: "127.0.0.1", port: DAEMON_PORT, method: req.method, path: req.url, headers }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on("error", (e) => { if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "daemon unreachable", detail: e.code })); });
  req.on("aborted", () => up.destroy()); res.on("close", () => up.destroy()); // client gone => stop streaming; the run itself keeps going in the daemon
  req.pipe(up);
});
const probe = () => new Promise((ok) => { const r = request({ host: "127.0.0.1", port: DAEMON_PORT, path: "/healthz", timeout: 2000 }, (x) => { x.resume(); ok(x.statusCode === 200); }); r.on("error", () => ok(false)); r.on("timeout", () => { r.destroy(); ok(false); }); r.end(); });

startDaemon();
server.listen(GATEWAY_PORT, "0.0.0.0", () => log("info", "gateway listening", { port: GATEWAY_PORT }));
const shutdown = (sig) => { if (stopping) return; stopping = true; log("info", "shutting down", { sig }); server.close(); child?.kill("SIGTERM"); setTimeout(() => { child?.kill("SIGKILL"); process.exit(0); }, 20_000).unref(); child ? child.on("exit", () => process.exit(0)) : process.exit(0); };
process.on("SIGTERM", () => shutdown("SIGTERM")); process.on("SIGINT", () => shutdown("SIGINT"));
