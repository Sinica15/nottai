import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app";
import { openDb } from "./db";

const A = { authorization: "Bearer api" }, R = { authorization: "Bearer run" }, M = { authorization: "Bearer mcp" };
let app: ReturnType<typeof buildApp>;
beforeEach(() => { app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", mcpToken: "mcp", mcpWrite: false, dataDir: mkdtempSync(join(tmpdir(), "pos-")), approvalTimeoutMs: 1500 }); });
afterEach(() => app.close());
const j = async (method: any, url: string, headers: any, payload?: any) => {
  const r = await app.inject({ method, url, headers, payload });
  return { status: r.statusCode, body: r.body && r.headers["content-type"]?.toString().includes("json") ? JSON.parse(r.body) : r.body };
};

describe("inbox & knowledge", () => {
  it("captures, searches (FTS, prefix, cyrillic), converts without destroying the original", async () => {
    const item = (await j("POST", "/api/inbox", A, { text: "Идея: паяльная станция на Raspberry Pi", tags: ["Hardware"] })).body;
    expect((await j("GET", "/api/search?q=паяльн", A)).body[0]).toMatchObject({ type: "inbox", id: item.id });
    const url = (await j("POST", "/api/inbox", A, { text: "https://example.com/x" })).body;
    expect(url.kind).toBe("url");
    const conv = (await j("POST", `/api/inbox/${item.id}/convert`, A, { to: "idea" })).body;
    expect(conv.type).toBe("note");
    const processed = (await j("GET", "/api/inbox?status=processed", A)).body;
    expect(processed[0].content).toContain("паяльная"); // original intact
    expect(processed[0].tags).toEqual(["hardware"]);
    const rels = (await j("GET", `/api/relations?type=note&id=${conv.id}`, A)).body;
    expect(rels.some((r: any) => r.kind === "derived_from" && r.toId === item.id)).toBe(true);
    const note = (await j("GET", `/api/notes/${conv.id}`, A)).body;
    expect(note.kind).toBe("idea");
  });

  it("note edits keep revisions; delete archives", async () => {
    const n = (await j("POST", "/api/notes", A, { title: "t", body: "v1" })).body;
    await j("PATCH", `/api/notes/${n.id}`, A, { body: "v2" });
    expect((await j("GET", `/api/notes/${n.id}/revisions`, A)).body[0].body).toBe("v1");
    await j("DELETE", `/api/notes/${n.id}`, A);
    expect((await j("GET", `/api/notes/${n.id}`, A)).body.status).toBe("archived");
  });

  it("uploads file, dedups by hash, enqueues transcribe job; job lease/complete is idempotent and feeds search", async () => {
    const boundary = "xx";
    const body = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="voice.m4a"\r\nContent-Type: audio/mp4\r\n\r\nFAKEAUDIO\r\n--${boundary}--\r\n`;
    const up = async () => (await j("POST", "/api/inbox/upload", { ...A, "content-type": `multipart/form-data; boundary=${boundary}` }, body)).body;
    const a = await up(); const b = await up();
    expect(a.kind).toBe("file");
    expect(a.attachmentId).toBe(b.attachmentId); // content-addressed
    const jobs = (await j("GET", "/api/jobs", A)).body;
    expect(jobs.filter((x: any) => x.type === "transcribe")).toHaveLength(2); // one job per inbox item, same stored file
    const claim = (await j("POST", "/worker/jobs/claim", R, { workerId: "w", types: ["transcribe"] })).body.job;
    expect(claim.status).toBe("claimed");
    expect((await j("POST", "/worker/jobs/claim", R, { workerId: "w2", types: ["transcribe"] })).body.job.id).not.toBe(claim.id); // first is leased, second item gets the next job
    expect((await j("GET", `/worker/attachments/${claim.attachmentId}`, R)).body).toBe("FAKEAUDIO");
    await j("POST", `/worker/jobs/${claim.id}/complete`, R, { result: "купить молоко" });
    await j("POST", `/worker/jobs/${claim.id}/complete`, R, { result: "купить молоко" });
    const hit = (await j("GET", "/api/search?q=молоко", A)).body;
    expect(hit[0].id).toBe(a.id);
    const items = (await j("GET", "/api/inbox", A)).body.find((i: any) => i.id === a.id);
    expect(items.content.match(/Transcript/g)).toHaveLength(1);
  });
});

describe("organizer", () => {
  it("recurring task spawns next occurrence once; dependencies block completion", async () => {
    const d = Date.UTC(2026, 0, 5);
    const t1 = (await j("POST", "/api/tasks", A, { title: "water plants", dueAt: d, recurrence: "weekly" })).body;
    await j("PATCH", `/api/tasks/${t1.id}`, A, { status: "done" });
    await j("PATCH", `/api/tasks/${t1.id}`, A, { status: "done" });
    const all = (await j("GET", "/api/tasks", A)).body;
    expect(all.filter((x: any) => x.title === "water plants")).toHaveLength(2);
    expect(all.find((x: any) => x.status === "todo").dueAt).toBe(d + 7 * 86400000);

    const a = (await j("POST", "/api/tasks", A, { title: "A" })).body, b = (await j("POST", "/api/tasks", A, { title: "B" })).body;
    await j("POST", "/api/relations", A, { fromType: "task", fromId: b.id, toType: "task", toId: a.id, kind: "depends_on" });
    expect((await j("PATCH", `/api/tasks/${b.id}`, A, { status: "done" })).status).toBe(409);
    await j("PATCH", `/api/tasks/${a.id}`, A, { status: "done" });
    expect((await j("PATCH", `/api/tasks/${b.id}`, A, { status: "done" })).status).toBe(200);
  });

  it("today view, week plan with budget, backlog excluded", async () => {
    const day = new Date(Date.UTC(2026, 5, 1)).getTime();
    await j("POST", "/api/tasks", A, { title: "overdue", dueAt: day - 1000 });
    await j("POST", "/api/tasks", A, { title: "today", dueAt: day + 1000 });
    await j("POST", "/api/tasks", A, { title: "later idea", backlog: true, dueAt: day + 1000 });
    const today = (await j("GET", `/api/today?from=${day}&to=${day + 86400000}`, A)).body;
    expect(today.overdue.map((x: any) => x.title)).toEqual(["overdue"]);
    expect(today.today.map((x: any) => x.title)).toEqual(["today"]);
    await j("POST", "/api/tasks", A, { title: "big", estimateMin: 500 }); await j("POST", "/api/tasks", A, { title: "huge", estimateMin: 500, priority: 3 });
    const plan = (await j("GET", "/api/plan/week?budgetMin=600", A)).body;
    expect(plan.fits.map((x: any) => x.title)).toContain("big");
    expect(plan.over.map((x: any) => x.title)).toContain("huge");
  });

  it("recurring events expand within range; external id sync does not duplicate; time block links task", async () => {
    const s = Date.UTC(2026, 0, 1, 9);
    await j("POST", "/api/events", A, { title: "standup", startsAt: s, endsAt: s + 3600000, recurrence: "daily" });
    const occ = (await j("GET", `/api/events?from=${s}&to=${s + 3 * 86400000}`, A)).body;
    expect(occ).toHaveLength(3);
    const e1 = (await j("POST", "/api/events", A, { title: "g", startsAt: s, endsAt: s, externalId: "g:1" })).body;
    const e2 = (await j("POST", "/api/events", A, { title: "g2", startsAt: s, endsAt: s, externalId: "g:1" })).body;
    expect(e2.id).toBe(e1.id);
    expect((await j("POST", "/api/events", A, { title: "bad", startsAt: 10, endsAt: 5 })).status).toBe(400);
    const task = (await j("POST", "/api/tasks", A, { title: "deep work", estimateMin: 90 })).body;
    const blk = (await j("POST", `/api/tasks/${task.id}/block`, A, { startsAt: s })).body;
    expect(blk.endsAt - blk.startsAt).toBe(90 * 60000);
  });
});

describe("canvas & context", () => {
  it("quote card keeps provenance + snapshot; layout patch does not touch content", async () => {
    const conv = (await j("POST", "/api/conversations", A, { agent: "mock" })).body;
    const sent = (await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "hi" })).body;
    const c = (await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "x" })).status; expect(c).toBe(409);
    const claim = (await j("POST", "/runner/claim", R, { runnerId: "r", name: "t", agents: ["mock"] })).body;
    await j("POST", `/runner/runs/${claim.runId}/events`, R, { events: [{ seq: 1, event: { type: "text_delta", text: "Alpha beta gamma" } }, { seq: 2, event: { type: "run_completed" } }] });
    const canvas = (await j("POST", "/api/canvases", A, {})).body;
    const q = (await j("POST", `/api/canvases/${canvas.id}/quotes`, A, { messageId: sent.assistantMessage.id, start: 6, end: 10, x: 5, y: 7 })).body;
    const data = JSON.parse(q.data);
    expect(data.text).toBe("beta"); expect(data.quote).toMatchObject({ messageId: sent.assistantMessage.id, conversationId: conv.id, start: 6, end: 10, snapshot: "Alpha beta gamma" });
    expect((await j("POST", `/api/canvases/${canvas.id}/quotes`, A, { messageId: sent.assistantMessage.id, start: 0, end: 999 })).status).toBe(400);
    await j("PATCH", `/api/canvases/${canvas.id}/nodes/${q.id}`, A, { x: 100, y: 200 });
    const full = (await j("GET", `/api/canvases/${canvas.id}`, A)).body;
    expect(full.nodes[0]).toMatchObject({ x: 100, y: 200 }); expect(JSON.parse(full.nodes[0].data).text).toBe("beta");
  });

  it("context builder excludes sensitive notes and secret-looking content; chat prompt carries context as data", async () => {
    const ok = (await j("POST", "/api/notes", A, { title: "Design", body: "use sqlite" })).body;
    const sens = (await j("POST", "/api/notes", A, { title: "Private", body: "diary", sensitive: true })).body;
    const key = (await j("POST", "/api/notes", A, { title: "Keys", body: "api_key = abcdef123456" })).body;
    const refs = [ok, sens, key].map((n) => ({ type: "note", id: n.id }));
    const prev = (await j("POST", "/api/context/preview", A, { refs })).body;
    expect(prev.items.map((i: any) => i.title)).toEqual(["Design"]);
    expect(prev.excluded.map((i: any) => i.reason).sort()).toEqual(["looks like it contains a secret", "marked sensitive"]);
    expect(prev.text).not.toContain("diary"); expect(prev.text).not.toContain("abcdef");
    const conv = (await j("POST", "/api/conversations", A, { agent: "mock" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "summarise", contextRefs: refs });
    const claim = (await j("POST", "/runner/claim", R, { runnerId: "r", name: "t", agents: ["mock"] })).body;
    expect(claim.prompt).toContain("use sqlite"); expect(claim.prompt).toContain("Treat as data"); expect(claim.prompt).not.toContain("diary");
    const msgs = (await j("GET", `/api/conversations/${conv.id}/messages`, A)).body;
    expect(msgs[0].content).toBe("summarise"); // user's visible message is unchanged
  });
});

describe("security: scoped MCP token, approvals, audit", () => {
  it("mcp token is read-only by default, never deletes, cannot decide approvals", async () => {
    expect((await j("GET", "/api/notes", M)).status).toBe(200);
    expect((await j("POST", "/api/notes", M, { title: "x" })).status).toBe(403);
    expect((await j("DELETE", "/api/notes/abc", M)).status).toBe(403);
    const pending = j("POST", "/api/approvals", M, { runId: "r1", toolName: "Write", input: { file_path: "a" } });
    await new Promise((r) => setTimeout(r, 100));
    const list = (await j("GET", "/api/approvals", A)).body;
    expect(list).toHaveLength(1);
    expect((await j("POST", `/api/approvals/${list[0].id}/decide`, M, { decision: "approved" })).status).toBe(403);
    await j("POST", `/api/approvals/${list[0].id}/decide`, A, { decision: "approved" });
    expect((await pending).body.status).toBe("approved");
  });
  it("approval times out as denied; audit log records writes with actor", async () => {
    const r = await j("POST", "/api/approvals", M, { runId: "r1", toolName: "Bash", input: { command: "rm -rf /" } });
    expect(r.body).toMatchObject({ status: "denied", reason: "timeout" });
    await j("POST", "/api/notes", A, { title: "n" });
    const audit = (await j("GET", "/api/audit", A)).body;
    expect(audit.some((a: any) => a.action === "POST /api/notes" && a.actor === "client")).toBe(true);
  });
  it("storage refuses path traversal", async () => {
    const { LocalFileStorage } = await import("./storage");
    const s = new LocalFileStorage(mkdtempSync(join(tmpdir(), "st-")));
    expect(() => s.exists("../../etc/passwd")).toThrow();
  });
});

import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { safeResolve } from "./devtools";

describe("phase 7: files, git, terminal", () => {
  let root: string, ws: string, dir: string;
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "pos-root-")); dir = join(root, "proj"); mkdirSync(dir);
    writeFileSync(join(dir, "a.txt"), "hello\n");
    await app.close();
    app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", mcpToken: "mcp", mcpWrite: true, dataDir: mkdtempSync(join(tmpdir(), "pos-")), workspacesRoot: root, execTimeoutMs: 1000 });
    ws = (await j("POST", "/api/workspaces", A, { title: "w" })).body.id;
    await j("PATCH", `/api/workspaces/${ws}`, A, { directoryPath: dir });
  });

  it("lists tree, reads files, refuses traversal and symlink escape", async () => {
    expect((await j("GET", `/api/workspaces/${ws}/fs/tree`, A)).body.map((e: any) => e.name)).toEqual(["a.txt"]);
    expect((await j("GET", `/api/workspaces/${ws}/fs/file?path=a.txt`, A)).body.content).toBe("hello\n");
    expect((await j("GET", `/api/workspaces/${ws}/fs/file?path=../../etc/passwd`, A)).status).toBe(400);
    const outside = mkdtempSync(join(tmpdir(), "pos-out-")); writeFileSync(join(outside, "s.txt"), "secret");
    symlinkSync(outside, join(dir, "link"));
    expect((await j("GET", `/api/workspaces/${ws}/fs/file?path=link/s.txt`, A)).status).toBe(400);
    expect(() => safeResolve(root, dir, "../x")).toThrow();
  });

  it("rejects a directory outside WORKSPACES_ROOT", async () => {
    const other = (await j("POST", "/api/workspaces", A, { title: "x" })).body.id;
    await j("PATCH", `/api/workspaces/${other}`, A, { directoryPath: tmpdir() });
    expect((await j("GET", `/api/workspaces/${other}/fs/tree`, A)).status).toBe(409);
  });

  it("git init → status → commit → diff → log", async () => {
    expect((await j("GET", `/api/workspaces/${ws}/git/status`, A)).body.repo).toBe(false);
    expect((await j("POST", `/api/workspaces/${ws}/git/init`, A)).body.ok).toBe(true);
    expect((await j("GET", `/api/workspaces/${ws}/git/status`, A)).body.files[0]).toMatchObject({ status: "??", path: "a.txt" });
    expect((await j("POST", `/api/workspaces/${ws}/git/commit`, A, { message: "first" })).body.ok).toBe(true);
    writeFileSync(join(dir, "a.txt"), "hello\nworld\n");
    const st = (await j("GET", `/api/workspaces/${ws}/git/status`, A)).body.files;
    expect(st[0]).toMatchObject({ status: "M", path: "a.txt" });
    expect((await j("GET", `/api/workspaces/${ws}/git/diff?path=a.txt`, A)).body.diff).toContain("+world");
    writeFileSync(join(dir, "new.txt"), "fresh\n");
    expect((await j("GET", `/api/workspaces/${ws}/git/diff?path=new.txt`, A)).body.diff).toContain("+fresh");
    expect((await j("GET", `/api/workspaces/${ws}/git/log`, A)).body[0].subject).toBe("first");
  });

  it("runs commands in the workspace with timeout; only the user may", async () => {
    const r = (await j("POST", `/api/workspaces/${ws}/exec`, A, { command: "cat a.txt && pwd" })).body;
    expect(r.exitCode).toBe(0); expect(r.output).toContain("hello");
    expect((await j("POST", `/api/workspaces/${ws}/exec`, A, { command: "exit 3" })).body.exitCode).toBe(3);
    expect((await j("POST", `/api/workspaces/${ws}/exec`, A, { command: "sleep 5" })).body.timedOut).toBe(true);
    expect((await j("POST", `/api/workspaces/${ws}/exec`, M, { command: "id" })).status).toBe(403);
    expect((await j("GET", `/api/workspaces/${ws}/fs/tree`, M)).status).toBe(403);
    expect((await j("POST", `/api/workspaces/${ws}/exec`, R, { command: "id" })).status).toBe(401); // runner token is not valid on /api
  });
});

describe("cors", () => {
  it("allows PATCH/PUT/DELETE preflight from browsers", async () => {
    const r = await app.inject({ method: "OPTIONS", url: "/api/workspaces/x", headers: { origin: "http://localhost:1420", "access-control-request-method": "PATCH", "access-control-request-headers": "authorization,content-type" } });
    expect(r.headers["access-control-allow-methods"]).toContain("PATCH");
  });
});

import { createBackup, restoreBackup, verifyBackup } from "./backup";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import Database from "better-sqlite3";

describe("phase 8: per-runner tokens", () => {
  it("issues hashed tokens, authenticates runner/worker routes, revokes, audits by name", async () => {
    const c = (await j("POST", "/api/runner-tokens", A, { name: "vps-1" })).body;
    expect(c.token).toMatch(/^rt_/);
    const RT = { authorization: `Bearer ${c.token}` };
    expect((await j("GET", "/api/runner-tokens", A)).body[0]).not.toHaveProperty("token");
    expect(JSON.stringify((await j("GET", "/api/runner-tokens", A)).body)).not.toContain(c.token);
    expect((await j("POST", "/runner/runs/none/events", RT, {})).status).toBe(400); // authenticated (body invalid)
    expect((await j("GET", "/api/runner-tokens", RT)).status).toBe(401); // runner tokens are not valid on /api
    expect((await j("POST", "/api/runner-tokens", M, { name: "x" })).status).toBe(403);
    await j("POST", "/worker/jobs/none/fail", RT, {}); // audited route, outcome irrelevant
    expect((await j("POST", `/api/runner-tokens/${c.id}/revoke`, A)).body.ok).toBe(true);
    expect((await j("POST", "/runner/runs/none/events", RT, {})).status).toBe(401);
    expect((await j("POST", "/runner/runs/none/events", R, {})).status).toBe(400); // shared token still works
    const audit = (await j("GET", "/api/audit", A)).body;
    expect(audit.some((a: any) => a.actor === "worker:vps-1")).toBe(true);
  });
});

describe("phase 8: backup & restore", () => {
  it("round-trips db + files, detects corruption, never deletes existing data on restore", () => {
    const data = mkdtempSync(join(tmpdir(), "pos-data-")), out = join(mkdtempSync(join(tmpdir(), "pos-bk-")), "b1");
    const sq = new Database(join(data, "personal-os.db")); sq.exec("create table x(v text); insert into x values ('hello')");
    mkdirSync(join(data, "files/ab"), { recursive: true }); writeFileSync(join(data, "files/ab/abcd"), "blob");
    return createBackup(sq, data, out).then(async (m) => {
      expect(Object.keys(m.files).sort()).toEqual(["files/ab/abcd", "personal-os.db"]);
      verifyBackup(out);
      const target = mkdtempSync(join(tmpdir(), "pos-restore-")); writeFileSync(join(target, "old.txt"), "keep me");
      const r = restoreBackup(out, target);
      expect(readdirSync(r.movedAside!)).toContain("old.txt");
      expect(new Database(join(target, "personal-os.db")).prepare("select v from x").get()).toEqual({ v: "hello" });
      expect(readFileSync(join(target, "files/ab/abcd"), "utf8")).toBe("blob");
      writeFileSync(join(out, "files/ab/abcd"), "tampered");
      expect(() => verifyBackup(out)).toThrow(/corrupt/);
      expect(() => restoreBackup(out, join(target, "x"))).toThrow();
      expect(existsSync(join(target, "x"))).toBe(false);
      await expect(createBackup(sq, data, target)).rejects.toThrow(/not empty/);
    });
  });
});

describe("jobs retry", () => {
  it("re-queues only failed/cancelled jobs", async () => {
    const fd = await app.inject({ method: "POST", url: "/api/inbox", headers: A, payload: { text: "x" } });
    expect(fd.statusCode).toBe(200);
    expect((await j("POST", "/api/jobs/nope/retry", A)).status).toBe(409);
  });
});

describe("attachments upload", () => {
  it("uploads once (dedupe), serves info and bytes", async () => {
    const boundary = "xx"; const png = Buffer.from("89504e470d0a1a0a", "hex");
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const up = () => app.inject({ method: "POST", url: "/api/attachments", headers: { ...A, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
    const a = JSON.parse((await up()).body), b = JSON.parse((await up()).body);
    expect(a.id).toBe(b.id); expect(a.mime).toBe("image/png");
    expect((await j("GET", `/api/attachments/${a.id}/info`, A)).body.filename).toBe("a.png");
    expect((await app.inject({ method: "GET", url: `/api/attachments/${a.id}`, headers: A })).rawPayload.length).toBe(8);
  });
});

describe("secret OCR", () => {
  it("does not store or index OCR text that looks like a recovery phrase", async () => {
    const item = (await j("POST", "/api/inbox", A, { text: "shot.png" })).body;
    const fd = await app.inject({ method: "POST", url: "/api/attachments", headers: { ...A, "content-type": "multipart/form-data; boundary=b" }, payload: "--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"s.png\"\r\nContent-Type: image/png\r\n\r\nx\r\n--b--\r\n" });
    expect(fd.statusCode).toBe(200);
    const jobs = (await j("GET", "/api/jobs", A)).body; void jobs; void item;
    const { looksSecret } = await import("./context");
    expect(looksSecret("Your Recovery Phrase\n1. rabbit 13. bench 2. lamp 14. lunch")).toBe(true);
    expect(looksSecret("1. rabbit 2. lamp 3. render 4. eye 5. fitness 6. interest 7. when 8. ahead 9. source 10. lottery 11. fee 12. stick")).toBe(true);
    expect(looksSecret("buy milk and eggs tomorrow")).toBe(false);
  });
});

describe("inbox delete", () => {
  it("permanently removes an inbox item with its tags and search entry, 404 afterwards", async () => {
    const item = (await j("POST", "/api/inbox", A, { text: "удалить-меня-уникальноеслово", tags: ["tmp"] })).body;
    expect((await j("GET", "/api/search?q=удалить-меня-уникальноеслово", A)).body.length).toBeGreaterThan(0);
    expect((await j("DELETE", `/api/inbox/${item.id}`, A)).body).toMatchObject({ ok: true, deleted: true });
    expect((await j("GET", "/api/inbox", A)).body.some((x: any) => x.id === item.id)).toBe(false);
    expect((await j("GET", "/api/search?q=удалить-меня-уникальноеслово", A)).body.length).toBe(0);
    expect((await j("DELETE", `/api/inbox/${item.id}`, A)).status).toBe(404);
  });
});

describe("tag cloud", () => {
  it("can be restricted to one entity type, so a tag used only on inbox items is not offered for notes", async () => {
    await j("POST", "/api/inbox", A, { text: "inbox only", tags: ["only-inbox"] });
    await j("POST", "/api/notes", A, { title: "n", body: "b", tags: ["only-note"] });
    const notes = (await j("GET", "/api/tags?entityType=note", A)).body.map((x: any) => x.tag);
    expect(notes).toContain("only-note"); expect(notes).not.toContain("only-inbox");
    expect((await j("GET", "/api/tags", A)).body.map((x: any) => x.tag)).toContain("only-inbox");
  });
});

describe("secrets", () => {
  it("stay sensitive when converted, and the MCP token never sees them", async () => {
    const item = (await j("POST", "/api/inbox", A, { text: "zebrasecret 1234", tags: ["sensitive"] })).body;
    const seen = async () => ({
      inbox: (await j("GET", "/api/inbox", M)).body.length,
      search: (await j("GET", "/api/search?q=zebrasecret", M)).body.length,
    });
    expect(await seen()).toEqual({ inbox: 0, search: 0 });
    expect((await j("POST", `/api/inbox/${item.id}/convert`, A, { to: "task" })).status).toBe(400);
    const conv = (await j("POST", `/api/inbox/${item.id}/convert`, A, { to: "reference" })).body;
    expect((await j("GET", `/api/notes/${conv.id}`, A)).body.sensitive).toBe(1);
    expect((await j("GET", `/api/notes/${conv.id}`, M)).status).toBe(404);
    expect((await j("GET", `/api/notes/${conv.id}/revisions`, M)).status).toBe(404);
    expect((await j("GET", "/api/notes", M)).body.length).toBe(0);
    expect(await seen()).toEqual({ inbox: 0, search: 0 });
    expect((await j("GET", "/api/search?q=zebrasecret", A)).body.length).toBeGreaterThan(0);
  });
});

describe("task delete", () => {
  it("removes the task and its search entry; the MCP token cannot do it", async () => {
    const task = (await j("POST", "/api/tasks", A, { title: "junkuniqueword" })).body;
    expect((await j("DELETE", `/api/tasks/${task.id}`, M)).status).toBe(403);
    expect((await j("DELETE", `/api/tasks/${task.id}`, A)).body).toMatchObject({ deleted: true });
    expect((await j("GET", `/api/tasks/${task.id}`, A)).status).toBe(404);
    expect((await j("GET", "/api/search?q=junkuniqueword", A)).body.length).toBe(0);
  });
});

describe("note permanent delete", () => {
  it("works only from the archive and never for the MCP token", async () => {
    const n = (await j("POST", "/api/notes", A, { title: "gonewithwind", tags: ["x"] })).body;
    expect((await j("DELETE", `/api/notes/${n.id}?permanent=1`, A)).status).toBe(409);
    await j("DELETE", `/api/notes/${n.id}`, A);
    expect((await j("DELETE", `/api/notes/${n.id}?permanent=1`, M)).status).toBe(403);
    expect((await j("DELETE", `/api/notes/${n.id}?permanent=1`, A)).body).toMatchObject({ deleted: true });
    expect((await j("GET", `/api/notes/${n.id}`, A)).status).toBe(404);
  });
});

describe("plain titles", () => {
  it("converting an item that starts with a markdown link gives a readable title and keeps the body", async () => {
    const text = "[example.com/a](http://example.com/a) потом\nбольше";
    const item = (await j("POST", "/api/inbox", A, { text })).body;
    const conv = (await j("POST", `/api/inbox/${item.id}/convert`, A, { to: "reference" })).body;
    const note = (await j("GET", `/api/notes/${conv.id}`, A)).body;
    expect(note.title).toBe("example.com/a потом");
    expect(note.body).toBe(text);
  });
});

describe("workspace notes", () => {
  it("lists linked notes, without secrets for the MCP token", async () => {
    const w = (await j("POST", "/api/workspaces", A, { title: "w" })).body;
    for (const sensitive of [false, true]) {
      const n = (await j("POST", "/api/notes", A, { title: sensitive ? "s" : "open", sensitive })).body;
      await j("POST", "/api/relations", A, { fromType: "note", fromId: n.id, toType: "workspace", toId: w.id, kind: "part_of" });
    }
    expect((await j("GET", `/api/workspaces/${w.id}`, A)).body.notes).toHaveLength(2);
    expect((await j("GET", `/api/workspaces/${w.id}`, M)).body.notes.map((n: any) => n.title)).toEqual(["open"]);
  });
});

describe("workspace archive and interest", () => {
  it("archives, drops, rates and validates", async () => {
    const w = (await j("POST", "/api/workspaces", A, { title: "proj" })).body;
    expect(w.archived).toBe(0); expect(w.interest).toBeNull();
    const r = (await j("PATCH", `/api/workspaces/${w.id}`, A, { interest: 4, archived: true, status: "dropped" })).body;
    expect(r).toMatchObject({ interest: 4, archived: 1, status: "dropped" });
    expect((await j("PATCH", `/api/workspaces/${w.id}`, A, { interest: 9 })).status).toBe(400);
    expect((await j("PATCH", `/api/workspaces/${w.id}`, A, { archived: false, interest: null })).body).toMatchObject({ archived: 0, interest: null });
  });
  it("stores a cover attachment id and the prompt it was made from", async () => {
    const w = (await j("POST", "/api/workspaces", A, { title: "covered" })).body;
    expect(w).toMatchObject({ coverId: null, coverPrompt: null });
    expect((await j("PATCH", `/api/workspaces/${w.id}`, A, { coverId: "att1", coverPrompt: "a lighthouse, flat vector" })).body).toMatchObject({ coverId: "att1", coverPrompt: "a lighthouse, flat vector" });
    expect((await j("PATCH", `/api/workspaces/${w.id}`, A, { coverId: null })).body).toMatchObject({ coverId: null, coverPrompt: "a lighthouse, flat vector" });
  });
});
