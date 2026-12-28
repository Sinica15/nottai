// Telegram bot (long polling). Requires TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_ALLOWED_IDS (comma separated user ids).
import { makeUploader } from "./client";
import { mapUpdate } from "./mapping";

const BOT = process.env.TELEGRAM_BOT_TOKEN;
const allowed = new Set((process.env.TELEGRAM_ALLOWED_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
if (!BOT || !allowed.size) { console.error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_ALLOWED_IDS (the bot ignores everyone else)."); process.exit(1); }
const api = (m: string, body?: unknown) => fetch(`https://api.telegram.org/bot${BOT}/${m}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then((r) => r.json() as Promise<any>);
const up = makeUploader(process.env.SERVER_URL ?? "http://localhost:8787", process.env.API_TOKEN ?? "");

let offset = 0;
console.log("[telegram] polling; allowed users:", allowed.size);
for (;;) {
  try {
    const res = await api("getUpdates", { offset, timeout: 30, allowed_updates: ["message"] });
    for (const u of res.result ?? []) {
      offset = u.update_id + 1;
      const chat = (u.message ?? {}).chat?.id; const reply = (t: string) => chat && api("sendMessage", { chat_id: chat, text: t });
      const a = mapUpdate(u, allowed);
      try {
        if (a.type === "inbox") {
          let file: { data: Blob; name: string } | undefined;
          if (a.draft.media) {
            const info = await api("getFile", { file_id: a.draft.media.ref });
            if (!info.ok) { await reply("⚠️ Telegram refused the file (bots can download up to 20 MB)."); continue; }
            const bin = await fetch(`https://api.telegram.org/file/bot${BOT}/${info.result.file_path}`);
            file = { data: await bin.blob(), name: a.draft.media.name };
          }
          await up.send(a.draft, file); await reply("✓ saved to Inbox");
        } else if (a.type === "task") { await up.json("/api/tasks", { title: a.title, source: "telegram" }); await reply("✓ task added"); }
        else if (a.type === "note") { await up.json("/api/notes", { title: a.title, body: a.body, source: "telegram", tags: ["telegram"] }); await reply("✓ note saved"); }
        else if (a.type === "reject") console.warn("[telegram] rejected message from", u.message?.from?.id);
      } catch (e: any) { console.error("[telegram] handling failed:", e.message); await reply("⚠️ could not save: server unreachable?"); }
    }
  } catch (e: any) { console.error("[telegram] poll error:", e.message); await new Promise((r) => setTimeout(r, 5000)); }
}
