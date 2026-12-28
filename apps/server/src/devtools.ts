import { execFile } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Db } from "./db";
import * as t from "./schema";

/**
 * Phase 7: file tree, preview, git and a one-shot command runner for a workspace's bound directory.
 * Everything is confined to WORKSPACES_ROOT (realpath-checked, so symlinks cannot escape).
 * Only the full client token may use these routes: MCP/runner/worker get 403 (a shell is remote code execution).
 */
export interface DevtoolsConfig { root?: string; execTimeoutMs?: number }

const MAX_FILE = 512 * 1024, MAX_OUT = 100 * 1024;
const SKIP = new Set([".git", "node_modules", ".DS_Store"]);

export function isInside(root: string, p: string): boolean {
  const r = relative(root, p);
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
}

/** Resolve a path under `base` (itself under root); throws on escape, including through symlinks. */
export function safeResolve(root: string, base: string, rel: string): string {
  const realRoot = realpathSync(root), realBase = realpathSync(base);
  if (!isInside(realRoot, realBase)) throw new Error("workspace directory is outside WORKSPACES_ROOT");
  const target = resolve(realBase, rel || ".");
  if (!isInside(realBase, target)) throw new Error("path escapes the workspace");
  if (existsSync(target) && !isInside(realBase, realpathSync(target))) throw new Error("path escapes the workspace (symlink)");
  return target;
}

const run = (cmd: string, args: string[], cwd: string, timeout: number, shell = false) =>
  new Promise<{ code: number; out: string; truncated: boolean; timedOut: boolean }>((res) => {
    const c = shell ? "/bin/sh" : cmd, a = shell ? ["-c", cmd] : args;
    execFile(c, a, { cwd, timeout, maxBuffer: 4 * MAX_OUT, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_PAGER: "cat" } }, (err, stdout, stderr) => {
      let out = stdout + (stderr ? (stdout ? "\n" : "") + stderr : "");
      const truncated = out.length > MAX_OUT; if (truncated) out = out.slice(0, MAX_OUT);
      const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
      res({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out, truncated, timedOut: !!e?.killed });
    });
  });

export function registerDevtools(app: FastifyInstance, db: Db, cfg: DevtoolsConfig) {
  const timeout = cfg.execTimeoutMs ?? 30_000;
  const guard = (req: any, reply: any, workspaceId: string): { dir: string } | null => {
    if (req.actor !== "client") { reply.code(403).send({ error: "only the user can use files/terminal" }); return null; }
    if (!cfg.root) { reply.code(409).send({ error: "WORKSPACES_ROOT is not configured on the server" }); return null; }
    const w = db.select().from(t.workspaces).where(eq(t.workspaces.id, workspaceId)).get();
    if (!w) { reply.code(404).send({ error: "not found" }); return null; }
    if (!w.directoryPath) { reply.code(409).send({ error: "workspace has no bound directory" }); return null; }
    try {
      if (!existsSync(w.directoryPath)) throw new Error("directory does not exist on the server");
      const real = realpathSync(w.directoryPath);
      if (!isInside(realpathSync(cfg.root), real)) throw new Error("directory is outside WORKSPACES_ROOT");
      return { dir: real };
    } catch (e: any) { reply.code(409).send({ error: e.message }); return null; }
  };
  const rel = (q: any) => String(q?.path ?? "");
  const fail = (reply: any, e: any) => reply.code(400).send({ error: e.message });
  const git = (dir: string, args: string[]) => run("git", ["-c", "core.quotepath=off", ...args], dir, timeout);

  app.get<{ Params: { id: string }; Querystring: { path?: string } }>("/api/workspaces/:id/fs/tree", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    try {
      const p = safeResolve(cfg.root!, g.dir, rel(req.query));
      if (!statSync(p).isDirectory()) return reply.code(400).send({ error: "not a directory" });
      return readdirSync(p, { withFileTypes: true }).filter((d) => !SKIP.has(d.name))
        .map((d) => ({ name: d.name, path: relative(g.dir, join(p, d.name)).split(sep).join("/"), dir: d.isDirectory(), size: d.isFile() ? statSync(join(p, d.name)).size : 0 }))
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
    } catch (e) { return fail(reply, e); }
  });

  app.get<{ Params: { id: string }; Querystring: { path?: string } }>("/api/workspaces/:id/fs/file", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    try {
      const p = safeResolve(cfg.root!, g.dir, rel(req.query));
      const st = statSync(p); if (!st.isFile()) return reply.code(400).send({ error: "not a file" });
      if (st.size > MAX_FILE) return { path: rel(req.query), size: st.size, binary: false, tooLarge: true, content: "" };
      const buf = readFileSync(p);
      const binary = buf.subarray(0, 8000).includes(0);
      return { path: rel(req.query), size: st.size, binary, tooLarge: false, content: binary ? "" : buf.toString("utf8") };
    } catch (e) { return fail(reply, e); }
  });

  app.get<{ Params: { id: string } }>("/api/workspaces/:id/git/status", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    const inside = await git(g.dir, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.code !== 0) return { repo: false, branch: null, files: [] };
    const r = await git(g.dir, ["status", "--porcelain=v1", "-b", "-uall"]);
    const lines = r.out.split("\n").filter(Boolean);
    const branch = lines[0]?.startsWith("## ") ? lines.shift()!.slice(3) : null;
    return { repo: true, branch, files: lines.map((l) => ({ status: l.slice(0, 2).trim() || "?", path: l.slice(3) })) };
  });

  app.get<{ Params: { id: string }; Querystring: { path?: string } }>("/api/workspaces/:id/git/diff", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    try {
      const p = rel(req.query); if (p) safeResolve(cfg.root!, g.dir, p);
      const tracked = await git(g.dir, ["diff", "HEAD", "--no-color", ...(p ? ["--", p] : [])]);
      let out = tracked.code === 0 ? tracked.out : (await git(g.dir, ["diff", "--no-color", ...(p ? ["--", p] : [])])).out; // no commits yet
      if (p && !out.trim()) { // untracked file: show as all-added
        const u = await git(g.dir, ["diff", "--no-color", "--no-index", "--", "/dev/null", p]);
        out = u.out;
      }
      return { diff: out, truncated: tracked.truncated };
    } catch (e) { return fail(reply, e); }
  });

  app.get<{ Params: { id: string } }>("/api/workspaces/:id/git/log", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    const r = await git(g.dir, ["log", "-n", "30", "--format=%h%x09%an%x09%at%x09%s"]);
    if (r.code !== 0) return [];
    return r.out.split("\n").filter(Boolean).map((l) => { const [hash, author, at, ...s] = l.split("\t"); return { hash, author, at: Number(at) * 1000, subject: s.join("\t") }; });
  });

  app.post<{ Params: { id: string } }>("/api/workspaces/:id/git/init", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    const r = await git(g.dir, ["init"]); return reply.code(r.code ? 500 : 200).send({ ok: !r.code, output: r.out });
  });

  app.post<{ Params: { id: string }; Body: { message?: string } }>("/api/workspaces/:id/git/commit", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    const msg = (req.body?.message ?? "").trim(); if (!msg) return reply.code(400).send({ error: "message required" });
    await git(g.dir, ["add", "-A"]);
    const r = await git(g.dir, ["-c", "user.name=Personal OS", "-c", "user.email=personal-os@localhost", "commit", "-m", msg]);
    return reply.code(r.code ? 409 : 200).send({ ok: !r.code, output: r.out });
  });

  // One-shot command runner (NOT an interactive PTY). cwd is the workspace directory; time and output are capped.
  app.post<{ Params: { id: string }; Body: { command?: string } }>("/api/workspaces/:id/exec", async (req, reply) => {
    const g = guard(req, reply, req.params.id); if (!g) return;
    const command = (req.body?.command ?? "").trim(); if (!command) return reply.code(400).send({ error: "command required" });
    const r = await run(command, [], g.dir, timeout, true);
    return { command, exitCode: r.code, output: r.out, truncated: r.truncated, timedOut: r.timedOut };
  });
}
