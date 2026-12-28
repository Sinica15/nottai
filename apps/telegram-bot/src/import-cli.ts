// Usage: pnpm --filter @pos/telegram-bot run import:telegram <export dir or result.json> [--dry-run]
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { openAsBlob } from "node:fs";
import { makeUploader } from "./client";
import { mapExportMessage, type InboxDraft } from "./mapping";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const input = args.find((a) => !a.startsWith("--"));
if (!input) { console.error("usage: import <export dir|result.json> [--dry-run]"); process.exit(1); }
const file = statSync(input).isDirectory() ? join(input, "result.json") : input;
const root = dirname(file);
const data = JSON.parse(readFileSync(file, "utf8"));
const chats: any[] = data.chats?.list ?? [data]; // single-chat export or full export
const drafts: InboxDraft[] = [];
for (const c of chats) for (const m of c.messages ?? []) { const d = mapExportMessage(c.id, m); if (d) drafts.push(d); }

const up = makeUploader(process.env.SERVER_URL ?? "http://localhost:8787", process.env.API_TOKEN ?? "");
const existing = await up.check(drafts.map((d) => d.externalId));
const fresh = drafts.filter((d) => !existing.has(d.externalId));
const missing = fresh.filter((d) => d.media && !existsSync(join(root, d.media.ref)));
console.log(`${dry ? "DRY RUN — " : ""}messages mapped: ${drafts.length}, already imported: ${existing.size}, to import: ${fresh.length}, media: ${fresh.filter((d) => d.media).length} (missing on disk: ${missing.length})`);
if (dry) process.exit(0);
let created = 0, dup = 0, failed = 0;
for (const d of fresh) {
  try {
    const mediaPath = d.media && join(root, d.media.ref);
    const f = mediaPath && existsSync(mediaPath) ? { data: await openAsBlob(mediaPath), name: d.media!.name } : undefined;
    (await up.send(d, f)) === "created" ? created++ : dup++;
  } catch (e: any) { failed++; console.error(d.externalId, e.message); }
}
console.log(`done: created ${created}, duplicates ${dup}, failed ${failed}`);
