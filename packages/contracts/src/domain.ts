import { z } from "zod";

const ts = z.number();
const nn = <T extends z.ZodTypeAny>(s: T) => s.nullable();

export const EntityType = z.enum([
  "inbox", "note", "task", "workspace", "event", "decision", "artifact", "canvas", "conversation", "message", "attachment",
]);
export type EntityType = z.infer<typeof EntityType>;

export const AttachmentSchema = z.object({ id: z.string(), filename: z.string(), mime: z.string(), size: z.number(), sha256: z.string(), createdAt: ts });
export type Attachment = z.infer<typeof AttachmentSchema>;

export const InboxItemSchema = z.object({
  id: z.string(), source: z.string(), createdAt: ts, updatedAt: ts,
  kind: z.enum(["text", "url", "file"]), content: z.string(), attachmentId: nn(z.string()),
  status: z.enum(["new", "processed", "archived"]), externalId: nn(z.string()), originalDate: nn(ts), provenance: z.string(),
});
export type InboxItem = z.infer<typeof InboxItemSchema>;
export const InboxCreate = z.object({
  text: z.string().min(1).max(200_000),
  source: z.string().default("manual"),
  tags: z.array(z.string()).default([]),
});
export const InboxConvert = z.object({
  to: z.enum(["note", "idea", "reference", "task"]),
  title: z.string().min(1).max(300).optional(),
  /** Keep the original creation time when converting imported items. */
  createdAt: z.number().int().optional(),
});

export const NoteKind = z.enum(["note", "idea", "reference"]);
export const NoteSchema = z.object({
  id: z.string(), source: z.string(), createdAt: ts, updatedAt: ts,
  kind: NoteKind, title: z.string(), body: z.string(), status: z.enum(["active", "archived"]), sensitive: z.number(),
  tags: z.array(z.string()).default([]),
});
export type Note = z.infer<typeof NoteSchema>;
export const NoteCreate = z.object({
  kind: NoteKind.default("note"), title: z.string().min(1).max(300), body: z.string().default(""),
  sensitive: z.boolean().default(false), tags: z.array(z.string()).default([]), source: z.string().default("manual"),
});
export const NoteUpdate = z.object({
  kind: NoteKind, title: z.string().min(1).max(300), body: z.string(), status: z.enum(["active", "archived"]),
  sensitive: z.boolean(), tags: z.array(z.string()),
}).partial();

export const WorkspaceSchema = z.object({
  id: z.string(), source: z.string(), createdAt: ts, updatedAt: ts, title: z.string(), description: z.string(),
  status: z.enum(["idea", "research", "active", "paused", "done", "dropped"]), directoryPath: nn(z.string()), repositoryUrl: nn(z.string()),
  executionTarget: nn(z.string()), archived: z.number(), interest: nn(z.number().int().min(1).max(5)),
  /** Attachment id of the cover picture (generated locally from a prompt, or any uploaded image). */
  coverId: nn(z.string()), coverPrompt: nn(z.string()),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;
export const WorkspaceCreate = z.object({
  title: z.string().min(1).max(300), description: z.string().default(""),
  status: WorkspaceSchema.shape.status.default("idea"), source: z.string().default("manual"),
});
export const WorkspaceUpdate = z.object({
  title: z.string().min(1).max(300), description: z.string(), status: WorkspaceSchema.shape.status,
  directoryPath: z.string().nullable(), repositoryUrl: z.string().nullable(), executionTarget: z.string().nullable(),
  archived: z.boolean(), interest: z.number().int().min(1).max(5).nullable(),
  coverId: z.string().nullable(), coverPrompt: z.string().max(2000).nullable(),
}).partial();

export const TaskSchema = z.object({
  id: z.string(), source: z.string(), createdAt: ts, updatedAt: ts, title: z.string(), notes: z.string(),
  status: z.enum(["todo", "doing", "done", "cancelled"]), priority: z.number(), dueAt: nn(ts), scheduledAt: nn(ts),
  estimateMin: nn(z.number()), actualMin: nn(z.number()), recurrence: nn(z.enum(["daily", "weekly", "monthly"])),
  parentId: nn(z.string()), workspaceId: nn(z.string()), milestone: nn(z.string()), backlog: z.number(), completedAt: nn(ts),
});
export type Task = z.infer<typeof TaskSchema>;
export const TaskCreate = z.object({
  title: z.string().min(1).max(300), notes: z.string().default(""), priority: z.number().int().min(1).max(3).default(2),
  dueAt: z.number().nullable().default(null), scheduledAt: z.number().nullable().default(null),
  estimateMin: z.number().int().nullable().default(null), recurrence: TaskSchema.shape.recurrence.default(null),
  parentId: z.string().nullable().default(null), workspaceId: z.string().nullable().default(null),
  milestone: z.string().nullable().default(null), backlog: z.boolean().default(false), source: z.string().default("manual"),
});
export const TaskUpdate = z.object({
  title: z.string().min(1).max(300), notes: z.string(), status: TaskSchema.shape.status, priority: z.number().int().min(1).max(3),
  dueAt: z.number().nullable(), scheduledAt: z.number().nullable(), estimateMin: z.number().int().nullable(),
  actualMin: z.number().int().nullable(), recurrence: TaskSchema.shape.recurrence, parentId: z.string().nullable(),
  workspaceId: z.string().nullable(), milestone: z.string().nullable(), backlog: z.boolean(),
}).partial();

export const EventSchema = z.object({
  id: z.string(), source: z.string(), createdAt: ts, updatedAt: ts, title: z.string(), startsAt: ts, endsAt: ts, timezone: z.string(),
  recurrence: nn(z.enum(["daily", "weekly", "monthly"])), taskId: nn(z.string()), externalId: nn(z.string()), reminderMin: nn(z.number()),
});
export type CalendarEvent = z.infer<typeof EventSchema>;
export const EventCreate = z.object({
  title: z.string().min(1).max(300), startsAt: z.number(), endsAt: z.number(), timezone: z.string().default("UTC"),
  recurrence: EventSchema.shape.recurrence.default(null), taskId: z.string().nullable().default(null),
  reminderMin: z.number().int().nullable().default(null), source: z.string().default("manual"), externalId: z.string().nullable().default(null),
}).refine((e) => e.endsAt >= e.startsAt, "endsAt must be >= startsAt");
export const EventUpdate = z.object({
  title: z.string().min(1), startsAt: z.number(), endsAt: z.number(), timezone: z.string(),
  recurrence: EventSchema.shape.recurrence, taskId: z.string().nullable(), reminderMin: z.number().nullable(),
}).partial();

export const DecisionCreate = z.object({ workspaceId: z.string().nullable().default(null), title: z.string().min(1), rationale: z.string().default("") });
export const ArtifactCreate = z.object({
  workspaceId: z.string().nullable().default(null), title: z.string().min(1), kind: z.string().default("markdown"), content: z.string().default(""),
  source: z.string().default("manual"),
});

export const RelationCreate = z.object({
  fromType: EntityType, fromId: z.string(), toType: EntityType, toId: z.string(),
  kind: z.enum(["related", "derived_from", "part_of", "mentions", "quote_of", "depends_on"]).default("related"),
});
export const RelationSchema = RelationCreate.extend({ id: z.string(), createdAt: ts });
export type Relation = z.infer<typeof RelationSchema>;
export const TagsInput = z.object({ entityType: EntityType, entityId: z.string(), tags: z.array(z.string().min(1).max(60)) });

/** `conversationId` comes with message hits: a message is opened inside its chat. */
export const SearchHit = z.object({ type: EntityType, id: z.string(), title: z.string(), snippet: z.string(), conversationId: z.string().optional() });
export type SearchHit = z.infer<typeof SearchHit>;

/** ---- Canvas ---- */
export const CanvasNodeSchema = z.object({
  id: z.string(), canvasId: z.string(), type: z.enum(["card", "quote", "ref", "group"]),
  x: z.number(), y: z.number(), w: z.number(), h: z.number(), data: z.string(), refType: nn(z.string()), refId: nn(z.string()), createdAt: ts,
});
export type CanvasNode = z.infer<typeof CanvasNodeSchema>;
export const CanvasEdgeSchema = z.object({ id: z.string(), canvasId: z.string(), fromNode: z.string(), toNode: z.string(), label: nn(z.string()) });
export type CanvasEdge = z.infer<typeof CanvasEdgeSchema>;
export const CanvasSchema = z.object({ id: z.string(), title: z.string(), workspaceId: nn(z.string()), createdAt: ts, updatedAt: ts, source: z.string() });
export type Canvas = z.infer<typeof CanvasSchema>;
export const CanvasCreate = z.object({ title: z.string().min(1).default("Canvas"), workspaceId: z.string().nullable().default(null), source: z.string().default("manual") });
export const NodeCreate = z.object({
  type: CanvasNodeSchema.shape.type.default("card"), x: z.number().default(0), y: z.number().default(0),
  w: z.number().default(260), h: z.number().default(140), text: z.string().default(""), title: z.string().optional(),
  refType: z.string().nullable().default(null), refId: z.string().nullable().default(null),
});
export const NodeUpdate = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number(), text: z.string(), title: z.string() }).partial();
/** Quote extracted from an AI message. Snapshot is stored so provenance survives message edits. */
export const QuoteCreate = z.object({
  messageId: z.string(), start: z.number().int().min(0), end: z.number().int().min(1), x: z.number().default(0), y: z.number().default(0),
}).refine((q) => q.end > q.start, "empty range");
export const EdgeCreate = z.object({ fromNode: z.string(), toNode: z.string(), label: z.string().nullable().default(null) });

/** ---- Context ---- */
export const ContextRef = z.object({ type: z.enum(["note", "task", "workspace", "canvas_node", "decision", "artifact"]), id: z.string() });
export type ContextRef = z.infer<typeof ContextRef>;
export const ContextPreviewInput = z.object({
  refs: z.array(ContextRef).default([]),
  workspaceId: z.string().nullable().default(null),
  mode: z.enum(["selected", "workspace", "related", "global"]).default("selected"),
  query: z.string().optional(),
});
export const ContextPreview = z.object({
  items: z.array(z.object({ type: z.string(), id: z.string(), title: z.string(), chars: z.number() })),
  excluded: z.array(z.object({ type: z.string(), id: z.string(), title: z.string(), reason: z.string() })),
  text: z.string(),
});
export type ContextPreview = z.infer<typeof ContextPreview>;

/** ---- Processing queue ---- */
export const JobSchema = z.object({
  id: z.string(), type: z.enum(["transcribe", "ocr", "embed"]), entityType: z.string(), entityId: z.string(), attachmentId: nn(z.string()),
  status: z.enum(["pending", "claimed", "processing", "completed", "failed", "cancelled"]), attempts: z.number(),
  leaseUntil: nn(ts), workerId: nn(z.string()), result: nn(z.string()), error: nn(z.string()), createdAt: ts, updatedAt: ts,
});
export type Job = z.infer<typeof JobSchema>;

/** Titles are plain text: `[label](url)` becomes `label`, including a link cut off by the length limit. */
export const plainTitle = (s: string): string =>
  s.replace(/!?\[([^\]]*)\]\(([^()\s]*(?:\([^()\s]*\))?[^()\s]*)\)/g, (_m, label: string, url: string) => label || url)
    .replace(/!?\[([^\]]*)\]\([^)]*$/, "$1")
    .replace(/^\[(?=[^\]]*$)/, "")
    .trim();

/** A chart written into an answer or a note as a ```chart fenced JSON block. */
export const ChartSpec = z.object({
  type: z.enum(["bar", "line"]),
  title: z.string().max(120).optional(),
  unit: z.string().max(20).optional(),
  labels: z.array(z.string().max(80)).min(1).max(60),
  series: z.array(z.object({ name: z.string().max(60), data: z.array(z.number().nullable()) })).min(1).max(8),
}).refine((c) => c.series.every((s) => s.data.length === c.labels.length), { message: "data must match labels" });
export type ChartSpec = z.infer<typeof ChartSpec>;

/** One proposed change of a note, a JSON line of a ```note block. Nothing is applied until the user accepts it. */
export const NoteEditOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("replace"), find: z.string().min(1), text: z.string() }),
  z.object({ op: z.literal("append"), text: z.string().min(1) }),
  z.object({ op: z.literal("rewrite"), text: z.string().min(1) }),
]);
export type NoteEditOp = z.infer<typeof NoteEditOp>;
