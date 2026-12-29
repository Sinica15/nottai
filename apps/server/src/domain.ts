import {
  ArtifactCreate, CanvasCreate, ContextPreviewInput, DecisionCreate, EdgeCreate, EventCreate, EventUpdate, InboxConvert, InboxCreate, plainTitle,
  NodeCreate, NodeUpdate, NoteCreate, NoteUpdate, QuoteCreate, RelationCreate, TagsInput, TaskCreate, TaskUpdate, WorkspaceCreate, WorkspaceUpdate,
} from "@pos/contracts";
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import { buildContext, looksSecret } from "./context";
import type { Db } from "./db";
import type { Hub } from "./hub";
import * as t from "./schema";
import type { SearchIndex } from "./search";
import type { FileStorage } from "./storage";

const now = () => Date.now();
const id = () => crypto.randomUUID();
export const DAY = 86_400_000;

export interface DomainDeps { db: Db; hub: Hub; search: SearchIndex; files: FileStorage }

export function addRecurrence(ts: number, rule: string): number {
  const d = new Date(ts);
  if (rule === "daily") d.setUTCDate(d.getUTCDate() + 1);
  else if (rule === "weekly") d.setUTCDate(d.getUTCDate() + 7);
  else if (rule === "monthly") d.setUTCMonth(d.getUTCMonth() + 1);
  return d.getTime();
}

export function registerDomain(app: FastifyInstance, { db, hub, search, files }: DomainDeps) {
  const emit = (entity: string, eid: string, op: "create" | "update" | "delete" = "update") =>
    hub.broadcast({ type: "entity.changed", entity, id: eid, op });
  const bad = (reply: FastifyReply, msg: string) => reply.code(400).send({ error: msg });
  const nf = (reply: FastifyReply) => reply.code(404).send({ error: "not found" });

  // ---- tags ----
  const getTags = (type: string, eid: string) =>
    db.select({ tag: t.tags.tag }).from(t.tags).where(and(eq(t.tags.entityType, type), eq(t.tags.entityId, eid))).all().map((r) => r.tag);
  const setTags = (type: string, eid: string, tags: string[]) => {
    db.delete(t.tags).where(and(eq(t.tags.entityType, type), eq(t.tags.entityId, eid))).run();
    for (const tag of new Set(tags.map((x) => x.trim().toLowerCase()).filter(Boolean)))
      db.insert(t.tags).values({ entityType: type, entityId: eid, tag }).run();
  };
  app.put("/api/tags", async (req, reply) => {
    const i = TagsInput.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    setTags(i.data.entityType, i.data.entityId, i.data.tags); emit(i.data.entityType, i.data.entityId);
    return { tags: getTags(i.data.entityType, i.data.entityId) };
  });
  /** Tag cloud; `?entityType=note|task|inbox|...` restricts it to tags actually used on that kind of entity. */
  app.get<{ Querystring: { entityType?: string } }>("/api/tags", async (req) => {
    const q = db.select({ tag: t.tags.tag, count: sql<number>`count(*)` }).from(t.tags);
    return (req.query.entityType ? q.where(eq(t.tags.entityType, req.query.entityType)) : q).groupBy(t.tags.tag).orderBy(desc(sql`count(*)`)).all();
  });

  // ---- relations ----
  app.post("/api/relations", async (req, reply) => {
    const i = RelationCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const dup = db.select().from(t.relations).where(and(eq(t.relations.fromType, i.data.fromType), eq(t.relations.fromId, i.data.fromId),
      eq(t.relations.toType, i.data.toType), eq(t.relations.toId, i.data.toId), eq(t.relations.kind, i.data.kind))).get();
    if (dup) return dup;
    const row = { id: id(), ...i.data, createdAt: now() };
    db.insert(t.relations).values(row).run(); emit("relation", row.id, "create");
    return row;
  });
  app.get<{ Querystring: { type: string; id: string } }>("/api/relations", async (req) =>
    db.select().from(t.relations).where(or(
      and(eq(t.relations.fromType, req.query.type), eq(t.relations.fromId, req.query.id)),
      and(eq(t.relations.toType, req.query.type), eq(t.relations.toId, req.query.id)))).all());
  app.delete<{ Params: { id: string } }>("/api/relations/:id", async (req) => { db.delete(t.relations).where(eq(t.relations.id, req.params.id)).run(); return { ok: true }; });

  const relate = (fromType: string, fromId: string, toType: string, toId: string, kind = "derived_from") =>
    db.insert(t.relations).values({ id: id(), fromType, fromId, toType, toId, kind, createdAt: now() }).run();

  // ---- search ----
  /** Secrets are for the user only: the MCP token (i.e. AI agents) never sees them. */
  const forAgent = (req: unknown) => (req as { actor?: string }).actor === "mcp";
  const secretInbox = (i: { id: string; content: string }) => getTags("inbox", i.id).includes("sensitive") || looksSecret(i.content);
  const secretNote = (n: { sensitive: number; title: string; body: string }) => !!n.sensitive || looksSecret(n.title + "\n" + n.body);
  const secretHit = (type: string, entityId: string) => {
    if (type === "note") { const n = db.select().from(t.notes).where(eq(t.notes.id, entityId)).get(); return !!n && secretNote(n); }
    if (type === "inbox") { const i = db.select().from(t.inboxItems).where(eq(t.inboxItems.id, entityId)).get(); return !!i && secretInbox(i); }
    return false;
  };
  app.get<{ Querystring: { q?: string } }>("/api/search", async (req) => {
    const hits = search.search(req.query.q ?? "").map((h) => h.type === "message"
      ? { ...h, conversationId: db.select().from(t.messages).where(eq(t.messages.id, h.id)).get()?.conversationId } : h);
    return forAgent(req) ? hits.filter((h) => !secretHit(h.type, h.id)) : hits;
  });

  // ---- notes ----
  const withTags = <T extends { id: string }>(type: string, row: T) => ({ ...row, tags: getTags(type, row.id) });
  const indexNote = (n: typeof t.notes.$inferSelect) => search.upsert("note", n.id, n.title, n.body);
  const createNote = (i: ReturnType<typeof NoteCreate.parse>) => {
    const ts = now();
    const row = { id: id(), source: i.source, createdAt: ts, updatedAt: ts, kind: i.kind, title: i.title, body: i.body, status: "active", sensitive: i.sensitive ? 1 : 0 };
    db.insert(t.notes).values(row).run(); setTags("note", row.id, i.tags); indexNote(row); emit("note", row.id, "create");
    return row;
  };
  app.post("/api/notes", async (req, reply) => {
    const i = NoteCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    return withTags("note", createNote(i.data));
  });
  app.get<{ Querystring: { kind?: string; tag?: string; status?: string } }>("/api/notes", async (req) => {
    let rows = db.select().from(t.notes).where(eq(t.notes.status, req.query.status ?? "active")).orderBy(desc(t.notes.updatedAt)).all();
    if (req.query.kind) rows = rows.filter((r) => r.kind === req.query.kind);
    if (forAgent(req)) rows = rows.filter((r) => !secretNote(r));
    let out = rows.map((r) => withTags("note", r));
    if (req.query.tag) out = out.filter((r) => r.tags.includes(req.query.tag!.toLowerCase()));
    return out;
  });
  app.get<{ Params: { id: string } }>("/api/notes/:id", async (req, reply) => {
    const n = db.select().from(t.notes).where(eq(t.notes.id, req.params.id)).get();
    return n && !(forAgent(req) && secretNote(n)) ? withTags("note", n) : nf(reply);
  });
  app.patch<{ Params: { id: string } }>("/api/notes/:id", async (req, reply) => {
    const i = NoteUpdate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const cur = db.select().from(t.notes).where(eq(t.notes.id, req.params.id)).get(); if (!cur) return nf(reply);
    const { tags, sensitive, ...rest } = i.data;
    if ((rest.title !== undefined && rest.title !== cur.title) || (rest.body !== undefined && rest.body !== cur.body))
      db.insert(t.noteRevisions).values({ id: id(), noteId: cur.id, title: cur.title, body: cur.body, createdAt: now() }).run();
    db.update(t.notes).set({ ...rest, ...(sensitive === undefined ? {} : { sensitive: sensitive ? 1 : 0 }), updatedAt: now() }).where(eq(t.notes.id, cur.id)).run();
    if (tags) setTags("note", cur.id, tags);
    const n = db.select().from(t.notes).where(eq(t.notes.id, cur.id)).get()!; indexNote(n); emit("note", cur.id);
    return withTags("note", n);
  });
  app.get<{ Params: { id: string } }>("/api/notes/:id/revisions", async (req, reply) => {
    if (forAgent(req) && secretHit("note", req.params.id)) return nf(reply);
    return db.select().from(t.noteRevisions).where(eq(t.noteRevisions.noteId, req.params.id)).orderBy(desc(t.noteRevisions.createdAt)).all();
  });
  app.delete<{ Params: { id: string }; Querystring: { permanent?: string } }>("/api/notes/:id", async (req, reply) => {
    if (req.query.permanent === "1") { // only from the archive; the MCP token cannot DELETE at all
      const n = db.select().from(t.notes).where(eq(t.notes.id, req.params.id)).get(); if (!n) return nf(reply);
      if (n.status !== "archived") return reply.code(409).send({ error: "archive the note before deleting it permanently" });
      db.transaction((tx) => {
        tx.delete(t.tags).where(and(eq(t.tags.entityType, "note"), eq(t.tags.entityId, n.id))).run();
        tx.delete(t.relations).where(or(and(eq(t.relations.fromType, "note"), eq(t.relations.fromId, n.id)), and(eq(t.relations.toType, "note"), eq(t.relations.toId, n.id)))).run();
        tx.delete(t.noteRevisions).where(eq(t.noteRevisions.noteId, n.id)).run();
        tx.delete(t.notes).where(eq(t.notes.id, n.id)).run();
      });
      search.remove("note", n.id); emit("note", n.id, "delete"); return { ok: true, deleted: true };
    }
    // Soft-archive: nothing is destroyed.
    db.update(t.notes).set({ status: "archived", updatedAt: now() }).where(eq(t.notes.id, req.params.id)).run();
    search.remove("note", req.params.id); emit("note", req.params.id, "delete"); return { ok: true, archived: true };
  });

  // ---- attachments + inbox ----
  const jobTypeFor = (mime: string) => (mime.startsWith("audio/") || mime.startsWith("video/") ? "transcribe" : mime.startsWith("image/") ? "ocr" : null);
  const enqueue = (type: string, entityType: string, entityId: string, attachmentId: string) => {
    if (db.select().from(t.processingJobs).where(and(eq(t.processingJobs.type, type), eq(t.processingJobs.attachmentId, attachmentId), eq(t.processingJobs.entityId, entityId))).get()) return;
    const ts = now();
    db.insert(t.processingJobs).values({ id: id(), type, entityType, entityId, attachmentId, createdAt: ts, updatedAt: ts }).run();
  };

  const createInbox = (o: { kind: "text" | "url" | "file"; content: string; source: string; attachmentId?: string | null; externalId?: string | null; originalDate?: number | null; provenance?: unknown; tags?: string[] }) => {
    const ts = now();
    const row = {
      id: id(), source: o.source, createdAt: ts, updatedAt: ts, kind: o.kind, content: o.content, attachmentId: o.attachmentId ?? null, status: "new",
      externalId: o.externalId ?? null, originalDate: o.originalDate ?? null, provenance: JSON.stringify(o.provenance ?? {}),
    };
    db.insert(t.inboxItems).values(row).run();
    if (o.tags?.length) setTags("inbox", row.id, o.tags);
    search.upsert("inbox", row.id, o.content.slice(0, 60), o.content);
    if (o.attachmentId) {
      const a = db.select().from(t.attachments).where(eq(t.attachments.id, o.attachmentId)).get();
      const jt = a && jobTypeFor(a.mime); if (jt) enqueue(jt, "inbox", row.id, a!.id);
    }
    emit("inbox", row.id, "create");
    return row;
  };
  (app as any).pos = { createInbox, createNote, enqueue, setTags, search, db, relate, emit };

  app.post("/api/inbox", async (req, reply) => {
    const i = InboxCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const kind = /^https?:\/\/\S+$/.test(i.data.text.trim()) ? "url" : "text";
    return createInbox({ kind, content: i.data.text, source: i.data.source, tags: i.data.tags });
  });
  app.post("/api/inbox/upload", async (req, reply) => {
    const file = await (req as any).file();
    if (!file) return bad(reply, "no file");
    const { path, sha256, size } = await files.put(file.file);
    if (file.file.truncated) return bad(reply, "file too large");
    const existing = db.select().from(t.attachments).where(eq(t.attachments.sha256, sha256)).get();
    const att = existing ?? { id: id(), filename: file.filename, mime: file.mimetype, size, sha256, path, createdAt: now() };
    if (!existing) db.insert(t.attachments).values(att).run();
    return createInbox({ kind: "file", content: file.filename, source: "manual", attachmentId: att.id, provenance: { filename: file.filename } });
  });
  // ---- idempotent import (Telegram etc.): dedup by externalId, original date/provenance preserved ----
  app.post("/api/import/check", async (req) => {
    const ids = ((req.body ?? {}) as { externalIds?: string[] }).externalIds ?? [];
    const existing: string[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      existing.push(...db.select({ e: t.inboxItems.externalId }).from(t.inboxItems).where(inArray(t.inboxItems.externalId, chunk)).all().map((r) => r.e!));
    }
    return { existing };
  });
  app.post("/api/import/item", async (req, reply) => {
    const f: Record<string, string> = {}; let attId: string | null = null; let fname = "";
    for await (const part of (req as any).parts()) {
      if (part.type === "file") {
        const { path, sha256, size } = await files.put(part.file);
        const ex = db.select().from(t.attachments).where(eq(t.attachments.sha256, sha256)).get();
        const att = ex ?? { id: id(), filename: part.filename, mime: part.mimetype, size, sha256, path, createdAt: now() };
        if (!ex) db.insert(t.attachments).values(att).run();
        attId = att.id; fname = part.filename;
      } else f[part.fieldname] = String(part.value);
    }
    if (!f.externalId) return bad(reply, "externalId required");
    const dup = db.select().from(t.inboxItems).where(eq(t.inboxItems.externalId, f.externalId)).get();
    if (dup) return { status: "duplicate", id: dup.id, attachmentId: dup.attachmentId };
    const text = f.text ?? "";
    const item = createInbox({
      kind: attId ? "file" : /^https?:\/\/\S+$/.test(text.trim()) ? "url" : "text", content: attId ? [fname, text].filter(Boolean).join("\n") : text,
      source: f.source ?? "import", attachmentId: attId, externalId: f.externalId, originalDate: f.originalDate ? Number(f.originalDate) : null,
      provenance: f.provenance ? JSON.parse(f.provenance) : {}, tags: f.tags ? JSON.parse(f.tags) : [],
    });
    return { status: "created", id: item.id, attachmentId: attId };
  });
  /** Plain upload for the editor (paste/drop an image): content-addressed, deduplicated, returns the attachment to embed. */
  app.post("/api/attachments", async (req, reply) => {
    const part = await (req as any).file(); if (!part) return bad(reply, "file required");
    const { path, sha256, size } = await files.put(part.file);
    const ex = db.select().from(t.attachments).where(eq(t.attachments.sha256, sha256)).get();
    const att = ex ?? { id: id(), filename: part.filename, mime: part.mimetype, size, sha256, path, createdAt: now() };
    if (!ex) db.insert(t.attachments).values(att).run();
    return { id: att.id, filename: att.filename, mime: att.mime, size: att.size };
  });
  app.get<{ Params: { id: string } }>("/api/attachments/:id/info", async (req, reply) => {
    const a = db.select().from(t.attachments).where(eq(t.attachments.id, req.params.id)).get(); if (!a) return nf(reply);
    return { id: a.id, filename: a.filename, mime: a.mime, size: a.size, createdAt: a.createdAt };
  });
  app.get<{ Params: { id: string } }>("/api/attachments/:id", async (req, reply) => {
    const a = db.select().from(t.attachments).where(eq(t.attachments.id, req.params.id)).get();
    if (!a || !files.exists(a.path)) return nf(reply);
    return reply.header("content-type", a.mime).header("content-disposition", `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`).send(files.open(a.path));
  });
  app.get<{ Querystring: { status?: string } }>("/api/inbox", async (req) => {
    const rows = db.select().from(t.inboxItems).where(eq(t.inboxItems.status, req.query.status ?? "new")).orderBy(desc(t.inboxItems.createdAt)).all();
    return (forAgent(req) ? rows.filter((r) => !secretInbox(r)) : rows).map((r) => withTags("inbox", r));
  });
  app.patch<{ Params: { id: string } }>("/api/inbox/:id", async (req, reply) => {
    const status = (req.body as any)?.status;
    if (!["new", "processed", "archived"].includes(status)) return bad(reply, "bad status");
    db.update(t.inboxItems).set({ status, updatedAt: now() }).where(eq(t.inboxItems.id, req.params.id)).run(); emit("inbox", req.params.id); return { ok: true };
  });
  /** Explicit, permanent removal of one inbox item (the only hard delete; the UI asks for confirmation). Attachment files and derived notes/tasks are left untouched. */
  app.delete<{ Params: { id: string } }>("/api/inbox/:id", async (req, reply) => {
    const item = db.select().from(t.inboxItems).where(eq(t.inboxItems.id, req.params.id)).get(); if (!item) return nf(reply);
    db.delete(t.tags).where(and(eq(t.tags.entityType, "inbox"), eq(t.tags.entityId, item.id))).run();
    db.delete(t.relations).where(or(and(eq(t.relations.fromType, "inbox"), eq(t.relations.fromId, item.id)), and(eq(t.relations.toType, "inbox"), eq(t.relations.toId, item.id)))).run();
    db.delete(t.processingJobs).where(and(eq(t.processingJobs.entityType, "inbox"), eq(t.processingJobs.entityId, item.id), eq(t.processingJobs.status, "queued"))).run();
    db.delete(t.inboxItems).where(eq(t.inboxItems.id, item.id)).run();
    search.remove("inbox", item.id); emit("inbox", item.id, "delete"); return { ok: true, deleted: true };
  });
  /** Conversion never mutates the original: it creates a new entity, a derived_from relation, and marks the inbox item processed. */
  app.post<{ Params: { id: string } }>("/api/inbox/:id/convert", async (req, reply) => {
    const i = InboxConvert.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const item = db.select().from(t.inboxItems).where(eq(t.inboxItems.id, req.params.id)).get(); if (!item) return nf(reply);
    const title = i.data.title ?? (plainTitle(item.content.split("\n")[0] ?? "") || "Untitled").slice(0, 80);
    let created: { type: string; id: string };
    const tags = getTags("inbox", item.id);
    const sensitive = tags.includes("sensitive");
    // Tasks have no sensitive flag, so a secret turned into a task would reach AI context.
    if (sensitive && i.data.to === "task") return bad(reply, "a sensitive item cannot become a task");
    if (i.data.to === "task") {
      const ts = now(); const tid = id();
      db.insert(t.tasks).values({ id: tid, source: item.source, createdAt: i.data.createdAt ?? ts, updatedAt: ts, title, notes: item.content }).run();
      setTags("task", tid, getTags("inbox", item.id));
      search.upsert("task", tid, title, item.content); created = { type: "task", id: tid }; emit("task", tid, "create");
    } else {
      const n = createNote({ kind: i.data.to, title, body: item.content, sensitive, tags, source: item.source });
      if (i.data.createdAt) db.update(t.notes).set({ createdAt: i.data.createdAt }).where(eq(t.notes.id, n.id)).run();
      created = { type: "note", id: n.id };
    }
    relate(created.type, created.id, "inbox", item.id, "derived_from");
    if (item.attachmentId) relate(created.type, created.id, "attachment", item.attachmentId, "derived_from");
    db.update(t.inboxItems).set({ status: "processed", updatedAt: now() }).where(eq(t.inboxItems.id, item.id)).run(); emit("inbox", item.id);
    return created;
  });

  // ---- workspaces ----
  const idxWs = (w: typeof t.workspaces.$inferSelect) => search.upsert("workspace", w.id, w.title, w.description);
  app.post("/api/workspaces", async (req, reply) => {
    const i = WorkspaceCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const ts = now(); const row = { id: id(), createdAt: ts, updatedAt: ts, directoryPath: null, repositoryUrl: null, executionTarget: null, archived: 0, interest: null, coverId: null, coverPrompt: null, ...i.data };
    db.insert(t.workspaces).values(row).run(); idxWs(row); emit("workspace", row.id, "create"); return row;
  });
  app.get("/api/workspaces", async () => db.select().from(t.workspaces).orderBy(desc(t.workspaces.updatedAt)).all());
  app.get<{ Params: { id: string } }>("/api/workspaces/:id", async (req, reply) => {
    const w = db.select().from(t.workspaces).where(eq(t.workspaces.id, req.params.id)).get(); if (!w) return nf(reply);
    return {
      ...w,
      tasks: db.select().from(t.tasks).where(eq(t.tasks.workspaceId, w.id)).all(),
      decisions: db.select().from(t.decisions).where(eq(t.decisions.workspaceId, w.id)).all(),
      artifacts: db.select().from(t.artifacts).where(eq(t.artifacts.workspaceId, w.id)).all(),
      canvases: db.select().from(t.canvases).where(eq(t.canvases.workspaceId, w.id)).all(),
      conversations: db.select().from(t.relations).where(and(eq(t.relations.toType, "workspace"), eq(t.relations.toId, w.id), eq(t.relations.fromType, "conversation"))).all().map((r) => r.fromId),
      notes: db.select().from(t.relations).where(and(eq(t.relations.toType, "workspace"), eq(t.relations.toId, w.id), eq(t.relations.fromType, "note"))).all()
        .flatMap((r) => db.select().from(t.notes).where(and(eq(t.notes.id, r.fromId), eq(t.notes.status, "active"))).all())
        .filter((n) => !(forAgent(req) && secretNote(n))),
    };
  });
  app.patch<{ Params: { id: string } }>("/api/workspaces/:id", async (req, reply) => {
    const i = WorkspaceUpdate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const { archived, ...rest } = i.data;
    db.update(t.workspaces).set({ ...rest, ...(archived === undefined ? {} : { archived: archived ? 1 : 0 }), updatedAt: now() }).where(eq(t.workspaces.id, req.params.id)).run();
    const w = db.select().from(t.workspaces).where(eq(t.workspaces.id, req.params.id)).get(); if (!w) return nf(reply);
    idxWs(w); emit("workspace", w.id); return w;
  });

  // ---- tasks ----
  const idxTask = (x: typeof t.tasks.$inferSelect) => search.upsert("task", x.id, x.title, x.notes);
  app.post("/api/tasks", async (req, reply) => {
    const i = TaskCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const ts = now(); const row = {
      id: id(), createdAt: ts, updatedAt: ts, status: "todo", actualMin: null, completedAt: null, ...i.data, backlog: i.data.backlog ? 1 : 0,
    };
    db.insert(t.tasks).values(row).run(); idxTask(row); emit("task", row.id, "create"); return row;
  });
  app.get<{ Querystring: { status?: string; workspaceId?: string; backlog?: string } }>("/api/tasks", async (req) => {
    let rows = db.select().from(t.tasks).orderBy(asc(t.tasks.priority), asc(t.tasks.dueAt)).all();
    if (req.query.status) rows = rows.filter((r) => r.status === req.query.status);
    if (req.query.workspaceId) rows = rows.filter((r) => r.workspaceId === req.query.workspaceId);
    if (req.query.backlog !== undefined) rows = rows.filter((r) => r.backlog === Number(req.query.backlog));
    return rows;
  });
  app.get<{ Params: { id: string } }>("/api/tasks/:id", async (req, reply) => {
    const x = db.select().from(t.tasks).where(eq(t.tasks.id, req.params.id)).get(); return x ? withTags("task", x) : nf(reply);
  });
  app.patch<{ Params: { id: string } }>("/api/tasks/:id", async (req, reply) => {
    const i = TaskUpdate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const cur = db.select().from(t.tasks).where(eq(t.tasks.id, req.params.id)).get(); if (!cur) return nf(reply);
    // Dependencies: a task cannot be completed while a blocking dependency is open.
    if (i.data.status === "done") {
      const blockers = db.select().from(t.relations).where(and(eq(t.relations.fromType, "task"), eq(t.relations.fromId, cur.id), eq(t.relations.kind, "depends_on" as any))).all();
      const open = blockers.length ? db.select().from(t.tasks).where(and(inArray(t.tasks.id, blockers.map((b) => b.toId)), inArray(t.tasks.status, ["todo", "doing"]))).all() : [];
      if (open.length) return reply.code(409).send({ error: `blocked by: ${open.map((o) => o.title).join(", ")}` });
    }
    const { backlog, ...rest } = i.data;
    const patch: Partial<typeof t.tasks.$inferInsert> = { ...rest, ...(backlog === undefined ? {} : { backlog: backlog ? 1 : 0 }), updatedAt: now() };
    if (i.data.status === "done" && cur.status !== "done") patch.completedAt = now();
    if (i.data.status && i.data.status !== "done") patch.completedAt = null;
    db.update(t.tasks).set(patch).where(eq(t.tasks.id, cur.id)).run();
    // Recurrence: completing a recurring task spawns the next occurrence exactly once.
    if (i.data.status === "done" && cur.status !== "done" && cur.recurrence) {
      const ts = now();
      const next = { ...cur, id: id(), status: "todo", completedAt: null, createdAt: ts, updatedAt: ts,
        dueAt: cur.dueAt ? addRecurrence(cur.dueAt, cur.recurrence) : null, scheduledAt: cur.scheduledAt ? addRecurrence(cur.scheduledAt, cur.recurrence) : null };
      db.insert(t.tasks).values(next).run(); idxTask(next); emit("task", next.id, "create");
    }
    const x = db.select().from(t.tasks).where(eq(t.tasks.id, cur.id)).get()!; idxTask(x); emit("task", x.id); return x;
  });
  /** Permanent delete (user only; the MCP token cannot DELETE). Archiving is `status: cancelled`. */
  app.delete<{ Params: { id: string } }>("/api/tasks/:id", async (req, reply) => {
    const x = db.select().from(t.tasks).where(eq(t.tasks.id, req.params.id)).get(); if (!x) return nf(reply);
    db.transaction((tx) => {
      tx.delete(t.tags).where(and(eq(t.tags.entityType, "task"), eq(t.tags.entityId, x.id))).run();
      tx.delete(t.relations).where(or(and(eq(t.relations.fromType, "task"), eq(t.relations.fromId, x.id)), and(eq(t.relations.toType, "task"), eq(t.relations.toId, x.id)))).run();
      tx.update(t.tasks).set({ parentId: null }).where(eq(t.tasks.parentId, x.id)).run();
      tx.update(t.calendarEvents).set({ taskId: null }).where(eq(t.calendarEvents.taskId, x.id)).run();
      tx.delete(t.tasks).where(eq(t.tasks.id, x.id)).run();
    });
    search.remove("task", x.id); emit("task", x.id, "delete"); return { ok: true, deleted: true };
  });
  /** Today: overdue + due/scheduled today + events today + recent inbox. `from`/`to` = client's local day bounds. */
  app.get<{ Querystring: { from?: string; to?: string } }>("/api/today", async (req) => {
    const from = Number(req.query.from ?? new Date().setHours(0, 0, 0, 0)); const to = Number(req.query.to ?? from + DAY);
    const open = db.select().from(t.tasks).where(inArray(t.tasks.status, ["todo", "doing"])).all().filter((x) => !x.backlog);
    return {
      overdue: open.filter((x) => x.dueAt !== null && x.dueAt < from),
      today: open.filter((x) => (x.dueAt !== null && x.dueAt >= from && x.dueAt < to) || (x.scheduledAt !== null && x.scheduledAt >= from && x.scheduledAt < to)),
      events: expandEvents(from, to),
      inboxNew: db.select({ n: sql<number>`count(*)` }).from(t.inboxItems).where(eq(t.inboxItems.status, "new")).get()!.n,
      activeWorkspaces: db.select().from(t.workspaces).where(and(inArray(t.workspaces.status, ["research", "active"]), eq(t.workspaces.archived, 0))).orderBy(desc(t.workspaces.updatedAt)).limit(5).all(),
    };
  });
  /** Weekly plan within a time budget (minutes): greedy by priority then due date; reports what does not fit. */
  app.get<{ Querystring: { budgetMin?: string } }>("/api/plan/week", async (req) => {
    const budget = Number(req.query.budgetMin ?? 600);
    const open = db.select().from(t.tasks).where(and(inArray(t.tasks.status, ["todo", "doing"]), eq(t.tasks.backlog, 0))).orderBy(asc(t.tasks.priority), asc(t.tasks.dueAt)).all();
    let used = 0; const fits: typeof open = []; const over: typeof open = []; const unestimated: typeof open = [];
    for (const x of open) {
      if (x.estimateMin == null) { unestimated.push(x); continue; }
      if (used + x.estimateMin <= budget) { fits.push(x); used += x.estimateMin; } else over.push(x);
    }
    return { budgetMin: budget, usedMin: used, fits, over, unestimated, disclaimer: "Estimates are user-provided guesses, not guarantees." };
  });

  // ---- calendar ----
  const expandEvents = (from: number, to: number) => {
    const rows = db.select().from(t.calendarEvents).where(lt(t.calendarEvents.startsAt, to)).all();
    const out: (typeof rows[number] & { baseId: string; occurrence: boolean })[] = [];
    for (const e of rows) {
      if (!e.recurrence) { if (e.endsAt >= from) out.push({ ...e, baseId: e.id, occurrence: false }); continue; }
      let s = e.startsAt; const len = e.endsAt - e.startsAt; let guard = 0;
      while (s < to && guard++ < 5000) {
        if (s + len >= from) out.push({ ...e, id: s === e.startsAt ? e.id : `${e.id}@${s}`, baseId: e.id, startsAt: s, endsAt: s + len, occurrence: s !== e.startsAt });
        s = addRecurrence(s, e.recurrence);
      }
    }
    return out.sort((a, b) => a.startsAt - b.startsAt);
  };
  app.post("/api/events", async (req, reply) => {
    const i = EventCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    if (i.data.externalId) { // idempotent sync: same external id updates instead of duplicating
      const ex = db.select().from(t.calendarEvents).where(eq(t.calendarEvents.externalId, i.data.externalId)).get();
      if (ex) { db.update(t.calendarEvents).set({ ...i.data, updatedAt: now() }).where(eq(t.calendarEvents.id, ex.id)).run(); return db.select().from(t.calendarEvents).where(eq(t.calendarEvents.id, ex.id)).get(); }
    }
    const ts = now(); const row = { id: id(), createdAt: ts, updatedAt: ts, ...i.data };
    db.insert(t.calendarEvents).values(row).run(); emit("event", row.id, "create"); return row;
  });
  app.get<{ Querystring: { from?: string; to?: string } }>("/api/events", async (req) => {
    const from = Number(req.query.from ?? now() - 7 * DAY); const to = Number(req.query.to ?? now() + 30 * DAY);
    return expandEvents(from, to);
  });
  app.patch<{ Params: { id: string } }>("/api/events/:id", async (req, reply) => {
    const i = EventUpdate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const eid = req.params.id.split("@")[0]!;
    db.update(t.calendarEvents).set({ ...i.data, updatedAt: now() }).where(eq(t.calendarEvents.id, eid)).run();
    const e = db.select().from(t.calendarEvents).where(eq(t.calendarEvents.id, eid)).get(); if (!e) return nf(reply);
    emit("event", eid); return e;
  });
  app.delete<{ Params: { id: string } }>("/api/events/:id", async (req) => { db.delete(t.calendarEvents).where(eq(t.calendarEvents.id, req.params.id.split("@")[0]!)).run(); emit("event", req.params.id, "delete"); return { ok: true }; });
  /** Time blocking: schedule a task into a slot (creates an event linked to the task). */
  app.post<{ Params: { id: string } }>("/api/tasks/:id/block", async (req, reply) => {
    const task = db.select().from(t.tasks).where(eq(t.tasks.id, req.params.id)).get(); if (!task) return nf(reply);
    const { startsAt, durationMin } = (req.body ?? {}) as { startsAt?: number; durationMin?: number };
    if (!startsAt) return bad(reply, "startsAt required");
    const dur = (durationMin ?? task.estimateMin ?? 60) * 60_000; const ts = now();
    const row = { id: id(), createdAt: ts, updatedAt: ts, source: "manual", title: task.title, startsAt, endsAt: startsAt + dur, timezone: "UTC", recurrence: null, taskId: task.id, externalId: null, reminderMin: null };
    db.insert(t.calendarEvents).values(row).run();
    db.update(t.tasks).set({ scheduledAt: startsAt, updatedAt: ts }).where(eq(t.tasks.id, task.id)).run(); emit("event", row.id, "create"); emit("task", task.id);
    return row;
  });

  // ---- decisions / artifacts ----
  app.post("/api/decisions", async (req, reply) => {
    const i = DecisionCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const ts = now(); const row = { id: id(), source: "manual", createdAt: ts, updatedAt: ts, status: "accepted", ...i.data };
    db.insert(t.decisions).values(row).run(); search.upsert("decision", row.id, row.title, row.rationale); emit("decision", row.id, "create"); return row;
  });
  app.get<{ Querystring: { workspaceId?: string } }>("/api/decisions", async (req) =>
    req.query.workspaceId ? db.select().from(t.decisions).where(eq(t.decisions.workspaceId, req.query.workspaceId)).all() : db.select().from(t.decisions).all());
  app.post("/api/artifacts", async (req, reply) => {
    const i = ArtifactCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const ts = now(); const row = { id: id(), createdAt: ts, updatedAt: ts, attachmentId: null, ...i.data };
    db.insert(t.artifacts).values(row).run(); search.upsert("artifact", row.id, row.title, row.content); emit("artifact", row.id, "create"); return row;
  });
  app.get<{ Querystring: { workspaceId?: string } }>("/api/artifacts", async (req) =>
    req.query.workspaceId ? db.select().from(t.artifacts).where(eq(t.artifacts.workspaceId, req.query.workspaceId)).all() : db.select().from(t.artifacts).all());

  // ---- canvas ----
  app.post("/api/canvases", async (req, reply) => {
    const i = CanvasCreate.safeParse(req.body ?? {}); if (!i.success) return bad(reply, i.error.message);
    const ts = now(); const row = { id: id(), createdAt: ts, updatedAt: ts, ...i.data };
    db.insert(t.canvases).values(row).run(); emit("canvas", row.id, "create"); return row;
  });
  app.get("/api/canvases", async () => db.select().from(t.canvases).orderBy(desc(t.canvases.updatedAt)).all());
  app.get<{ Params: { id: string } }>("/api/canvases/:id", async (req, reply) => {
    const c = db.select().from(t.canvases).where(eq(t.canvases.id, req.params.id)).get(); if (!c) return nf(reply);
    return { ...c, nodes: db.select().from(t.canvasNodes).where(eq(t.canvasNodes.canvasId, c.id)).all(), edges: db.select().from(t.canvasEdges).where(eq(t.canvasEdges.canvasId, c.id)).all() };
  });
  const addNode = (canvasId: string, o: { type: string; x: number; y: number; w: number; h: number; data: object; refType?: string | null; refId?: string | null }) => {
    const row = { id: id(), canvasId, type: o.type, x: Math.round(o.x), y: Math.round(o.y), w: Math.round(o.w), h: Math.round(o.h), data: JSON.stringify(o.data), refType: o.refType ?? null, refId: o.refId ?? null, createdAt: now() };
    db.insert(t.canvasNodes).values(row).run(); db.update(t.canvases).set({ updatedAt: now() }).where(eq(t.canvases.id, canvasId)).run(); emit("canvas", canvasId); return row;
  };
  app.post<{ Params: { id: string } }>("/api/canvases/:id/nodes", async (req, reply) => {
    const i = NodeCreate.safeParse(req.body ?? {}); if (!i.success) return bad(reply, i.error.message);
    if (!db.select().from(t.canvases).where(eq(t.canvases.id, req.params.id)).get()) return nf(reply);
    return addNode(req.params.id, { ...i.data, data: { text: i.data.text, title: i.data.title } });
  });
  /** Layout lives on the node; content of referenced entities is untouched. */
  app.patch<{ Params: { id: string; nodeId: string } }>("/api/canvases/:id/nodes/:nodeId", async (req, reply) => {
    const i = NodeUpdate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const n = db.select().from(t.canvasNodes).where(eq(t.canvasNodes.id, req.params.nodeId)).get(); if (!n) return nf(reply);
    const { text, title, ...layout } = i.data;
    const data = { ...JSON.parse(n.data), ...(text === undefined ? {} : { text }), ...(title === undefined ? {} : { title }) };
    db.update(t.canvasNodes).set({ ...layout, data: JSON.stringify(data) }).where(eq(t.canvasNodes.id, n.id)).run(); emit("canvas", n.canvasId);
    return db.select().from(t.canvasNodes).where(eq(t.canvasNodes.id, n.id)).get();
  });
  app.delete<{ Params: { id: string; nodeId: string } }>("/api/canvases/:id/nodes/:nodeId", async (req) => {
    db.delete(t.canvasEdges).where(or(eq(t.canvasEdges.fromNode, req.params.nodeId), eq(t.canvasEdges.toNode, req.params.nodeId))).run();
    db.delete(t.canvasNodes).where(eq(t.canvasNodes.id, req.params.nodeId)).run(); emit("canvas", req.params.id); return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/canvases/:id/edges", async (req, reply) => {
    const i = EdgeCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const row = { id: id(), canvasId: req.params.id, ...i.data };
    db.insert(t.canvasEdges).values(row).run(); emit("canvas", req.params.id); return row;
  });
  app.delete<{ Params: { id: string; edgeId: string } }>("/api/canvases/:id/edges/:edgeId", async (req) => { db.delete(t.canvasEdges).where(eq(t.canvasEdges.id, req.params.edgeId)).run(); emit("canvas", req.params.id); return { ok: true }; });
  /** Drag a selection of an AI message onto the canvas: quote card with full provenance + snapshot. */
  app.post<{ Params: { id: string } }>("/api/canvases/:id/quotes", async (req, reply) => {
    const i = QuoteCreate.safeParse(req.body); if (!i.success) return bad(reply, i.error.message);
    const m = db.select().from(t.messages).where(eq(t.messages.id, i.data.messageId)).get(); if (!m) return nf(reply);
    if (i.data.end > m.content.length) return bad(reply, "range outside message");
    const text = m.content.slice(i.data.start, i.data.end);
    return addNode(req.params.id, { type: "quote", x: i.data.x, y: i.data.y, w: 300, h: 160, data: {
      text, quote: { messageId: m.id, conversationId: m.conversationId, start: i.data.start, end: i.data.end, snapshot: m.content, agent: m.agent, createdAt: now() },
    } });
  });
  /** Dedicated endpoint so the context UI can show exactly what is sent. */
  app.post("/api/context/preview", async (req, reply) => {
    const i = ContextPreviewInput.safeParse(req.body ?? {}); if (!i.success) return bad(reply, i.error.message);
    return buildContext(db, search, i.data);
  });

  // ---- audit ----
  app.get("/api/audit", async () => db.select().from(t.auditLog).orderBy(desc(t.auditLog.at)).limit(200).all());

  // ---- processing queue (desktop worker; authenticated with RUNNER_TOKEN) ----
  const LEASE = 60_000; const MAX_ATTEMPTS = 3;
  app.post("/worker/jobs/claim", async (req) => {
    const { workerId, types } = (req.body ?? {}) as { workerId: string; types: string[] };
    const ts = now();
    return db.transaction((tx) => {
      const job = tx.select().from(t.processingJobs).where(and(inArray(t.processingJobs.type, types),
        or(eq(t.processingJobs.status, "pending"), and(inArray(t.processingJobs.status, ["claimed", "processing"]), lt(t.processingJobs.leaseUntil, ts))))).orderBy(asc(t.processingJobs.createdAt)).get();
      if (!job) return { job: null };
      if (job.attempts >= MAX_ATTEMPTS) { tx.update(t.processingJobs).set({ status: "failed", error: "max attempts (lease expired)", updatedAt: ts }).where(eq(t.processingJobs.id, job.id)).run(); return { job: null }; }
      tx.update(t.processingJobs).set({ status: "claimed", workerId, attempts: job.attempts + 1, leaseUntil: ts + LEASE, updatedAt: ts }).where(eq(t.processingJobs.id, job.id)).run();
      return { job: tx.select().from(t.processingJobs).where(eq(t.processingJobs.id, job.id)).get() };
    });
  });
  app.post<{ Params: { id: string } }>("/worker/jobs/:id/heartbeat", async (req) => {
    db.update(t.processingJobs).set({ status: "processing", leaseUntil: now() + LEASE, updatedAt: now() }).where(eq(t.processingJobs.id, req.params.id)).run(); return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/worker/jobs/:id/complete", async (req) => {
    let { result } = (req.body ?? {}) as { result?: string };
    const job = db.select().from(t.processingJobs).where(eq(t.processingJobs.id, req.params.id)).get();
    if (!job || job.status === "completed") return { ok: true }; // idempotent
    // OCR/transcripts become searchable text: never store or index something that looks like a secret (e.g. a wallet recovery phrase screenshot).
    if (result && looksSecret(result)) result = "[withheld: the recognised text looks like a secret]";
    db.update(t.processingJobs).set({ status: "completed", result: result ?? "", leaseUntil: null, updatedAt: now() }).where(eq(t.processingJobs.id, job.id)).run();
    if (job.entityType === "inbox" && result) {
      const it = db.select().from(t.inboxItems).where(eq(t.inboxItems.id, job.entityId)).get();
      if (it) {
        const label = job.type === "transcribe" ? "Transcript" : "OCR";
        const content = `${it.content}\n\n${label}:\n${result}`;
        db.update(t.inboxItems).set({ content, updatedAt: now() }).where(eq(t.inboxItems.id, it.id)).run();
        search.upsert("inbox", it.id, it.content.slice(0, 60), content); emit("inbox", it.id);
      }
    }
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/worker/jobs/:id/fail", async (req) => {
    const { error } = (req.body ?? {}) as { error?: string };
    const job = db.select().from(t.processingJobs).where(eq(t.processingJobs.id, req.params.id)).get(); if (!job) return { ok: true };
    db.update(t.processingJobs).set({ status: job.attempts >= MAX_ATTEMPTS ? "failed" : "pending", error: error ?? "failed", leaseUntil: null, workerId: null, updatedAt: now() }).where(eq(t.processingJobs.id, job.id)).run();
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/worker/attachments/:id", async (req, reply) => {
    const a = db.select().from(t.attachments).where(eq(t.attachments.id, req.params.id)).get();
    if (!a || !files.exists(a.path)) return nf(reply);
    return reply.header("content-type", a.mime).header("x-filename", encodeURIComponent(a.filename)).send(files.open(a.path));
  });
  app.get("/api/jobs", async () => db.select().from(t.processingJobs).orderBy(desc(t.processingJobs.createdAt)).limit(100).all());
  /** Re-checks stored OCR/transcript text and withholds anything that looks like a secret (also removes it from the search index). */
  app.post("/api/maintenance/scrub-secrets", async (req, reply) => {
    if ((req as any).actor !== "client") return reply.code(403).send({ error: "only the user" });
    let items = 0, jobs = 0;
    for (const it of db.select().from(t.inboxItems).all()) {
      const m = it.content.match(/\n\n(OCR|Transcript):\n([\s\S]*)$/);
      if (m && looksSecret(m[2]!)) {
        const content = it.content.slice(0, m.index) + `\n\n${m[1]}:\n[withheld: the recognised text looks like a secret]`;
        db.update(t.inboxItems).set({ content, updatedAt: now() }).where(eq(t.inboxItems.id, it.id)).run();
        search.upsert("inbox", it.id, it.content.slice(0, 60), content); items++;
      }
    }
    for (const j of db.select().from(t.processingJobs).all()) if (j.result && looksSecret(j.result)) {
      db.update(t.processingJobs).set({ result: "[withheld: the recognised text looks like a secret]" }).where(eq(t.processingJobs.id, j.id)).run(); jobs++;
    }
    return { items, jobs };
  });
  /** Re-queue a failed/cancelled job (e.g. after fixing the worker). */
  app.post<{ Params: { id: string } }>("/api/jobs/:id/retry", async (req, reply) => {
    const r = db.update(t.processingJobs).set({ status: "pending", attempts: 0, error: null, leaseUntil: null, workerId: null, updatedAt: now() })
      .where(and(eq(t.processingJobs.id, req.params.id), inArray(t.processingJobs.status, ["failed", "cancelled"]))).run();
    return r.changes ? { ok: true } : reply.code(409).send({ error: "only failed or cancelled jobs can be retried" });
  });
  app.post<{ Params: { id: string } }>("/api/jobs/:id/cancel", async (req) => { db.update(t.processingJobs).set({ status: "cancelled", updatedAt: now() }).where(and(eq(t.processingJobs.id, req.params.id), inArray(t.processingJobs.status, ["pending", "claimed"]))).run(); return { ok: true }; });
}
