// Claudexor engine integration (HTTP control API through the authenticated gateway in the agent-engine container).
// Personal OS keeps the canonical conversation; Claudexor owns native execution. No agent loop is implemented here.
import type { AgentEvent } from "@pos/contracts";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Db } from "./db";
import * as t from "./schema";

export interface EngineConfig { url: string; token: string }
export class EngineError extends Error { constructor(msg: string, readonly status = 0, readonly body: unknown = null) { super(msg); } }

const PROTOCOL_MAJOR = "3";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class EngineClient {
  constructor(private cfg: EngineConfig, private f: typeof fetch = fetch) {}
  private headers(extra: Record<string, string> = {}) {
    return { authorization: `Bearer ${this.cfg.token}`, "content-type": "application/json", "x-claudexor-protocol-major": PROTOCOL_MAJOR, ...extra };
  }
  async req<T = any>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}, timeoutMs = 15_000): Promise<T> {
    let res: Response;
    try {
      res = await this.f(this.cfg.url + path, { method, headers: this.headers(extra), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) { throw new EngineError(`engine unreachable: ${(e as Error).message}`); }
    const text = await res.text(); let json: any = null; try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON (artifacts) */ }
    if (!res.ok) throw new EngineError(json?.message ?? `engine ${res.status}`, res.status, json ?? text);
    return (json ?? text) as T;
  }
  handshake() { return this.req("POST", "/v2/handshake", { protocolMajor: 3, client: "personal-os" }, { "x-claudexor-store-identity": "1" }); }
  harnesses() { return this.req("GET", "/v2/harnesses"); }
  models(harness: string) { return this.req("GET", `/v2/harnesses/${encodeURIComponent(harness)}/models`); }
  quota() { return this.req("GET", "/v2/quota"); }
  accounts() { return this.req("GET", "/v2/credential-profiles?snapshot=true"); }
  createThread(body: unknown, key: string) { return this.req("POST", "/v2/threads", body, { "idempotency-key": key }); }
  sendTurn(threadId: string, body: unknown, key: string) { return this.req("POST", `/v2/threads/${threadId}/turns`, body, { "idempotency-key": key }); }
  lookupTurn(threadId: string, body: unknown, key: string) { return this.req("POST", `/v2/threads/${threadId}/turns/lookup`, body, { "idempotency-key": key }); }
  getRun(runId: string) { return this.req("GET", `/v2/runs/${runId}`); }
  artifact(runId: string, path: string) { return this.req<string>("GET", `/v2/runs/${runId}/artifacts/${path}`); }
  cancel(runId: string, key: string) { return this.req("POST", `/v2/runs/${runId}/control`, { control: { kind: "cancel" } }, { "idempotency-key": key }); }

  /** SSE replay+tail from `lastSeq` (exclusive). Resolves when the stream ends; frames are delivered to `onEvent`. */
  async stream(runId: string, lastSeq: number, onEvent: (ev: { seq: number; type: string; payload: any }) => void | Promise<void>, signal: AbortSignal) {
    const res = await this.f(`${this.cfg.url}/v2/runs/${runId}/events`, { headers: this.headers({ accept: "text/event-stream", ...(lastSeq > 0 ? { "last-event-id": String(lastSeq) } : {}) }), signal });
    if (!res.ok || !res.body) throw new EngineError(`event stream ${res.status}`, res.status);
    const dec = new TextDecoder(); let buf = "";
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const frame = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = frame.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
        if (!data) continue;
        try { const ev = JSON.parse(data); if (typeof ev.seq === "number" && typeof ev.type === "string") await onEvent(ev); } catch { /* ignore malformed frame */ }
      }
    }
  }
}

/** Sink = the existing run-event applier in app.ts (text_delta, tool_call_*, run_completed, run_failed...). */
export interface EngineSink { apply(runId: string, ev: AgentEvent): void; touch(runId: string): void; messageText(runId: string): string; isTerminal(runId: string): boolean }

/** Assistant text carried by a harness.event. Shape observed from the real engine (Claude Code + Codex, v6.6.4):
 *  payload {type:"message", text, final?:true}; the final answer is repeated with final:true after the last message.
 *  A fragment is marked `delta:true` or, in agent threads, `speech:{key, op:"fragment"}` (one key per spoken block). */
export function engineText(ev: { type: string; payload: any }): { text: string; fragment: boolean; final: boolean; block?: string } | null {
  const p = ev.payload ?? {};
  if (ev.type !== "harness.event" || p.type !== "message" || typeof p.text !== "string" || !p.text) return null;
  return { text: p.text, fragment: p.delta === true || p.speech?.op === "fragment", final: p.final === true, block: p.speech?.key };
}

/** Mapping of lifecycle events (text is handled by engineText). Unknown shapes are ignored, never guessed. */
export function mapEngineEvent(ev: { type: string; payload: any }): AgentEvent[] {
  const p = ev.payload ?? {};
  switch (ev.type) {
    case "run.failed": case "run.blocked":
      return [{ type: "run_failed", message: String(p.error ?? p.reason ?? `engine run ${ev.type.slice(4)}`).slice(0, 2000) }];
    case "run.completed": return [{ type: "run_completed" }];
    case "harness.event": { // what the agent is doing right now (web search, page reading), shown in the chat
      const tool = p.tool, id = tool?.use_id;
      if (typeof id !== "string" || typeof tool.name !== "string") return [];
      if (p.type === "tool_call") return [{ type: "tool_call_started", toolCallId: id, name: String(tool.target ?? tool.name).slice(0, 200), input: p.payload?.input ?? null }];
      if (p.type === "tool_result") return [{ type: "tool_call_completed", toolCallId: id, output: String(tool.content_summary ?? "").slice(0, 2000), isError: tool.status !== undefined && tool.status !== "ok" }];
      return [];
    }
    case "interaction.requested":
      return [{ type: "text_delta", text: "\n\n⏸ The agent is waiting for approval/input. Interactive approvals from the engine are not wired into Personal OS yet; cancel the run or answer it from the engine CLI.\n" }];
    default: return [];
  }
}

export class EngineBridge {
  private active = new Map<string, AbortController>();
  constructor(private db: Db, readonly client: EngineClient, private sink: EngineSink, private log: (m: string) => void = () => {}) {}

  private async ensureThread(convId: string, title: string, workspaceDir: string | null, mode: string): Promise<string> {
    const row = this.db.select().from(t.engineThreads).where(eq(t.engineThreads.conversationId, convId)).get();
    const hs = await this.client.handshake();
    if (row && row.storeId === hs.storeId && row.workspaceRoot === workspaceDir) return row.threadId;
    if (row && row.storeId !== hs.storeId) throw new EngineError("The engine store was replaced (different store id); the native session is gone. Start a new conversation or restore the engine volume.");
    // Abstract conversation: scope none. Materialized: delegated workspace bound once to a directory inside the shared /workspaces volume.
    const body = workspaceDir
      ? { title, authPreference: "subscription", mode: mode === "ask" ? "agent" : mode, workspace: "delegated", workspaceRoot: workspaceDir, scope: { kind: "project", root: workspaceDir } }
      : { title, authPreference: "subscription", mode: "ask", scope: { kind: "none" } };
    const th = await this.client.createThread(body, `pos:thread:${convId}`); // stable key: a retried create returns the same thread
    this.db.insert(t.engineThreads).values({ conversationId: convId, threadId: th.id, storeId: hs.storeId, workspaceRoot: workspaceDir, createdAt: Date.now() })
      .onConflictDoUpdate({ target: t.engineThreads.conversationId, set: { threadId: th.id, storeId: hs.storeId, workspaceRoot: workspaceDir } }).run();
    return th.id;
  }

  /** Submit a turn for an existing Personal OS run row and start streaming. Failures finish the run with an explicit error. */
  async start(run: { id: string; conversationId: string; prompt: string }, conv: { title: string; workspaceDir: string | null }, opts: { harness?: string; model?: string; mode?: string; workspacesRoot?: string }) {
    try {
      if (conv.workspaceDir && opts.workspacesRoot && !(conv.workspaceDir + "/").startsWith(opts.workspacesRoot.replace(/\/$/, "") + "/"))
        throw new EngineError(`Workspace directory ${conv.workspaceDir} is not inside the engine's shared workspace volume (${opts.workspacesRoot}); a native host directory needs a native execution target, which this engine does not provide.`);
      const mode = opts.mode ?? (conv.workspaceDir ? "agent" : "ask");
      const threadId = await this.ensureThread(run.conversationId, conv.title, conv.workspaceDir, mode);
      // what a person asks in a chat gets the engine's live web and a deeper think than its default
      const body: Record<string, unknown> = { prompt: run.prompt, mode, effort: "high", web: "live" };
      if (opts.harness) { body.harnesses = [opts.harness]; body.primaryHarness = opts.harness; }
      if (opts.model) body.model = opts.model;
      const key = `pos:run:${run.id}`; // deterministic: replaying after an unknown outcome can never create a second turn
      this.db.insert(t.engineRuns).values({ runId: run.id, threadId, idempotencyKey: key, requestBody: JSON.stringify(body), harness: opts.harness ?? null, model: opts.model ?? null }).onConflictDoNothing().run();
      let accepted: any = null;
      for (let attempt = 0; attempt < 3 && !accepted; attempt++) {
        try { accepted = await this.client.sendTurn(threadId, body, key); }
        catch (e) {
          if (e instanceof EngineError && e.status >= 400 && e.status < 500) throw e; // definitive refusal
          const found = await this.client.lookupTurn(threadId, body, key).catch(() => null); // uncertain outcome: ask, never blindly re-create
          if (found?.status === "found" || found?.status === "turn_only") { accepted = await this.client.sendTurn(threadId, body, key).catch(() => null); }
          else await sleep(500 * 2 ** attempt);
        }
      }
      if (!accepted?.runId) throw new EngineError("The engine did not confirm the submission (outcome unknown, not retried automatically). Check the engine and send again.");
      this.db.update(t.engineRuns).set({ engineRunId: accepted.runId }).where(eq(t.engineRuns.runId, run.id)).run();
      void this.pump(run.id);
    } catch (e) {
      this.sink.apply(run.id, { type: "run_failed", message: (e as Error).message });
    }
  }

  /** Stream a run's events into the conversation, resuming from the persisted cursor; survives SSE drops and engine restarts. */
  async pump(runId: string) {
    if (this.active.has(runId)) return;
    const ac = new AbortController(); this.active.set(runId, ac);
    const hb = setInterval(() => this.sink.touch(runId), 10_000); hb.unref?.();
    let downSince = 0, block: string | undefined;
    try {
      while (!ac.signal.aborted && !this.sink.isTerminal(runId)) {
        const er = this.db.select().from(t.engineRuns).where(eq(t.engineRuns.runId, runId)).get();
        if (!er?.engineRunId) return;
        let lastSeq = er.lastSeq, sawTerminal = false;
        try {
          await this.client.stream(er.engineRunId, lastSeq, async (ev) => {
            if (ev.seq <= lastSeq) return; // duplicate delivery after reconnect
            lastSeq = ev.seq;
            const tx = engineText(ev);
            if (tx) { // fragments append verbatim; complete messages are paragraphs; the repeated final answer is not shown twice
              const cur = this.sink.messageText(runId);
              if (tx.fragment) { // a new spoken block (after a tool call) starts its own paragraph
                const gap = tx.block !== undefined && block !== undefined && tx.block !== block && cur && !cur.endsWith("\n") ? "\n\n" : "";
                block = tx.block;
                this.sink.apply(runId, { type: "text_delta", text: gap + tx.text });
              }
              else if (!cur.trimEnd().endsWith(tx.text.trim())) this.sink.apply(runId, { type: "text_delta", text: (cur ? "\n\n" : "") + tx.text });
            }
            for (const mapped of mapEngineEvent(ev)) {
              if (mapped.type === "run_completed") { await this.completeWithFinalText(runId, er.engineRunId!); sawTerminal = true; }
              else { this.sink.apply(runId, mapped); if (mapped.type === "run_failed") sawTerminal = true; }
            }
            this.db.update(t.engineRuns).set({ lastSeq }).where(eq(t.engineRuns.runId, runId)).run();
            this.sink.touch(runId);
          }, ac.signal);
          downSince = 0;
        } catch (e) {
          if (ac.signal.aborted) return;
          downSince ||= Date.now();
          if (Date.now() - downSince > 5 * 60_000) { this.sink.apply(runId, { type: "run_failed", message: `Lost contact with the engine for 5 minutes (${(e as Error).message}). The run may still be executing inside the engine.` }); return; }
          await sleep(1500);
          continue;
        }
        if (sawTerminal || this.sink.isTerminal(runId)) return;
        await sleep(500); // stream ended without a terminal event: reconnect from the cursor
      }
    } finally { clearInterval(hb); this.active.delete(runId); }
  }

  private async completeWithFinalText(runId: string, engineRunId: string) {
    if (!this.sink.messageText(runId).trim()) { // no typed text streamed: use the engine's final summary artifact
      const md = (await this.client.artifact(engineRunId, "final/summary.md").catch(() => "")).split("\n").filter((l) => !/^(# Run |- (Harnesses|Lifecycle|Phase):)/.test(l)).join("\n").trim();
      if (md) this.sink.apply(runId, { type: "text_delta", text: md });
    }
    this.sink.apply(runId, { type: "run_completed" });
  }

  /** One-shot question in a throw-away "ask" thread (no tools, no workspace, subscription auth): returns the final answer text.
   *  Not stored as a conversation; used for small helper prompts such as cover-image prompts. */
  async ask(prompt: string, opts: { harness?: string; model?: string; timeoutMs?: number; workspaceRoot?: string } = {}): Promise<string> {
    const nonce = randomBytes(8).toString("hex");
    // With `workspaceRoot` the thread is an agent thread bound to that directory (the helper may use tools there, e.g. image generation + copying a file).
    const mode = opts.workspaceRoot ? "agent" : "ask";
    const th = await this.client.createThread(opts.workspaceRoot
      ? { title: "Personal OS helper", authPreference: "subscription", mode, workspace: "delegated", workspaceRoot: opts.workspaceRoot, scope: { kind: "project", root: opts.workspaceRoot } }
      : { title: "Personal OS helper", authPreference: "subscription", mode, scope: { kind: "none" } }, `pos:ask:thread:${nonce}`);
    const body: Record<string, unknown> = { prompt, mode };
    if (opts.harness) { body.harnesses = [opts.harness]; body.primaryHarness = opts.harness; }
    if (opts.model) body.model = opts.model;
    const accepted = await this.client.sendTurn(th.id, body, `pos:ask:turn:${nonce}`);
    if (!accepted?.runId) throw new EngineError("The engine did not accept the question.");
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), opts.timeoutMs ?? 120_000);
    let text = "", final = "", failed = "", done = false;
    try {
      await this.client.stream(accepted.runId, 0, (ev) => {
        const tx = engineText(ev);
        if (tx) { if (tx.final) final = tx.text; else if (tx.fragment || !text.trimEnd().endsWith(tx.text.trim())) text += (tx.fragment || !text ? "" : "\n\n") + tx.text; }
        for (const m of mapEngineEvent(ev)) { if (m.type === "run_failed") failed = m.message; if (m.type === "run_completed") done = true; }
        if (failed || done) ac.abort();
      }, ac.signal);
    } catch (e) { if (!failed && !done && !ac.signal.aborted) throw e; }
    finally { clearTimeout(timer); }
    if (failed) throw new EngineError(failed);
    if (!done) throw new EngineError("The engine did not answer in time.");
    return (final || text).trim();
  }

  async cancel(runId: string) {
    const er = this.db.select().from(t.engineRuns).where(eq(t.engineRuns.runId, runId)).get();
    if (!er?.engineRunId) return false;
    await this.client.cancel(er.engineRunId, `pos:cancel:${runId}`).catch(() => null);
    return true; // the engine publishes run.failed/cancelled on the stream; the pump finishes the run
  }

  /** After a backend restart, continue every unfinished engine run from its stored cursor. */
  resumeAll(runIds: string[]) { for (const id of runIds) void this.pump(id); }
  stopAll() { for (const ac of this.active.values()) ac.abort(); }
}
