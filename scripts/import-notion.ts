// Imports a Notion "Markdown & CSV" export into Personal OS (idempotent via externalId notion:page:<id>).
// usage: pnpm import:notion <export dir> [--dry-run]
//
// Mapping (originals stay in the inbox as `processed`, with provenance):
//   Tasks Tracker/*.md           → tasks (status/type/effort/complexity from page properties); deeper pages → notes part_of the task
//   todo*, todo_done, todo_archived pages without a tracker twin (same title) → tasks (todo / done / cancelled)
//   Reflections                  → notes, marked SENSITIVE (kept out of AI context)
//   docs                         → references (pages that look like they hold secrets → sensitive)
//   other top-level pages        → notes (link-only index pages and People are skipped)
//   images/files referenced      → uploaded as attachments (OCR'd by the worker) and linked to the page
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { PosClient } from "@pos/api-client";

const [root, ...flags] = process.argv.slice(2);
const dry = flags.includes("--dry-run");
if (!root || !existsSync(root)) { console.error("usage: import:notion <export dir> [--dry-run]"); process.exit(2); }
const token = process.env.API_TOKEN; if (!token && !dry) { console.error("Set API_TOKEN"); process.exit(2); }
const pos = new PosClient({ baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: token ?? "" });

type Page = { path: string; rel: string; id: string; title: string; props: Record<string, string>; body: string; top: string; depth: number };
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".md") ? [join(d, e.name)] : []);
const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const MARK = /^[\u{1F534}\u{1F7E1}\u{1F535}⚪\u{1F7E2}\u{1F7E0}\u{1F7E3}]️?\s*/u;

function parse(path: string): Page {
  const rel = relative(root, path), parts = rel.split(sep);
  const raw = readFileSync(path, "utf8").replace(/^﻿/, "");
  const m = raw.match(/^#\s*(.*)\n?/); const title = (m?.[1] ?? basename(path, ".md")).trim();
  let rest = m ? raw.slice(m[0].length) : raw; const props: Record<string, string> = {};
  const pm = rest.match(/^\s*((?:[A-Za-z][A-Za-z ]*: .*\n)+)/);
  if (pm) { for (const l of pm[1].trim().split("\n")) { const i = l.indexOf(": "); props[l.slice(0, i)] = l.slice(i + 2).trim(); } rest = rest.slice(pm[0].length); }
  const id = basename(path, ".md").match(/([0-9a-f]{32})$/)?.[1] ?? basename(path, ".md");
  return { path, rel, id, title, props, body: rest.trim(), top: parts.length > 1 ? parts[0]! : "", depth: parts.length - 1 };
}
const isIndex = (p: Page) => p.body.split("\n").filter((l) => l.trim()).every((l) => /^\[.*\]\([^)]*\.(md|csv)\)$/.test(l.trim()) || /^(filters:|sort:|Updated at: |Status|Task type)/.test(l.trim()));
const mime = (f: string) => ({ ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".mov": "video/quicktime", ".mp4": "video/mp4", ".pdf": "application/pdf" } as Record<string, string>)[extname(f).toLowerCase()] ?? "application/octet-stream";
const secretish = (s: string) => /(?:pass(?:word)?|pwd|token|api[_ -]?key|secret|парол)/i.test(s);
const slug = (s: string) => s.replace(MARK, "").replace(/[\p{Extended_Pictographic}️]/gu, "").trim().toLowerCase().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}\-/]/gu, "").slice(0, 40);

const pages = walk(root).map(parse).filter((p) => !p.top.startsWith("attachments"));
// Each tracker row points (property "Description") at the older page it was created from: that page is a twin, import only the tracker row.
const twinRels = new Set(pages.filter((p) => p.top === "Tasks Tracker" && p.depth === 1).flatMap((p) => {
  const m = p.props.Description?.match(/\(([^)]+\.md)\)\s*$/); return m ? [relative(root, resolve(dirname(p.path), dec(m[1]!)))] : [];
}));
const norm = (s: string) => s.replace(MARK, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const trackerTitles = new Set(pages.filter((p) => p.top === "Tasks Tracker" && p.depth === 1).map((p) => norm(p.title)));
const isTwin = (p: Page) => twinRels.has(p.rel) || trackerTitles.has(norm(p.title));
const stats = { tasks: 0, notes: 0, sensitive: 0, subpages: 0, attachments: 0, skipped: 0, duplicates: 0 };
const skippedWhy: string[] = [];
const entityOf = new Map<string, { type: "task" | "note"; id: string }>(); // by page.rel dir for subpages

async function uploadAttachments(p: Page): Promise<{ body: string; atts: string[] }> {
  const atts: string[] = []; let body = p.body.replace(/\n?\[([^\]]*)\]\((?!https?:|pos-att:|mailto:)[^)]*\.(?:md|csv)\)/gi, (_m, t: string) => (t.trim() ? t : "")).replace(/^\n+/, ""); // dead Notion page links
  for (const m of [...body.matchAll(/(!?)\[([^\]]*)\]\(([^)]+)\)/g)]) {
    const target = dec(m[3]!); if (/^[a-z]+:\/\//i.test(target) || target.endsWith(".md") || target.endsWith(".csv")) continue;
    const file = resolve(dirname(p.path), target); if (!existsSync(file) || !statSync(file).isFile()) continue;
    const name = basename(file), ext = join(basename(dirname(file)), name);
    if (dry) { stats.attachments++; continue; }
    const r = await pos.importItem({ externalId: `notion:att:${ext}`, source: "notion", text: "", provenance: JSON.stringify({ app: "notion", page: p.title }) }, new Blob([readFileSync(file)], { type: mime(name) }), name);
    if (r.status === "created") { stats.attachments++; await pos.request("PATCH", `/api/inbox/${r.id}`, { status: "processed" }); }
    if (r.attachmentId) { atts.push(r.attachmentId); body = body.replace(m[0], `${m[1] ? "!" : ""}[${m[2] || name}](pos-att:${r.attachmentId})`); }
  }
  return { body, atts };
}

async function attachRelations(entity: { type: string; id: string }, attachmentIds: string[]) {
  for (const attachmentId of new Set(attachmentIds)) await pos.request("POST", "/api/relations", { fromType: entity.type, fromId: entity.id, toType: "attachment", toId: attachmentId, kind: "related" });
}

type Plan = { page: Page; kind: "task" | "note" | "idea" | "reference"; sensitive: boolean; tags: string[]; status?: string; priority?: number; parent?: string; createdAt?: number };
const plans: Plan[] = [];
const dateOf = (s?: string) => { const t = s ? Date.parse(s.replace(/ (AM|PM)$/, " $1")) : NaN; return Number.isNaN(t) ? undefined : t; };
for (const p of pages) {
  const top = p.top, baseTop = top === "" ? "" : top;
  if (p.rel.endsWith(".csv") || top === "People" || /^People /.test(basename(p.path))) { skippedWhy.push(`${p.rel}: people/workspace members`); continue; }
  // The leading symbol is COMPLEXITY (per the legend page in the export), not priority: keep it as a tag, leave priority default.
  const cx = ({ "⚪": "complexity-thought", "🟡": "complexity-easy", "🔵": "complexity-medium", "🟠": "complexity-hard", "🔴": "complexity-project" } as Record<string, string>)[[...p.title][0] ?? ""];
  const prio = 2;
  if (top === "Tasks Tracker" && p.depth === 1) {
    const st = ({ "Not started": "todo", "In progress": "doing", Done: "done", Archived: "cancelled" } as Record<string, string>)[p.props.Status ?? ""] ?? "todo";
    const tags = [slug(p.props["Task type"] ?? ""), p.props["Effort level"] ? `effort-${p.props["Effort level"]!.toLowerCase()}` : ""].flatMap((x) => x.split(",")).map((x) => slug(x)).filter(Boolean).concat(cx ? [cx] : []);
    plans.push({ page: p, kind: "task", sensitive: false, tags, status: st, priority: prio, createdAt: dateOf(p.props["Updated at"]) });
  } else if ((top === "todo" || top === "todo_done" || top === "todo_archived") && p.depth === 1) {
    if (isTwin(p)) { stats.duplicates++; continue; }
    plans.push({ page: p, kind: "task", sensitive: false, tags: [top, ...(cx ? [cx] : [])], status: top === "todo_done" ? "done" : top === "todo_archived" ? "cancelled" : "todo", priority: prio });
  } else if (p.depth > 1 && (top === "Tasks Tracker" || top === "todo" || top === "todo_done" || top === "todo_archived")) {
    // subpage of a task: import once (tracker copy wins; todo* copies of the same title are twins)
    if (top !== "Tasks Tracker" && pages.some((q) => q.top === "Tasks Tracker" && q.depth === p.depth && q.title === p.title)) { stats.duplicates++; continue; }
    plans.push({ page: p, kind: "note", sensitive: false, tags: [], parent: dirname(p.rel).split(sep).slice(0, 2).join("/") });
  } else if (top === "Tasks Tracker" && p.depth === 0) continue;
  else if (top === "Reflections") plans.push({ page: p, kind: "note", sensitive: true, tags: ["reflection"] });
  else if (top === "docs") plans.push({ page: p, kind: "reference", sensitive: secretish(p.body) || secretish(p.title), tags: ["docs"] });
  else if (top === "to buy" || top === "") {
    if (isIndex(p)) { skippedWhy.push(`${p.rel}: link-only index`); continue; }
    if (isTwin(p)) { stats.duplicates++; continue; }
    const isRef = /links|watch|buy/i.test(p.title);
    plans.push({ page: p, kind: isRef ? "reference" : "note", sensitive: secretish(p.body), tags: [] });
  } else if (top === "") continue;
}
// subpages need their parent first
plans.sort((a, b) => Number(!!a.parent) - Number(!!b.parent));

for (const pl of plans) {
  const p = pl.page;
  if (/^Untitled$|^sg-image\d+$/.test(p.title) && (p.body.trim() === "" || /Provide an overview of the task/.test(p.body)) && !/!\[/.test(p.body)) { stats.skipped++; skippedWhy.push(`${p.rel}: empty template`); continue; }
  const { body, atts } = await uploadAttachments(p);
  const title = (pl.kind === "task" ? p.title.replace(MARK, "") : p.title).trim().slice(0, 300) || "Untitled";
  if (dry) { stats[pl.kind === "task" ? "tasks" : "notes"]++; if (pl.parent) stats.subpages++; if (pl.sensitive) stats.sensitive++; continue; }
  const r = await pos.importItem({ externalId: `notion:page:${p.id}`, source: "notion", text: body || title, tags: JSON.stringify(pl.tags), ...(pl.createdAt ? { originalDate: String(pl.createdAt) } : {}), provenance: JSON.stringify({ app: "notion", path: p.rel, props: p.props }) });
  if (r.status === "duplicate") { stats.duplicates++; continue; }
  const created = await pos.request<{ type: "task" | "note"; id: string }>("POST", `/api/inbox/${r.id}/convert`, { to: pl.kind, title, ...(pl.createdAt ? { createdAt: pl.createdAt } : {}) });
  if (pl.kind === "task") { await pos.request("PATCH", `/api/tasks/${created.id}`, { status: pl.status, backlog: pl.status === "todo" }); stats.tasks++; entityOf.set(p.rel.replace(/\.md$/, "").replace(/ [0-9a-f]{32}$/, ""), created); }
  else { if (pl.sensitive) await pos.request("PATCH", `/api/notes/${created.id}`, { sensitive: true }); stats.notes++; }
  if (pl.sensitive) stats.sensitive++;
  if (pl.parent) { stats.subpages++; const par = entityOf.get(pl.parent.replace(/ [0-9a-f]{32}$/, "")); if (par) await pos.request("POST", "/api/relations", { fromType: created.type, fromId: created.id, toType: par.type, toId: par.id, kind: "part_of" }); }
  if (atts.length) await attachRelations(created, atts);
}
if (dry && flags.includes("--list")) for (const pl of plans) console.log(pl.kind.padEnd(9), pl.sensitive ? "S" : " ", (pl.parent ? "  ↳ " : "") + pl.page.rel.slice(0, 60));
console.log(dry ? "DRY RUN (nothing written):" : "imported:", stats);
if (skippedWhy.length) console.log("skipped:\n  " + skippedWhy.join("\n  "));
