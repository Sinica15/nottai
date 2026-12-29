import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  agent: text("agent").notNull(),
  workspaceDir: text("workspace_dir"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const messages = sqliteTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id").notNull().references(() => conversations.id),
    role: text("role").notNull(),
    content: text("content").notNull(),
    status: text("status").notNull(),
    runId: text("run_id"),
    agent: text("agent"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("messages_conv_idx").on(t.conversationId, t.createdAt)],
);

export const toolCalls = sqliteTable("tool_calls", {
  id: text("id").primaryKey(), // native tool call id, scoped by run via composite uniqueness below
  runId: text("run_id").notNull(),
  messageId: text("message_id").notNull().references(() => messages.id),
  name: text("name").notNull(),
  input: text("input").notNull(), // JSON
  output: text("output"),
  isError: integer("is_error").notNull().default(0),
  status: text("status").notNull(),
});

export const runs = sqliteTable("runs", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull().references(() => conversations.id),
  agent: text("agent").notNull(),
  status: text("status").notNull(),
  error: text("error"),
  prompt: text("prompt").notNull(),
  assistantMessageId: text("assistant_message_id").notNull(),
  runnerId: text("runner_id"),
  lastSeq: integer("last_seq").notNull().default(0),
  cancelRequested: integer("cancel_requested").notNull().default(0),
  createdAt: integer("created_at").notNull(),
  lastEventAt: integer("last_event_at").notNull(),
});

/** One native agent session per (conversation, agent). Native sessions are NOT interchangeable between agents. */
export const agentSessions = sqliteTable(
  "agent_sessions",
  {
    conversationId: text("conversation_id").notNull(),
    agent: text("agent").notNull(),
    nativeSessionId: text("native_session_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.agent] })],
);

export const runners = sqliteTable("runners", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  agents: text("agents").notNull(), // JSON array
  lastSeenAt: integer("last_seen_at").notNull(),
});

// ================= Phase 2+ domain =================
const base = {
  id: text("id").primaryKey(),
  source: text("source").notNull().default("manual"), // manual|telegram|mcp|agent|import
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
};

export const attachments = sqliteTable("attachments", {
  id: text("id").primaryKey(),
  filename: text("filename").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  path: text("path").notNull(), // relative to FILES dir
  createdAt: integer("created_at").notNull(),
}, (t) => [index("attachments_sha_idx").on(t.sha256)]);

/** Raw captured input. Never mutated by classification: conversions create new entities + relations. */
export const inboxItems = sqliteTable("inbox_items", {
  ...base,
  kind: text("kind").notNull(), // text|url|file
  content: text("content").notNull().default(""),
  attachmentId: text("attachment_id"),
  status: text("status").notNull().default("new"), // new|processed|archived
  externalId: text("external_id"), // e.g. telegram:chat:msg, for idempotent import
  originalDate: integer("original_date"),
  provenance: text("provenance").notNull().default("{}"), // JSON
}, (t) => [index("inbox_status_idx").on(t.status), index("inbox_ext_idx").on(t.externalId)]);

export const notes = sqliteTable("notes", {
  ...base,
  kind: text("kind").notNull().default("note"), // note|idea|reference
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  status: text("status").notNull().default("active"), // active|archived
  sensitive: integer("sensitive").notNull().default(0), // 1 => never sent to AI context
});

export const noteRevisions = sqliteTable("note_revisions", {
  id: text("id").primaryKey(),
  noteId: text("note_id").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const workspaces = sqliteTable("workspaces", {
  ...base,
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  status: text("status").notNull().default("idea"), // idea|research|active|paused|done|dropped
  directoryPath: text("directory_path"),
  repositoryUrl: text("repository_url"),
  executionTarget: text("execution_target"),
  archived: integer("archived").notNull().default(0), // 1 => finished or dropped, hidden from the active list
  interest: integer("interest"), // 1..5 current personal interest, null = not rated
  coverId: text("cover_id"), // attachment id of the cover picture
  coverPrompt: text("cover_prompt"), // the image prompt the cover was made from (so it can be regenerated)
});

export const tasks = sqliteTable("tasks", {
  ...base,
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
  status: text("status").notNull().default("todo"), // todo|doing|done|cancelled
  priority: integer("priority").notNull().default(2), // 1 high .. 3 low
  dueAt: integer("due_at"),
  scheduledAt: integer("scheduled_at"),
  estimateMin: integer("estimate_min"),
  actualMin: integer("actual_min"),
  recurrence: text("recurrence"), // daily|weekly|monthly
  parentId: text("parent_id"),
  workspaceId: text("workspace_id"),
  milestone: text("milestone"),
  backlog: integer("backlog").notNull().default(0), // 1 => outside current scope freeze
  completedAt: integer("completed_at"),
});

export const calendarEvents = sqliteTable("calendar_events", {
  ...base,
  title: text("title").notNull(),
  startsAt: integer("starts_at").notNull(),
  endsAt: integer("ends_at").notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  recurrence: text("recurrence"),
  taskId: text("task_id"), // time-blocked task
  externalId: text("external_id"), // for google sync dedupe
  reminderMin: integer("reminder_min"),
});

export const decisions = sqliteTable("decisions", {
  ...base,
  workspaceId: text("workspace_id"),
  title: text("title").notNull(),
  rationale: text("rationale").notNull().default(""),
  status: text("status").notNull().default("accepted"),
});

export const artifacts = sqliteTable("artifacts", {
  ...base,
  workspaceId: text("workspace_id"),
  title: text("title").notNull(),
  kind: text("kind").notNull().default("markdown"),
  content: text("content").notNull().default(""),
  attachmentId: text("attachment_id"),
});

export const relations = sqliteTable("relations", {
  id: text("id").primaryKey(),
  fromType: text("from_type").notNull(),
  fromId: text("from_id").notNull(),
  toType: text("to_type").notNull(),
  toId: text("to_id").notNull(),
  kind: text("kind").notNull().default("related"), // related|derived_from|part_of|mentions|quote_of
  createdAt: integer("created_at").notNull(),
}, (t) => [index("rel_from_idx").on(t.fromType, t.fromId), index("rel_to_idx").on(t.toType, t.toId)]);

export const tags = sqliteTable("tags", {
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  tag: text("tag").notNull(),
}, (t) => [primaryKey({ columns: [t.entityType, t.entityId, t.tag] }), index("tags_tag_idx").on(t.tag)]);

export const canvases = sqliteTable("canvases", {
  ...base,
  title: text("title").notNull(),
  workspaceId: text("workspace_id"),
});

/** Layout (x,y,w,h) is stored here, separate from content of referenced entities. */
export const canvasNodes = sqliteTable("canvas_nodes", {
  id: text("id").primaryKey(),
  canvasId: text("canvas_id").notNull().references(() => canvases.id),
  type: text("type").notNull(), // card|quote|ref|group
  x: integer("x").notNull().default(0),
  y: integer("y").notNull().default(0),
  w: integer("w").notNull().default(260),
  h: integer("h").notNull().default(140),
  data: text("data").notNull().default("{}"), // JSON: text/title/quote provenance
  refType: text("ref_type"),
  refId: text("ref_id"),
  createdAt: integer("created_at").notNull(),
});

export const canvasEdges = sqliteTable("canvas_edges", {
  id: text("id").primaryKey(),
  canvasId: text("canvas_id").notNull().references(() => canvases.id),
  fromNode: text("from_node").notNull(),
  toNode: text("to_node").notNull(),
  label: text("label"),
});

export const processingJobs = sqliteTable("processing_jobs", {
  id: text("id").primaryKey(),
  type: text("type").notNull(), // transcribe|ocr|embed
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  attachmentId: text("attachment_id"),
  status: text("status").notNull().default("pending"), // pending|claimed|processing|completed|failed|cancelled
  attempts: integer("attempts").notNull().default(0),
  leaseUntil: integer("lease_until"),
  workerId: text("worker_id"),
  result: text("result"),
  error: text("error"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t) => [index("jobs_status_idx").on(t.status, t.type)]);

export const auditLog = sqliteTable("audit_log", {
  id: text("id").primaryKey(),
  at: integer("at").notNull(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: text("detail").notNull().default(""),
});

export const approvals = sqliteTable("approvals", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  toolName: text("tool_name").notNull(),
  input: text("input").notNull(),
  status: text("status").notNull().default("pending"), // pending|approved|denied
  createdAt: integer("created_at").notNull(),
});

/** Per-runner credentials (Phase 8). Only the sha256 of the token is stored; the plaintext is shown once at creation. */
export const runnerTokens = sqliteTable("runner_tokens", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at").notNull(),
  lastUsedAt: integer("last_used_at"),
  revokedAt: integer("revoked_at"),
});

/** Personal OS conversation <-> Claudexor thread. Claudexor owns native execution state; Personal OS owns the canonical history. */
export const engineThreads = sqliteTable("engine_threads", {
  conversationId: text("conversation_id").primaryKey().references(() => conversations.id),
  threadId: text("thread_id").notNull(),
  storeId: text("store_id").notNull(), // engine store identity at creation: detects a wiped/replaced engine volume
  workspaceRoot: text("workspace_root"), // container path the thread executes in (null = abstract, scope none)
  createdAt: integer("created_at").notNull(),
});

/** Personal OS run <-> Claudexor run, with the SSE cursor used to resume without duplicating events. */
export const engineRuns = sqliteTable("engine_runs", {
  runId: text("run_id").primaryKey().references(() => runs.id),
  engineRunId: text("engine_run_id"),
  threadId: text("thread_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  requestBody: text("request_body").notNull(), // exact turn body, so an uncertain submission can be replayed/looked up
  harness: text("harness"),
  model: text("model"),
  lastSeq: integer("last_seq").notNull().default(0),
});

/** Studio boards. `state` is the whole Yjs document (BlockSuite format), the single source of truth; editors are replicas. */
export const studioDocs = sqliteTable("studio_docs", {
  id: text("id").primaryKey(), title: text("title").notNull(), workspaceId: text("workspace_id"),
  state: text("state").notNull(), revision: integer("revision").notNull().default(0),
  createdAt: integer("created_at").notNull(), updatedAt: integer("updated_at").notNull(),
});
/** One AI (or MCP) change set: what was asked, what was applied, and how to undo it. */
export const studioBatches = sqliteTable("studio_batches", {
  id: text("id").primaryKey(), docId: text("doc_id").notNull(), actor: text("actor").notNull(), runId: text("run_id"),
  mode: text("mode").notNull(), status: text("status").notNull(), ops: text("ops").notNull().default("[]"),
  changes: text("changes").notNull().default("[]"), inverse: text("inverse").notNull().default("[]"), errors: text("errors").notNull().default("[]"),
  refs: text("refs").notNull().default("{}"), cursor: integer("cursor").notNull().default(0),
  createdAt: integer("created_at").notNull(), updatedAt: integer("updated_at").notNull(),
});
