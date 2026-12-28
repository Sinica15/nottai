// One-off repair for pages imported before attachments were embedded as markdown:
// turns "[image: name]" / "[file: name]" placeholders into ![name](pos-att:<id>) using the page's attachment relations.
// usage: pnpm relink:attachments [--dry-run]    (idempotent)
import { PosClient } from "@pos/api-client";
const dry = process.argv.includes("--dry-run");
const pos = new PosClient({ baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: process.env.API_TOKEN ?? "" });
type Rel = { fromType: string; fromId: string; toType: string; toId: string };
let fixed = 0, left = 0;
// Notion page-to-page links point at .md files that do not exist here: keep the visible text, drop the dead link.
const stripDeadLinks = (t: string) => t.replace(/\n?\[([^\]]*)\]\((?!https?:|pos-att:|mailto:)[^)]*\.(?:md|csv)\)/gi, (_m, text: string) => (text.trim() ? text : "")).replace(/^\n+/, "");
async function fix(type: "note" | "task", e: { id: string; title: string }, text: string, save: (body: string) => Promise<unknown>) {
  const stripped = stripDeadLinks(text);
  if (stripped !== text) { if (!dry) await save(stripped); fixed++; text = stripped; }
  if (!/\[(image|file): /.test(text)) return;
  const rels = (await pos.request<Rel[]>("GET", `/api/relations?type=${type}&id=${e.id}`)).filter((r) => r.toType === "attachment" && r.fromId === e.id);
  const atts = await Promise.all(rels.map((r) => pos.request<{ id: string; filename: string }>("GET", `/api/attachments/${r.toId}/info`)));
  const out = text.replace(/\[(image|file): ([^\]]+)\]/g, (m, kind: string, name: string) => {
    const a = atts.find((x) => x.filename === name) ?? (atts.length === 1 ? atts[0] : undefined);
    if (!a) { left++; return m; }
    fixed++; return `${kind === "image" ? "!" : ""}[${name}](pos-att:${a.id})`;
  });
  if (out !== text && !dry) await save(out);
}
for (const n of await pos.request<{ id: string; title: string; body: string }[]>("GET", "/api/notes"))
  await fix("note", n, n.body, (b) => pos.request("PATCH", `/api/notes/${n.id}`, { body: b }));
for (const t of await pos.request<{ id: string; title: string; notes: string }[]>("GET", "/api/tasks"))
  await fix("task", t, t.notes, (b) => pos.request("PATCH", `/api/tasks/${t.id}`, { notes: b }));
console.log(dry ? "DRY RUN" : "relinked", { fixed, unmatched: left });
