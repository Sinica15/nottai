// NOTE: FakeDaemon below is a TEST DOUBLE of the Claudexor control API (shapes taken from the real daemon's responses),
// not a real engine. Real-engine behaviour is covered by the manual smoke test documented in docs/implementation/progress.md.
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app";
import { openDb } from "./db";
import { engineText, mapEngineEvent } from "./engine";

const A = { authorization: "Bearer api" };
type Ev = { seq: number; type: string; payload?: any };

function fakeDaemon(opts: { events: Ev[]; dropAfterFirstConnection?: number; storeId?: string; refuseTurn?: boolean }) {
  const calls: { method: string; path: string; headers: Record<string, string>; body: any }[] = [];
  const connections: number[] = [];
  const f = (async (input: any, init: any = {}) => {
    const url = new URL(String(input)); const path = url.pathname; const method = init.method ?? "GET";
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, headers, body });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (path === "/v2/handshake") return json({ protocolMajor: 3, compatible: true, storeId: opts.storeId ?? "store-1", engine: { version: "6.6.4" } });
    if (path === "/v2/harnesses") return json({ harnesses: [{ id: "claude", status: "unavailable", checks: [{ id: "installed", status: "pass" }], reasons: ["not authenticated"] }] });
    if (path === "/v2/threads" && method === "POST") return json({ id: "th-1" });
    if (/\/turns$/.test(path)) return opts.refuseTurn ? json({ code: "http_409", message: "no routable account" }, 409) : json({ runId: "run-e1", jobId: "j", threadId: "th-1", turnId: "tn-1" });
    if (path.endsWith("/artifacts/final/summary.md")) return new Response("# Run run-e1 (ask)\n\n- Lifecycle: succeeded\n\nsummary text", { status: 200 });
    if (path.endsWith("/control")) { opts.events.push({ seq: 99, type: "run.failed", payload: { error: "cancelled by user" } }); return json({ ok: true }); }
    if (path === "/v2/runs/run-e1/events") {
      const last = Number(headers["last-event-id"] ?? 0); connections.push(last);
      const first = connections.length === 1;
      // a real daemon honours Last-Event-ID; to test dedupe we also replay one already-delivered frame
      const list = opts.events.filter((e) => e.seq > last || (!first && e.seq === last));
      const upto = first && opts.dropAfterFirstConnection ? list.filter((e) => e.seq <= opts.dropAfterFirstConnection!) : list;
      const enc = new TextEncoder();
      return new Response(new ReadableStream({ start(c) { for (const e of upto) c.enqueue(enc.encode(`id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify({ run_id: "run-e1", payload: {}, ...e })}\n\n`)); c.close(); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    return json({ error: "unexpected " + path }, 404);
  }) as typeof fetch;
  return { f, calls, connections };
}

let app: ReturnType<typeof buildApp> | undefined;
afterEach(async () => { await app?.close(); app = undefined; });
const mk = (fake: ReturnType<typeof fakeDaemon> | null) => {
  app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", dataDir: mkdtempSync(join(tmpdir(), "pos-")), workspacesRoot: "/workspaces", ...(fake ? { engine: { url: "http://engine", token: "t" }, engineFetch: fake.f } : {}) });
  return app;
};
const j = async (method: any, url: string, payload?: any) => { const r = await app!.inject({ method, url, headers: A, payload }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }; };
const waitFor = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 80; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 50)); } throw new Error("timeout"); };
const delta = (seq: number, text: string): Ev => ({ seq, type: "harness.event", payload: { type: "message", text, delta: true } });
const msg = (seq: number, text: string, final = false): Ev => ({ seq, type: "harness.event", payload: { type: "message", text, ...(final ? { final: true } : {}) } });

describe("claudexor engine bridge", () => {
  it("is off without configuration and says so", async () => {
    mk(null);
    expect((await j("GET", "/api/engine/status")).body).toMatchObject({ configured: false });
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    expect((await j("POST", `/api/conversations/${conv.id}/messages`, { content: "hi" })).status).toBe(503);
  });

  it("tells which chat a found message belongs to", async () => {
    mk(null);
    const conv = (await j("POST", "/api/conversations", { agent: "mock" })).body;
    const sent = (await j("POST", `/api/conversations/${conv.id}/messages`, { content: "искомоеслово" })).body;
    expect((await j("GET", `/api/search?q=${encodeURIComponent("искомоеслово")}`)).body).toContainEqual(expect.objectContaining({ type: "message", id: sent.userMessage.id, conversationId: conv.id }));
  });

  it("calls an unnamed chat by its first message", async () => {
    mk(null);
    const conv = (await j("POST", "/api/conversations", { agent: "mock" })).body;
    expect(conv.title).toBe("New chat");
    expect((await j("GET", "/api/conversations")).body).toEqual([]); // nothing said yet
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "какие часы\nможно перепрошить" });
    expect((await j("GET", "/api/conversations")).body[0].title).toBe("какие часы можно перепрошить");
  });

  it("deletes a chat with its messages and search entries", async () => {
    mk(null);
    const conv = (await j("POST", "/api/conversations", { agent: "mock" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "уникальнослово" });
    expect((await j("DELETE", `/api/conversations/${conv.id}`)).status).toBe(409); // still answering
    const run = (await j("GET", `/api/conversations/${conv.id}/messages`)).body[0].runId;
    await j("POST", `/api/runs/${run}/cancel`);
    expect((await j("DELETE", `/api/conversations/${conv.id}`)).status).toBe(200);
    expect((await j("GET", "/api/conversations")).body).toEqual([]);
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).status).toBe(404);
    expect((await j("GET", `/api/search?q=${encodeURIComponent("уникальнослово")}`)).body).toEqual([]);
  });

  it("hands the open note to the agent for editing, but not a private one", async () => {
    const fake = fakeDaemon({ events: [{ seq: 1, type: "run.completed", payload: {} }] });
    mk(fake);
    const prompts = () => fake.calls.filter((c) => /\/turns$/.test(c.path)).map((c) => c.body.prompt as string);
    for (const sensitive of [false, true]) {
      const note = (await j("POST", "/api/notes", { title: "план", body: "купить часы", sensitive })).body;
      const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
      await j("POST", `/api/conversations/${conv.id}/messages`, { content: "допиши", editNoteId: note.id });
      await vi.waitFor(() => expect(prompts().length).toBe(sensitive ? 2 : 1));
    }
    expect(prompts()[0]).toContain("купить часы");
    expect(prompts()[0]).toContain("```note");
    expect(prompts()[1]).toContain("private");
    expect(prompts()[1]).not.toContain("купить часы");
  });

  it("streams a turn into the conversation with a subscription-only thread and a deterministic idempotency key", async () => {
    const fake = fakeDaemon({ events: [{ seq: 1, type: "run.created" }, delta(2, "Hel"), delta(3, "lo"), { seq: 4, type: "run.completed" }] });
    mk(fake);
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    const sent = (await j("POST", `/api/conversations/${conv.id}/messages`, { content: "hi", engine: { harness: "claude", model: "sonnet" } })).body;
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "complete");
    const msgs = (await j("GET", `/api/conversations/${conv.id}/messages`)).body;
    expect(msgs.at(-1).content).toBe("Hello");
    const thread = fake.calls.find((c) => c.path === "/v2/threads")!;
    expect(thread.body).toMatchObject({ authPreference: "subscription", scope: { kind: "none" }, mode: "ask" });
    const turn = fake.calls.find((c) => c.path.endsWith("/turns"))!;
    expect(turn.headers["idempotency-key"]).toBe(`pos:run:${sent.run.id}`);
    expect(turn.body).toMatchObject({ prompt: expect.stringMatching(/```chart[\s\S]*\nhi$/), primaryHarness: "claude", harnesses: ["claude"], model: "sonnet", effort: "high", web: "live" });
    expect(turn.headers["authorization"]).toBe("Bearer t");
  });

  it("resumes the SSE stream from the stored cursor and ignores duplicate frames", async () => {
    const fake = fakeDaemon({ events: [delta(1, "A"), delta(2, "B"), delta(3, "C"), { seq: 4, type: "run.completed" }], dropAfterFirstConnection: 2 });
    mk(fake);
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "x" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "complete");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toBe("ABC");
    expect(fake.connections).toEqual([0, 2]); // second connection resumed from seq 2, and replayed frame 2 was dropped
  });

  it("renders complete messages (real engine shape) once: the repeated final:true answer is not duplicated", async () => {
    mk(fakeDaemon({ events: [msg(1, "Looking."), msg(2, "pong"), msg(3, "pong", true), { seq: 4, type: "run.completed" }] }));
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "x" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "complete");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toBe("Looking.\n\npong");
  });

  it("joins the fragments of an agent thread and does not repeat the whole message after them", async () => {
    const part = (seq: number, text: string, key: string): Ev => ({ seq, type: "harness.event", payload: { type: "message", text, speech: { key, op: "fragment" } } });
    mk(fakeDaemon({ events: [part(1, "Clo", "a"), part(2, "ning.", "a"), msg(3, "Cloning."), part(4, "Do", "b"), part(5, "ne.", "b"), msg(6, "Done."), msg(7, "Done.", true), { seq: 8, type: "run.completed" }] }));
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "x" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "complete");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toBe("Cloning.\n\nDone.");
  });

  it("falls back to the engine's final summary when no typed text was streamed", async () => {
    mk(fakeDaemon({ events: [{ seq: 1, type: "run.completed" }] }));
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "x" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "complete");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toBe("summary text");
  });

  it("surfaces an engine refusal as a failed run, without retrying or switching to another route", async () => {
    const fake = fakeDaemon({ events: [], refuseTurn: true }); mk(fake);
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "x" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "failed");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toContain("no routable account");
    expect(fake.calls.filter((c) => c.path.endsWith("/turns")).length).toBe(1);
  });

  it("refuses a workspace outside the shared volume instead of running in the wrong directory", async () => {
    mk(fakeDaemon({ events: [] }));
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor", workspaceDir: "/Users/me/project" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "x" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "failed");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toContain("native execution target");
  });

  it("gives a project's chat its own folder in the shared volume", async () => {
    const root = mkdtempSync(join(tmpdir(), "ws-")), fake = fakeDaemon({ events: [{ seq: 1, type: "run.completed" }] });
    app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", dataDir: mkdtempSync(join(tmpdir(), "pos-")), workspacesRoot: root, engine: { url: "http://engine", token: "t" }, engineFetch: fake.f });
    const w = (await j("POST", "/api/workspaces", { title: "Часы" })).body;
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor", workspaceId: w.id })).body;
    expect(conv.workspaceId).toBe(w.id);
    expect((await j("GET", `/api/workspaces/${w.id}`)).body.conversations).toEqual([conv.id]);
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "изучи репу" });
    await waitFor(async () => fake.calls.some((c) => c.path.endsWith("/turns")));
    const dir = join(root, "projects", w.id);
    expect(existsSync(dir)).toBe(true);
    expect(fake.calls.find((c) => c.path === "/v2/threads")!.body).toMatchObject({ mode: "agent", workspaceRoot: dir });
    expect(fake.calls.find((c) => c.path.endsWith("/turns"))!.body.prompt).toContain(`Project folder: ${dir}`);
    expect((await j("GET", `/api/workspaces/${w.id}`)).body.directoryPath).toBe(dir);
  });

  it("maps a delegated workspace inside /workspaces and cancels through the engine", async () => {
    const fake = fakeDaemon({ events: [delta(1, "w")] }); mk(fake);
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor", workspaceDir: "/workspaces/proj" })).body;
    const sent = (await j("POST", `/api/conversations/${conv.id}/messages`, { content: "code", engine: { mode: "agent" } })).body;
    await waitFor(async () => fake.calls.some((c) => c.path.endsWith("/turns")));
    expect(fake.calls.find((c) => c.path === "/v2/threads")!.body).toMatchObject({ workspace: "delegated", workspaceRoot: "/workspaces/proj", scope: { kind: "project", root: "/workspaces/proj" }, mode: "agent" });
    await j("POST", `/api/runs/${sent.run.id}/cancel`);
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "failed");
    expect(fake.calls.some((c) => c.path.endsWith("/control") && c.body?.control?.kind === "cancel")).toBe(true);
  });

  it("detects a replaced engine store instead of silently using a missing native session", async () => {
    let store = "store-1";
    const fake = fakeDaemon({ events: [delta(1, "ok"), { seq: 2, type: "run.completed" }] });
    const inner = fake.f; fake.f = ((i: any, o: any) => inner(i, o).then(async (r) => { if (new URL(String(i)).pathname === "/v2/handshake") return new Response(JSON.stringify({ protocolMajor: 3, compatible: true, storeId: store, engine: {} })); return r; })) as typeof fetch;
    mk(fake);
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "one" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "complete");
    store = "store-2";
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "two" });
    await waitFor(async () => (await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).status === "failed");
    expect((await j("GET", `/api/conversations/${conv.id}/messages`)).body.at(-1).content).toContain("store was replaced");
  });

  it("writes a cover prompt from workspace text, in a throw-away ask thread, without sensitive notes", async () => {
    const fake = fakeDaemon({ events: [msg(1, '"A cozy lighthouse at dawn, flat vector, teal palette"', true), { seq: 2, type: "run.completed" }] });
    mk(fake);
    const w = (await j("POST", "/api/workspaces", { title: "Beacon app", description: "Navigation notes for sailors" })).body;
    const open = (await j("POST", "/api/notes", { kind: "note", title: "Tides", body: "Tide tables are useful" })).body;
    const secret = (await j("POST", "/api/notes", { kind: "note", title: "Bank", body: "my pin is 1234", sensitive: true })).body;
    for (const n of [open, secret]) await j("POST", "/api/relations", { fromType: "note", fromId: n.id, toType: "workspace", toId: w.id, kind: "part_of" });
    const r = await j("POST", `/api/workspaces/${w.id}/cover-prompt`, {});
    expect(r.status).toBe(200);
    expect(r.body.prompt).toBe("A cozy lighthouse at dawn, flat vector, teal palette");
    const thread = fake.calls.find((c) => c.path === "/v2/threads")!; const turn = fake.calls.find((c) => c.path.endsWith("/turns"))!;
    expect(thread.body).toMatchObject({ authPreference: "subscription", mode: "ask", scope: { kind: "none" } });
    expect(turn.body.prompt).toContain("Beacon app"); expect(turn.body.prompt).toContain("Tides");
    expect(turn.body.prompt).not.toContain("1234"); expect(turn.body.prompt).not.toContain("Bank");
  });

  it("cover prompt reports a missing engine and engine failures", async () => {
    mk(null);
    const w = (await j("POST", "/api/workspaces", { title: "x" })).body;
    expect((await j("POST", `/api/workspaces/${w.id}/cover-prompt`, {})).status).toBe(503);
    await app!.close();
    mk(fakeDaemon({ events: [], refuseTurn: true }));
    const w2 = (await j("POST", "/api/workspaces", { title: "y" })).body;
    const r = await j("POST", `/api/workspaces/${w2.id}/cover-prompt`, {});
    expect(r.status).toBe(502); expect(r.body.error).toContain("no routable account");
  });

  it("generates a cover through a Codex agent thread in a scratch folder and stores the PNG as an attachment", async () => {
    // TEST DOUBLE: the fake daemon "draws" by writing cover.png into the thread's workspaceRoot when the turn is submitted; the real Codex run was checked by hand.
    const root = mkdtempSync(join(tmpdir(), "pos-ws-")); const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from("fake image bytes")]);
    const fake = fakeDaemon({ events: [msg(1, "done", true), { seq: 2, type: "run.completed" }] });
    let threadBody: any = null; const inner = fake.f;
    fake.f = (async (i: any, o: any) => { const p = new URL(String(i)).pathname; if (p === "/v2/threads") threadBody = JSON.parse(o.body);
      if (/\/turns$/.test(p)) writeFileSync(join(threadBody.workspaceRoot, "cover.png"), PNG); return inner(i, o); }) as typeof fetch;
    app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", dataDir: mkdtempSync(join(tmpdir(), "pos-")), workspacesRoot: root, engine: { url: "http://engine", token: "t" }, engineFetch: fake.f });
    const w = (await j("POST", "/api/workspaces", { title: "Beacon" })).body;
    const r = await j("POST", `/api/workspaces/${w.id}/cover-generate`, { prompt: "a lighthouse, flat vector" });
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ id: w.id, coverPrompt: "a lighthouse, flat vector" }); expect(r.body.coverId).toBeTruthy();
    expect(threadBody).toMatchObject({ authPreference: "subscription", mode: "agent", workspace: "delegated" });
    expect(threadBody.workspaceRoot.startsWith(join(root, ".covers"))).toBe(true);
    const turn = fake.calls.find((c) => c.path.endsWith("/turns"))!; expect(turn.body).toMatchObject({ mode: "agent", primaryHarness: "codex" }); expect(turn.body.prompt).toContain("a lighthouse, flat vector");
    const att = await app!.inject({ method: "GET", url: `/api/attachments/${r.body.coverId}`, headers: A }); expect(att.statusCode).toBe(200); expect(att.rawPayload.equals(PNG)).toBe(true);
    expect(existsSync(threadBody.workspaceRoot)).toBe(false); // scratch folder removed
  });

  it("cover generation fails clearly when the engine leaves no picture, and validates input", async () => {
    const root = mkdtempSync(join(tmpdir(), "pos-ws-")); const fake = fakeDaemon({ events: [msg(1, "done", true), { seq: 2, type: "run.completed" }] });
    app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", dataDir: mkdtempSync(join(tmpdir(), "pos-")), workspacesRoot: root, engine: { url: "http://engine", token: "t" }, engineFetch: fake.f });
    const w = (await j("POST", "/api/workspaces", { title: "x" })).body;
    expect((await j("POST", `/api/workspaces/${w.id}/cover-generate`, { prompt: " " })).status).toBe(400);
    const r = await j("POST", `/api/workspaces/${w.id}/cover-generate`, { prompt: "p" });
    expect(r.status).toBe(502); expect(r.body.error).toContain("no cover.png");
    expect((await j("GET", `/api/workspaces/${w.id}`)).body.coverId).toBeNull();
  });

  it("lists running long jobs: an AI answer in progress and an engine helper call while it runs", async () => {
    const fake = fakeDaemon({ events: [msg(1, "pong", true), { seq: 2, type: "run.completed" }] });
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; }); const inner = fake.f;
    fake.f = (async (i: any, o: any) => { if (/\/turns$/.test(new URL(String(i)).pathname)) await gate; return inner(i, o); }) as typeof fetch; // the turn is held back until released
    mk(fake);
    expect((await j("GET", "/api/activity")).body).toEqual([]);
    const w = (await j("POST", "/api/workspaces", { title: "Beacon" })).body;
    const pending = j("POST", `/api/workspaces/${w.id}/cover-prompt`, {});
    await waitFor(async () => (await j("GET", "/api/activity")).body.length === 1);
    expect((await j("GET", "/api/activity")).body[0]).toMatchObject({ kind: "text", title: expect.stringContaining("Beacon") });
    release(); expect((await pending).status).toBe(200);
    expect((await j("GET", "/api/activity")).body).toEqual([]);
  });

  it("an unfinished conversation run shows up as a chat activity", async () => {
    const fake = fakeDaemon({ events: [delta(1, "thinking…")] }); // never completes
    mk(fake);
    const conv = (await j("POST", "/api/conversations", { agent: "claudexor", title: "Идеи" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, { content: "hi" });
    const a = (await j("GET", "/api/activity")).body;
    expect(a).toHaveLength(1); expect(a[0]).toMatchObject({ kind: "chat", title: "Ответ AI · Идеи" });
  });

  it("maps only known event shapes", () => {
    expect(engineText({ type: "harness.event", payload: { type: "thinking", text: "secret thoughts" } })).toBeNull();
    expect(engineText({ type: "harness.event", payload: { type: "status", title: "status" } })).toBeNull();
    expect(engineText({ type: "harness.event", payload: { type: "message", text: "hi", final: true } })).toEqual({ text: "hi", fragment: false, final: true });
    expect(mapEngineEvent({ type: "something.new", payload: {} })).toEqual([]);
    expect(mapEngineEvent({ type: "run.failed", payload: { error: "boom" } })).toEqual([{ type: "run_failed", message: "boom" }]);
  });
});

describe("engine tool events", () => {
  it("shows web searches as chat tool calls", () => {
    const tool = { name: "WebSearch", use_id: "u1", target: "WebSearch: esp32 watch", status: "ok", content_summary: "3 results" };
    expect(mapEngineEvent({ type: "harness.event", payload: { type: "tool_call", tool, payload: { input: { query: "esp32 watch" } } } })).toEqual([{ type: "tool_call_started", toolCallId: "u1", name: "WebSearch: esp32 watch", input: { query: "esp32 watch" } }]);
    expect(mapEngineEvent({ type: "harness.event", payload: { type: "tool_result", tool } })).toEqual([{ type: "tool_call_completed", toolCallId: "u1", output: "3 results", isError: false }]);
  });
});
