import { StudioTurn } from "./studio";
import { z } from "zod";

/** Agents the system knows about. "mock" is an explicit fake used for development/tests. */
export const AgentId = z.enum(["mock", "claude-code", "claudexor"]);
export type AgentId = z.infer<typeof AgentId>;

export const ConversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  agent: AgentId,
  workspaceDir: z.string().nullable(),
  /** The project this chat belongs to (its "part_of" relation), if any. */
  workspaceId: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type Conversation = z.infer<typeof ConversationSchema>;

export const CreateConversationInput = z.object({
  title: z.string().min(1).max(200).default("New chat"),
  agent: AgentId.default("claude-code"),
  workspaceDir: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
});
export type CreateConversationInput = z.input<typeof CreateConversationInput>;

export const ToolCallSchema = z.object({
  id: z.string(),
  messageId: z.string(),
  name: z.string(),
  input: z.unknown(),
  output: z.string().nullable(),
  isError: z.boolean(),
  status: z.enum(["running", "completed"]),
});
export type ToolCall = z.infer<typeof ToolCallSchema>;

export const MessageStatus = z.enum(["streaming", "complete", "failed", "cancelled"]);
export const MessageSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  content: z.string(),
  status: MessageStatus,
  runId: z.string().nullable(),
  agent: AgentId.nullable(),
  createdAt: z.number(),
  toolCalls: z.array(ToolCallSchema).default([]),
});
export type Message = z.infer<typeof MessageSchema>;

export const RunStatus = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
export const RunSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  agent: AgentId,
  status: RunStatus,
  error: z.string().nullable(),
  assistantMessageId: z.string(),
  createdAt: z.number(),
});
export type Run = z.infer<typeof RunSchema>;

export const SendMessageInput = z.object({
  content: z.string().min(1).max(100_000),
  agent: AgentId.optional(),
  /** Explicit context selection (shown to the user beforehand via /api/context/preview). */
  contextRefs: z.array(z.object({ type: z.enum(["note", "task", "workspace", "canvas_node", "decision", "artifact"]), id: z.string() })).optional(),
  contextMode: z.enum(["selected", "workspace", "related", "global"]).optional(),
  /** Only for agent "claudexor": which harness/model/mode the engine should use for this turn. */
  engine: z.object({
    harness: z.string().min(1).max(40).optional(),
    model: z.string().min(1).max(120).optional(),
    mode: z.enum(["ask", "agent", "plan"]).optional(),
  }).optional(),
  /** Set while a Studio board is open: the agent gets a compact view of it and may change it. */
  studio: StudioTurn.optional(),
  /** The note open next to the chat: the agent gets its full text and may propose edits to it. */
  editNoteId: z.string().optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInput>;

/** Normalised events emitted by any agent adapter (subset of the planned set; grows by phase). */
export const AgentEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("session_created"), nativeSessionId: z.string() }),
  z.object({ type: z.literal("text_delta"), text: z.string() }),
  z.object({ type: z.literal("tool_call_started"), toolCallId: z.string(), name: z.string(), input: z.unknown() }),
  z.object({ type: z.literal("tool_call_completed"), toolCallId: z.string(), output: z.string(), isError: z.boolean() }),
  z.object({ type: z.literal("usage_updated"), inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number().optional() }),
  z.object({ type: z.literal("run_completed") }),
  z.object({ type: z.literal("run_failed"), message: z.string() }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

/** ---------- Runner protocol ---------- */
export const RunnerClaimInput = z.object({
  runnerId: z.string(),
  name: z.string(),
  agents: z.array(AgentId),
});
export type RunnerClaimInput = z.infer<typeof RunnerClaimInput>;

export const RunAssignmentSchema = z.object({
  runId: z.string(),
  conversationId: z.string(),
  agent: AgentId,
  prompt: z.string(),
  cwd: z.string().nullable(),
  /** Native session of THIS agent for this conversation, if one exists (resume). */
  nativeSessionId: z.string().nullable(),
  /** When switching agents there is no native session: prior turns are handed over as plain context. */
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
});
export type RunAssignment = z.infer<typeof RunAssignmentSchema>;

export const RunnerEventsInput = z.object({
  /** Monotonic per run; the server ignores already-seen seq (idempotent retries). */
  events: z.array(z.object({ seq: z.number().int(), event: AgentEventSchema })),
});
export type RunnerEventsInput = z.infer<typeof RunnerEventsInput>;

export const RunnerEventsResponse = z.object({ cancel: z.boolean() });

/** ---------- Realtime (WebSocket, server -> client) ---------- */
export const ServerEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("conversation.updated"), conversation: ConversationSchema }),
  z.object({ type: z.literal("message.created"), message: MessageSchema }),
  z.object({ type: z.literal("message.updated"), message: MessageSchema }),
  z.object({ type: z.literal("message.delta"), conversationId: z.string(), messageId: z.string(), text: z.string() }),
  z.object({ type: z.literal("tool_call.updated"), conversationId: z.string(), toolCall: ToolCallSchema }),
  z.object({ type: z.literal("run.updated"), run: RunSchema }),
  z.object({ type: z.literal("entity.changed"), entity: z.string(), id: z.string(), op: z.enum(["create", "update", "delete"]) }),
  z.object({ type: z.literal("studio.update"), docId: z.string(), update: z.string(), origin: z.string(), revision: z.number() }),
  z.object({ type: z.literal("approval.requested"), approval: z.object({ id: z.string(), runId: z.string(), toolName: z.string(), input: z.unknown(), status: z.string() }) }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;

/** A long-running job the user may want to see: an AI answer, a generated text (cover prompt) or picture. */
export const ActivitySchema = z.object({
  id: z.string(), kind: z.enum(["chat", "text", "image", "video"]), title: z.string(), startedAt: z.number(),
});
export type Activity = z.infer<typeof ActivitySchema>;

export const RunnerInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  agents: z.array(AgentId),
  lastSeenAt: z.number(),
  online: z.boolean(),
});
export type RunnerInfo = z.infer<typeof RunnerInfoSchema>;

export * from "./domain";
export * from "./studio";
