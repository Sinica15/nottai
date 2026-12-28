import type { AgentEvent } from "@pos/contracts";
import type { AgentAdapter, RunContext } from "./types";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); res(); }, { once: true });
  });

/**
 * EXPLICIT MOCK. Echoes the prompt back token by token. Not an AI.
 * Exists so the pipeline (streaming, persistence, multi-device) is testable without any agent login.
 */
export class MockAdapter implements AgentAdapter {
  readonly id = "mock" as const;
  async isAvailable() { return { ok: true }; }
  capabilities() {
    return { id: this.id, mock: true, streaming: true, resume: true, toolCalls: true, approvals: false };
  }
  async *run(ctx: RunContext): AsyncIterable<AgentEvent> {
    const sid = ctx.assignment.nativeSessionId ?? `mock-${crypto.randomUUID()}`;
    yield { type: "session_created", nativeSessionId: sid };
    const toolId = crypto.randomUUID();
    yield { type: "tool_call_started", toolCallId: toolId, name: "mock.echo", input: { prompt: ctx.assignment.prompt } };
    await sleep(150, ctx.signal);
    yield { type: "tool_call_completed", toolCallId: toolId, output: "ok", isError: false };
    const text = `[MOCK AGENT — not an AI] (session ${sid.slice(0, 13)}, ${ctx.assignment.history.length} handed-over turns, cwd ${ctx.cwd})\nYou said: ${ctx.assignment.prompt}`;
    for (const word of text.split(/(\s+)/)) {
      if (ctx.signal.aborted) return;
      yield { type: "text_delta", text: word };
      await sleep(25, ctx.signal);
    }
    yield { type: "usage_updated", inputTokens: 0, outputTokens: 0 };
    yield { type: "run_completed" };
  }
}
