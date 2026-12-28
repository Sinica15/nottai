// Imports a VoiceTrack (Android) database exported via adb into Personal OS.
// usage: pnpm import:voicetrack <voicetrack.db> [--dry-run]     (needs API_TOKEN, SERVER_URL optional)
//
// Mapping (originals are never altered; every item keeps its original date and provenance):
//   captures (transcripts)   → inbox items  (source "voicetrack", externalId voicetrack:capture:<id>)
//   items kind=note|idea     → note / idea  derived from an inbox item holding the body
//   items kind=plan          → task         (dueAt, done state, tags kept)
// Captures with an empty transcript (status=error) are skipped: there is nothing to import.
import { DatabaseSync } from "node:sqlite";
import { PosClient } from "@pos/api-client";

const [dbPath, ...flags] = process.argv.slice(2);
const dry = flags.includes("--dry-run");
if (!dbPath) { console.error("usage: import:voicetrack <voicetrack.db> [--dry-run]"); process.exit(2); }
const token = process.env.API_TOKEN; if (!token && !dry) { console.error("Set API_TOKEN"); process.exit(2); }
const pos = new PosClient({ baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: token ?? "" });

type Cap = { id: string; status: string; transcript: string; duration_ms: number; created_at: number };
type Item = { id: string; capture_id: string | null; kind: string; title: string; body: string; tags: string; due_at: number | null; all_day: number; done_at: number | null; created_at: number; deadline_at: number | null; emoji: string };
const db = new DatabaseSync(dbPath, { readOnly: true });
const caps = db.prepare("select * from captures order by created_at").all() as unknown as Cap[];
const items = db.prepare("select * from items order by created_at").all() as unknown as Item[];

const clean = (s: string) => s.replace(/…$/, "").trim();
const titleOf = (it: Item) => { const t = clean(it.title); return (t && !it.title.endsWith("…") ? t : (it.body || t).split("\n")[0]).slice(0, 120) || "Без названия"; };
const stats = { captures: 0, capDup: 0, skipped: 0, notes: 0, ideas: 0, tasks: 0, itemDup: 0 };

for (const c of caps) {
  if (c.status !== "done" || !c.transcript.trim()) { stats.skipped++; continue; }
  if (dry) { stats.captures++; continue; }
  const r = await pos.importItem({ externalId: `voicetrack:capture:${c.id}`, source: "voicetrack", text: c.transcript, originalDate: String(c.created_at), provenance: JSON.stringify({ app: "voicetrack", captureId: c.id, durationMs: c.duration_ms, original: "voice transcript" }) });
  if (r.status === "created") { stats.captures++; await pos.request("PATCH", `/api/inbox/${r.id}`, { status: "processed" }); } // raw transcript is only the original; its notes/tasks are imported below
  else stats.capDup++;
}

for (const it of items) {
  const tags: string[] = JSON.parse(it.tags || "[]");
  const text = (it.body || it.title).trim(); if (!text) continue;
  if (dry) { it.kind === "plan" ? stats.tasks++ : it.kind === "idea" ? stats.ideas++ : stats.notes++; continue; }
  const r = await pos.importItem({ externalId: `voicetrack:item:${it.id}`, source: "voicetrack", text, originalDate: String(it.created_at), tags: JSON.stringify(tags), provenance: JSON.stringify({ app: "voicetrack", itemId: it.id, captureId: it.capture_id, kind: it.kind, icon: it.emoji || undefined }) });
  if (r.status === "duplicate") { stats.itemDup++; continue; }
  const to = it.kind === "plan" ? "task" : it.kind === "idea" ? "idea" : "note";
  const created = await pos.request<{ type: string; id: string }>("POST", `/api/inbox/${r.id}/convert`, { to, title: titleOf(it), createdAt: it.created_at });
  if (to === "task") {
    const due = it.due_at ?? it.deadline_at ?? null;
    await pos.request("PATCH", `/api/tasks/${created.id}`, { dueAt: due, ...(it.done_at ? { status: "done" } : {}), ...(!it.due_at ? { backlog: true } : {}) });
    stats.tasks++;
  } else to === "idea" ? stats.ideas++ : stats.notes++;
}
console.log(dry ? "DRY RUN (nothing written):" : "imported:", stats);
