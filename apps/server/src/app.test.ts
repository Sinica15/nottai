import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApp } from "./app";
import { openDb } from "./db";

const A = { authorization: "Bearer api" }, R = { authorization: "Bearer run" };
let app: ReturnType<typeof buildApp>;
beforeEach(() => { app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", dataDir: mkdtempSync(join(tmpdir(), "pos-")) }); });
afterEach(() => app.close());

const j = async (method: any, url: string, headers: any, payload?: any) => {
  const r = await app.inject({ method, url, headers, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};

describe("server", () => {
  it("rejects missing/invalid tokens", async () => {
    expect((await j("GET", "/api/conversations", {})).status).toBe(401);
    expect((await j("GET", "/api/conversations", R)).status).toBe(401);
    expect((await j("POST", "/runner/claim", A, {})).status).toBe(401);
  });

  it("full turn: send -> claim -> stream -> persisted; second turn resumes native session", async () => {
    const conv = (await j("POST", "/api/conversations", A, { agent: "mock" })).body;
    const sent = (await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "hello" })).body;
    expect(sent.run.status).toBe("queued");
    // concurrent send is rejected
    expect((await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "again" })).status).toBe(409);

    const claim = (await j("POST", "/runner/claim", R, { runnerId: "r1", name: "t", agents: ["mock"] })).body;
    expect(claim.prompt).toBe("hello");
    expect(claim.nativeSessionId).toBeNull();

    const ev = (events: any[]) => j("POST", `/runner/runs/${claim.runId}/events`, R, { events });
    await ev([
      { seq: 1, event: { type: "session_created", nativeSessionId: "S1" } },
      { seq: 2, event: { type: "text_delta", text: "Hi " } },
      { seq: 3, event: { type: "tool_call_started", toolCallId: "t", name: "x", input: {} } },
      { seq: 4, event: { type: "tool_call_completed", toolCallId: "t", output: "ok", isError: false } },
    ]);
    // retry of the same batch must not duplicate text
    await ev([{ seq: 2, event: { type: "text_delta", text: "Hi " } }, { seq: 5, event: { type: "text_delta", text: "there" } }, { seq: 6, event: { type: "run_completed" } }]);

    const msgs = (await j("GET", `/api/conversations/${conv.id}/messages`, A)).body;
    expect(msgs.map((m: any) => [m.role, m.content, m.status])).toEqual([["user", "hello", "complete"], ["assistant", "Hi there", "complete"]]);
    expect(msgs[1].toolCalls[0]).toMatchObject({ name: "x", output: "ok", status: "completed" });

    await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "more" });
    const claim2 = (await j("POST", "/runner/claim", R, { runnerId: "r1", name: "t", agents: ["mock"] })).body;
    expect(claim2.nativeSessionId).toBe("S1");
    expect(claim2.history).toEqual([]);
  });

  it("switching agent hands over history instead of reusing native session", async () => {
    const conv = (await j("POST", "/api/conversations", A, { agent: "mock" })).body;
    await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "q1" });
    const c1 = (await j("POST", "/runner/claim", R, { runnerId: "r", name: "t", agents: ["mock", "claude-code"] })).body;
    await j("POST", `/runner/runs/${c1.runId}/events`, R, { events: [{ seq: 1, event: { type: "session_created", nativeSessionId: "M" } }, { seq: 2, event: { type: "text_delta", text: "a1" } }, { seq: 3, event: { type: "run_completed" } }] });
    await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "q2", agent: "claude-code" });
    const c2 = (await j("POST", "/runner/claim", R, { runnerId: "r", name: "t", agents: ["mock", "claude-code"] })).body;
    expect(c2.agent).toBe("claude-code");
    expect(c2.nativeSessionId).toBeNull();
    expect(c2.history).toEqual([{ role: "user", content: "q1" }, { role: "assistant", content: "a1" }]);
  });

  it("cancel: queued run cancels immediately; running run signals the runner", async () => {
    const conv = (await j("POST", "/api/conversations", A, { agent: "mock" })).body;
    const s = (await j("POST", `/api/conversations/${conv.id}/messages`, A, { content: "x" })).body;
    const claim = (await j("POST", "/runner/claim", R, { runnerId: "r", name: "t", agents: ["mock"] })).body;
    await j("POST", `/api/runs/${s.run.id}/cancel`, A);
    const r = (await j("POST", `/runner/runs/${claim.runId}/events`, R, { events: [] })).body;
    expect(r.cancel).toBe(true);
    await j("POST", `/runner/runs/${claim.runId}/cancelled`, R);
    const msgs = (await j("GET", `/api/conversations/${conv.id}/messages`, A)).body;
    expect(msgs[1].status).toBe("cancelled");
  });
});
