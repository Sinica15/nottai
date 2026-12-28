import { describe, expect, it } from "vitest";
import { applyServerEvent } from "./index";

const msg = (o: any = {}) => ({ id: "m", conversationId: "c", role: "assistant", content: "", status: "streaming", runId: "r", agent: "mock", createdAt: 1, toolCalls: [], ...o }) as any;
describe("applyServerEvent", () => {
  it("is idempotent for created and appends deltas", () => {
    let s = applyServerEvent([], "c", { type: "message.created", message: msg() });
    s = applyServerEvent(s, "c", { type: "message.created", message: msg() });
    s = applyServerEvent(s, "c", { type: "message.delta", conversationId: "c", messageId: "m", text: "ab" });
    expect(s).toHaveLength(1);
    expect(s[0]!.content).toBe("ab");
  });
  it("ignores other conversations", () => {
    expect(applyServerEvent([msg()], "c", { type: "message.delta", conversationId: "x", messageId: "m", text: "z" })[0]!.content).toBe("");
  });
});
