#!/usr/bin/env -S npx tsx
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { askApproval, listWorkspaceFiles, makeApi, materialize } from "./lib";

const URL_ = process.env.POS_URL ?? "http://localhost:8787";
const TOKEN = process.env.POS_TOKEN ?? "";
const RUN_ID = process.env.POS_RUN_ID ?? "unknown";
if (!TOKEN) { console.error("POS_TOKEN not set"); process.exit(1); }
const api = makeApi(URL_, TOKEN);

const server = new McpServer({ name: "personal-os", version: "0.0.1" });
const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: String((e as Error).message ?? e) }] });
const tool = (name: string, description: string, shape: z.ZodRawShape, fn: (a: any) => Promise<unknown>) =>
  server.registerTool(name, { description, inputSchema: shape }, async (a: any) => { try { return text(await fn(a)); } catch (e) { return fail(e); } });

// Read-only tools
tool("search_knowledge", "Full-text search across notes, inbox, tasks, workspaces, messages", { query: z.string() }, (a) => api.get(`/api/search?q=${encodeURIComponent(a.query)}`));
tool("get_note", "Get a note by id", { id: z.string() }, (a) => api.get(`/api/notes/${a.id}`));
tool("list_inbox", "List unprocessed inbox items", {}, () => api.get("/api/inbox"));
tool("get_workspace", "Get a workspace with its tasks, decisions, artifacts, canvases", { id: z.string() }, (a) => api.get(`/api/workspaces/${a.id}`));
tool("get_calendar", "Events between two epoch-ms timestamps", { from: z.number(), to: z.number() }, (a) => api.get(`/api/events?from=${a.from}&to=${a.to}`));
tool("get_canvas", "Get a canvas with nodes and edges", { id: z.string() }, (a) => api.get(`/api/canvases/${a.id}`));
tool("list_workspace_files", "List files in a workspace's bound directory (read-only; stays inside it)", { workspaceId: z.string(), subdir: z.string().optional() }, async (a) => {
  const ws = await api.get(`/api/workspaces/${a.workspaceId}`);
  if (!ws.directoryPath) throw new Error("workspace has no bound directory");
  return listWorkspaceFiles(ws.directoryPath, a.subdir ?? ".");
});

// Write tools (server rejects with 403 unless MCP_WRITE=1; every call is audit-logged with actor "mcp")
tool("create_note", "Create a note", { title: z.string(), body: z.string().optional(), tags: z.array(z.string()).optional() }, (a) => api.post("/api/notes", { ...a, source: "mcp" }));
tool("create_idea", "Create an idea", { title: z.string(), body: z.string().optional(), tags: z.array(z.string()).optional() }, (a) => api.post("/api/notes", { ...a, kind: "idea", source: "mcp" }));
tool("update_note", "Update a note (previous version is kept as a revision)", { id: z.string(), title: z.string().optional(), body: z.string().optional() }, ({ id, ...p }) => api.patch(`/api/notes/${id}`, p));
tool("create_workspace", "Create a workspace", { title: z.string(), description: z.string().optional() }, (a) => api.post("/api/workspaces", { ...a, source: "mcp" }));
tool("create_task", "Create a task", { title: z.string(), notes: z.string().optional(), workspaceId: z.string().optional(), dueAt: z.number().optional(), estimateMin: z.number().optional() }, (a) => api.post("/api/tasks", { ...a, source: "mcp" }));
tool("update_task", "Update a task", { id: z.string(), status: z.enum(["todo", "doing", "done", "cancelled"]).optional(), title: z.string().optional(), dueAt: z.number().nullable().optional() }, ({ id, ...p }) => api.patch(`/api/tasks/${id}`, p));
tool("create_calendar_event", "Create a calendar event", { title: z.string(), startsAt: z.number(), endsAt: z.number() }, (a) => api.post("/api/events", { ...a, source: "mcp" }));
tool("link_entities", "Create a relation between two entities", { fromType: z.string(), fromId: z.string(), toType: z.string(), toId: z.string(), kind: z.enum(["related", "derived_from", "part_of", "mentions", "quote_of", "depends_on"]).optional() }, (a) => api.post("/api/relations", a));
tool("add_canvas_node", "Add a card to a canvas", { canvasId: z.string(), text: z.string(), title: z.string().optional(), x: z.number().optional(), y: z.number().optional() }, ({ canvasId, ...n }) => api.post(`/api/canvases/${canvasId}/nodes`, n));
tool("link_canvas_nodes", "Draw an edge between two canvas nodes", { canvasId: z.string(), fromNode: z.string(), toNode: z.string(), label: z.string().optional() }, ({ canvasId, ...e }) => api.post(`/api/canvases/${canvasId}/edges`, e));
tool("save_artifact", "Save an artifact (document, spec, snippet)", { title: z.string(), content: z.string(), kind: z.string().optional(), workspaceId: z.string().optional() }, (a) => api.post("/api/artifacts", { ...a, source: "mcp" }));
tool("record_decision", "Record a decision with rationale", { title: z.string(), rationale: z.string().optional(), workspaceId: z.string().optional() }, (a) => api.post("/api/decisions", a));
// Irreversible-ish: files are created on disk -> explicit user approval first.
tool("materialize_workspace", "Create a real directory for a workspace (README/AGENTS/docs). Requires user approval.", { workspaceId: z.string(), targetDir: z.string(), noteIds: z.array(z.string()).optional() }, async (a) => {
  if (!(await askApproval(api, RUN_ID, "materialize_workspace", a))) throw new Error("user denied");
  return materialize(api, a.workspaceId, a.targetDir, { noteIds: a.noteIds });
});

// Studio boards (BlockSuite). Same operation layer as the app's chat; reads are compact text, never raw document data.
const scope = z.enum(["selection", "neighbors", "group", "board", "project"]).optional();
const view = (a: { id: string; scope?: string; selection?: string[] }) => api.get(`/api/studio/${a.id}/view?${new URLSearchParams({ ...(a.scope ? { scope: a.scope } : {}), ...(a.selection ? { selection: a.selection.join(",") } : {}) })}`);
tool("canvas_list_documents", "List Studio boards", {}, () => api.get("/api/studio"));
tool("canvas_get_active_document", "The board open in the app right now and the ids selected on it", {}, () => api.get("/api/studio/active"));
tool("canvas_get_document", "Compact description of a board: nodes (n id [kind] \"text\"), edges and groups. Narrow with scope + selection to save context", { id: z.string(), scope, selection: z.array(z.string()).optional() }, view);
tool("canvas_search", "Search notes, tasks, projects and other entities that can be added to a board as reference cards", { query: z.string() }, (a) => api.get(`/api/studio/search?q=${encodeURIComponent(a.query)}`));
tool("canvas_create_document", "Create a Studio board", { title: z.string().optional(), workspaceId: z.string().optional() }, (a) => api.post("/api/studio", a));
tool("canvas_apply_operations", `Change a board in one undoable batch. ops: node{ref?,text,kind?,group?} update{id,text?,kind?,group?} delete{id} (waits for the user's confirmation) edge{from,to,label?} group{ref?,title,nodes[]} ref{ref?,entityType,entityId,group?} task{title,from?} layout{algorithm:layered|tree|grid,ids?} title{title}. kind: idea|statement|interpretation|question|suggestion. No coordinates needed. mode "suggest" only proposes.`,
  { id: z.string(), ops: z.array(z.record(z.string(), z.unknown())), mode: z.enum(["edit", "suggest"]).optional(), idempotencyKey: z.string().optional() }, ({ id, ...body }) => api.post(`/api/studio/${id}/operations`, body));

// Permission prompt tool for `claude --permission-prompt-tool mcp__personal-os__approval_prompt`
server.registerTool("approval_prompt", {
  description: "Internal: asks the user to approve a tool call made by the agent",
  inputSchema: { tool_name: z.string(), input: z.record(z.string(), z.unknown()) },
}, async (a: any) => {
  try {
    const ok = await askApproval(api, RUN_ID, a.tool_name, a.input);
    return text(JSON.stringify(ok ? { behavior: "allow", updatedInput: a.input } : { behavior: "deny", message: "The user denied this action." }));
  } catch (e) {
    return text(JSON.stringify({ behavior: "deny", message: `approval service unavailable: ${(e as Error).message}` }));
  }
});

await server.connect(new StdioServerTransport());
