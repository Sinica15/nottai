// Two "devices" share one conversation through the server: A sends, B watches the stream live,
// then B continues the same chat. Requires server + runner running (mock agent).
import { PosClient, applyServerEvent } from "@pos/api-client";
import type { Message } from "@pos/contracts";

const cfg = { baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: process.env.API_TOKEN! };
const agent = (process.env.E2E_AGENT ?? "mock") as "mock" | "claude-code";
const A = new PosClient(cfg), B = new PosClient(cfg);
const fail = (m: string) => { console.error("FAIL:", m); process.exit(1); };

const conv = await A.createConversation({ agent, title: "e2e" });
let bView: Message[] = [];
let deltas = 0;
const stop = B.subscribe((ev) => {
  if (ev.type === "message.delta") deltas++;
  bView = applyServerEvent(bView, conv.id, ev);
});
await new Promise((r) => setTimeout(r, 500));

async function turn(c: PosClient, text: string) {
  const { run } = await c.sendMessage(conv.id, { content: text });
  for (let i = 0; i < 400; i++) {
    const m = (await c.listMessages(conv.id)).find((x) => x.runId === run.id && x.role === "assistant")!;
    if (m.status !== "streaming") return m;
    await new Promise((r) => setTimeout(r, 100));
  }
  fail("timeout");
}

const m1 = await turn(A, "first from device A");
if (m1.status !== "complete") fail(`turn 1 ${m1.status}: ${m1.content}`);
const m2 = await turn(B, "second from device B");
if (m2.status !== "complete") fail(`turn 2 ${m2.status}: ${m2.content}`);

const final = await A.listMessages(conv.id);
if (final.length !== 4) fail(`expected 4 messages, got ${final.length}`);
if (deltas < 5) fail(`B saw only ${deltas} live deltas`);
const live = bView.find((m) => m.id === m1.id)!;
if (live.content !== m1.content) fail("B's live-assembled message differs from persisted");
console.log(`OK — ${final.length} messages, B received ${deltas} live deltas; reply 2: ${m2.content.slice(0, 100).replace(/\n/g, " ")}`);
stop();
process.exit(0);
