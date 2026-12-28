import { describe, expect, it } from "vitest";
import { buildPrompt, createClaudeStreamParser } from "./claude-cli";

// NOTE: fixtures are hand-written from the documented stream-json shape (not captured from a live
// session: Claude Code was not logged in when this was written). A live capture must replace them.
describe("claude stream-json parser", () => {
  it("maps init, deltas, tool use/result and result", () => {
    const p = createClaudeStreamParser();
    const lines = [
      { type: "system", subtype: "init", session_id: "abc" },
      { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } } },
      { type: "assistant", message: { content: [{ type: "text", text: "Hello" }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "x" } }] } },
      { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: {} }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "data" }] } },
      { type: "result", subtype: "success", usage: { input_tokens: 3, output_tokens: 4 }, total_cost_usd: 0.1 },
    ].flatMap((l) => p(JSON.stringify(l)));
    expect(lines.map((e) => e.type)).toEqual([
      "session_created", "text_delta", "tool_call_started", "tool_call_completed", "usage_updated", "run_completed",
    ]);
  });
  it("reports errors", () => {
    const p = createClaudeStreamParser();
    const ev = p(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "boom" }));
    expect(ev.at(-1)).toEqual({ type: "run_failed", message: "boom" });
  });
  it("ignores garbage", () => expect(createClaudeStreamParser()("not json")).toEqual([]));
  it("only injects history when not resuming", () => {
    expect(buildPrompt("hi", [{ role: "user", content: "a" }], true)).toBe("hi");
    expect(buildPrompt("hi", [{ role: "user", content: "a" }], false)).toContain("previous_conversation");
  });
});
