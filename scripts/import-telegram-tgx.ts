// Imports an encrypted Telegram "export viewer" folder (TGX1: PBKDF2 + AES-256-CTR + HMAC) into Personal OS.
// usage: TGX_PASSWORD=… pnpm import:telegram-tgx <export-dir> [--dry-run]     (needs API_TOKEN)
// Every message → inbox item (source "telegram", externalId telegram:<chat>:<msgId>), original date + provenance kept.
// Videos and heavy/executable/archive files are NOT imported (their names are recorded in the item text).
// Photos-only / media-only messages are stored as already "processed" so they don't flood the inbox.
import { PosClient } from "@pos/api-client";
// @ts-ignore plain ESM helper
import { openExport } from "./lib-tgx.mjs";

const [dir, ...flags] = process.argv.slice(2);
const dry = flags.includes("--dry-run");
const password = process.env.TGX_PASSWORD;
if (!dir || !password) { console.error("usage: TGX_PASSWORD=… import:telegram-tgx <dir> [--dry-run]"); process.exit(2); }
const token = process.env.API_TOKEN; if (!token && !dry) { console.error("Set API_TOKEN"); process.exit(2); }
const pos = new PosClient({ baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: token ?? "" });

const x = openExport(dir, password);
const byPath = new Map<string, any>(x.files.map((f: any) => [f.path, f]));
const html: string = x.readFile(byPath.get("messages.html")).toString("utf8");
const chat = (html.match(/<div class="name bold">([\s\S]*?)<\/div>/)?.[1] ?? "chat").trim();

const MAX = 25 * 1024 * 1024;
const OK_EXT = new Set(["jpg", "jpeg", "png", "gif", "pdf", "docx", "xlsx", "txt", "md", "json", "csv", "log", "html", "xml", "fb2", "ogg", "mp3", "m4a", "wav"]);
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&");
const toText = (s: string) => decode(s.replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (_, h, t) => { const tt = decode(t.replace(/<[^>]+>/g, "")); return tt === decode(h) || !tt.trim() ? decode(h) : `[${tt}](${decode(h)})`; }).replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "")).trim();

const parts = html.split(/<div class="message (?=default)/).slice(1);
const stats = { messages: 0, created: 0, dup: 0, attached: 0, skippedFiles: 0, skippedVideo: 0, errors: 0 };
for (const p of parts) {
  const id = p.match(/id="message(-?\d+)"/)?.[1]; if (!id) continue;
  const dateStr = p.match(/class="pull_right date details" title="([^"]+)"/)?.[1];
  const when = dateStr ? new Date(dateStr.replace(/(\d+) (\w+) (\d+), /, "$1 $2 $3 ")).getTime() : NaN;
  const text = toText(p.match(/<div class="text">([\s\S]*?)<\/div>\n<\/div>\n<\/div>\s*$/)?.[1] ?? p.match(/<div class="text">([\s\S]*?)<\/div>/)?.[1] ?? "");
  const fwd = p.match(/class="forwarded_from details">([\s\S]*?)<\/div>/)?.[1]?.replace(/^Forwarded from /, "").trim();
  const web = [...p.matchAll(/class="webpage_preview[\s\S]*?href="([^"]*)"[\s\S]*?(?:class="webpage_title bold">([\s\S]*?)<\/div>)?(?:[\s\S]*?class="webpage_description">([\s\S]*?)<\/div>)?[\s\S]*?<\/a>/g)];
  const lines: string[] = [];
  if (fwd) lines.push(`↪ Переслано из: ${decode(fwd)}`);
  if (text) lines.push(text);
  for (const w of web) if (w[1] && !text.includes(decode(w[1]))) lines.push(`🔗 ${decode(w[2] ?? "").trim()} — ${decode(w[1])}`.trim());
  const poll = p.match(/class="question bold">([\s\S]*?)<\/div>/)?.[1];
  if (poll) lines.push(`📊 ${decode(poll)}\n` + [...p.matchAll(/class="answer">([\s\S]*?)<\/div>/g)].map((m) => decode(m[1])).join("\n"));
  const stick = p.match(/<div class="title bold">(Sticker[^<]*)<\/div>/)?.[1]; if (stick) lines.push(decode(stick));

  // media: photo, file, voice/audio, gif; video is never imported
  const href = p.match(/(?:photo_wrap[^>]*|media[^>]*block_link[^>]*|class="[^"]*"\s)href="((?:photos|files|voice_messages|gifs)\/[^"]+)"/)?.[1]
    ?? p.match(/href="((?:photos|files|voice_messages|gifs)\/[^"]+)"/)?.[1];
  const isVideo = /media_video/.test(p);
  let file: { path: string; name: string } | undefined;
  if (isVideo) { stats.skippedVideo++; lines.push("🎞 [видео не импортировано]"); }
  if (href) {
    const rec = byPath.get(decodeURIComponent(href));
    const name = decode(p.match(/media_file[\s\S]*?<div class="title bold">([\s\S]*?)<\/div>/)?.[1] ?? href.split("/").pop()!);
    const ext = (href.split(".").pop() ?? "").toLowerCase();
    if (!rec) lines.push(`📎 [нет файла в экспорте: ${name}]`);
    else if (!OK_EXT.has(ext) || rec.size > MAX) { stats.skippedFiles++; lines.push(`📎 [файл не импортирован: ${name}, ${(rec.size / 1e6).toFixed(1)} MB]`); }
    else file = { path: rec.path, name: href.startsWith("files/") ? name : href.split("/").pop()! };
  }
  const body = lines.join("\n\n").trim();
  if (!body && !file) continue;
  stats.messages++;
  if (dry) { if (file) stats.attached++; continue; }
  try {
    const fields: Record<string, string> = { externalId: `telegram:saved:${id}`, source: "telegram", text: body || `(${file!.name})`, provenance: JSON.stringify({ app: "telegram-export", chat, messageId: id, forwardedFrom: fwd ? decode(fwd) : undefined, file: file?.name }) };
    if (!isNaN(when)) fields.originalDate = String(when);
    const blob = file ? new Blob([x.readFile(byPath.get(file.path))]) : undefined;
    const r = await pos.importItem(fields, blob, file?.name);
    if (r.status === "created") {
      stats.created++; if (file) stats.attached++;
      if (!body) await pos.request("PATCH", `/api/inbox/${r.id}`, { status: "processed" });
    } else stats.dup++;
  } catch (e) { stats.errors++; console.error(id, String(e).slice(0, 160)); }
}
console.log(dry ? "DRY RUN (nothing written):" : "imported:", stats);
