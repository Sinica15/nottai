// Drives the real MCP server over stdio against a running backend (no LLM tokens used).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PosClient } from "@pos/api-client";
import { fileURLToPath } from "node:url";

const url = "http://localhost:8787";
const user = new PosClient({ baseUrl: url, token: process.env.API_TOKEN! });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", import.meta.resolve("tsx/esm"), fileURLToPath(import.meta.resolve("@pos/mcp-server/server"))],
  env: { ...process.env as Record<string, string>, POS_URL: url, POS_TOKEN: process.env.MCP_TOKEN!, POS_RUN_ID: "mcp-check" },
});
const c = new Client({ name: "check", version: "0" });
await c.connect(transport);
const tools = (await c.listTools()).tools.map((t) => t.name);
console.log("tools:", tools.length, tools.includes("approval_prompt") && tools.includes("materialize_workspace") ? "(incl. approval_prompt, materialize_workspace)" : "MISSING");
const call = async (name: string, args: object) => JSON.parse(((await c.callTool({ name, arguments: args })).content as any)[0].text);
const note = await call("create_note", { title: "MCP made this", body: "zebra crossing" });
const hits = await call("search_knowledge", { query: "zebra" });
console.log("create+search:", hits.some((h: any) => h.id === note.id) ? "OK" : "FAIL");
// approval flow: tool blocks until the *user* client decides
const pending = call("approval_prompt", { tool_name: "Write", input: { file_path: "x.txt" } });
await new Promise((r) => setTimeout(r, 800));
const list = await (await fetch(url + "/api/approvals", { headers: { authorization: `Bearer ${process.env.API_TOKEN}` } })).json() as any[];
const mine = list.find((a) => a.runId === "mcp-check");
await fetch(`${url}/api/approvals/${mine.id}/decide`, { method: "POST", headers: { authorization: `Bearer ${process.env.API_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ decision: "approved" }) });
console.log("approval:", JSON.stringify(await pending));
const audit = (await user.listConversations(), await (await fetch(url + "/api/audit", { headers: { authorization: `Bearer ${process.env.API_TOKEN}` } })).json() as any[]);
console.log("audit has mcp actor:", audit.some((a) => a.actor === "mcp" && a.action === "POST /api/notes"));
await c.close();
