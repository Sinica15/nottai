import { z } from "zod";

/** Studio: the typed protocol between AI agents and a BlockSuite board. Agents never touch Yjs directly. */
export const StudioNodeKind = z.enum(["idea", "statement", "interpretation", "question", "suggestion"]);
export type StudioNodeKind = z.infer<typeof StudioNodeKind>;
export const StudioEntityType = z.enum(["note", "task", "workspace", "inbox", "artifact", "conversation", "message", "attachment"]);
export type StudioEntityType = z.infer<typeof StudioEntityType>;

const ref = z.string().min(1).max(64), text = z.string().min(1).max(2000);
/** The web page a card's fact came from. Only http(s): the link is opened on click. */
const url = z.string().max(2000).regex(/^https?:\/\/\S+$/i);
export const StudioOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("node"), ref: ref.optional(), text, kind: StudioNodeKind.default("idea"), group: ref.optional(), url: url.optional(), source: z.object({ conversationId: z.string(), messageId: z.string() }).optional() }),
  z.object({ op: z.literal("update"), id: ref, text: text.optional(), kind: StudioNodeKind.optional(), group: ref.optional(), url: url.optional() }),
  z.object({ op: z.literal("delete"), id: ref }),
  z.object({ op: z.literal("edge"), from: ref, to: ref, label: z.string().max(200).default("") }),
  z.object({ op: z.literal("group"), ref: ref.optional(), title: z.string().min(1).max(200), nodes: z.array(ref).default([]) }),
  z.object({ op: z.literal("move"), id: ref, x: z.number().finite(), y: z.number().finite() }),
  z.object({ op: z.literal("ref"), ref: ref.optional(), entityType: StudioEntityType, entityId: z.string().min(1), group: ref.optional() }),
  z.object({ op: z.literal("layout"), algorithm: z.enum(["layered", "tree", "grid"]).default("layered"), ids: z.array(ref).optional() }),
  z.object({ op: z.literal("title"), title: z.string().min(1).max(200) }),
  z.object({ op: z.literal("task"), title: z.string().min(1).max(300), from: ref.optional() }),
  z.object({ op: z.literal("search"), query: z.string().min(1).max(200) }),
]);
export type StudioOp = z.infer<typeof StudioOp>;

export const StudioMode = z.enum(["discuss", "suggest", "edit"]);
export type StudioMode = z.infer<typeof StudioMode>;
export const StudioScope = z.enum(["selection", "neighbors", "group", "board", "project"]);
export type StudioScope = z.infer<typeof StudioScope>;
/** Attached to a chat message while a board is open. */
export const StudioTurn = z.object({ docId: z.string(), selection: z.array(z.string()).max(200).default([]), scope: StudioScope.default("board"), mode: StudioMode.default("edit") });
export type StudioTurn = z.infer<typeof StudioTurn>;

export const StudioDocSchema = z.object({ id: z.string(), title: z.string(), workspaceId: z.string().nullable(), revision: z.number(), createdAt: z.number(), updatedAt: z.number() });
export type StudioDoc = z.infer<typeof StudioDocSchema>;
export const StudioDocCreate = z.object({ title: z.string().min(1).max(200).default("Новая доска"), workspaceId: z.string().nullable().default(null) });
export const StudioDocPatch = z.object({ title: z.string().min(1).max(200), workspaceId: z.string().nullable() }).partial();
export const StudioApply = z.object({ ops: z.array(z.unknown()).min(1).max(200), mode: StudioMode.default("edit"), idempotencyKey: z.string().max(100).optional() });
export interface StudioChange { kind: "add" | "change" | "remove" | "task"; id: string; label: string }
export interface StudioBatch { id: string; docId: string; actor: string; runId: string | null; status: "applied" | "proposed" | "rejected" | "undone"; changes: StudioChange[]; errors: string[]; createdAt: number }
