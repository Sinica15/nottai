/** Pure mapping from Telegram shapes to Personal OS inbox items. No network. */
export interface InboxDraft {
  externalId: string; text: string; originalDate: number; source: "telegram"; tags: string[];
  provenance: Record<string, unknown>;
  /** Relative path (export) or Bot API file_id (bot) of attached media. */
  media?: { ref: string; name: string; mime?: string; kind: string };
}

type Entity = string | { type: string; text: string; href?: string };
const flatten = (t: unknown): string =>
  typeof t === "string" ? t : Array.isArray(t) ? (t as Entity[]).map((e) => (typeof e === "string" ? e : e.type === "text_link" && e.href ? `${e.text} (${e.href})` : e.text)).join("") : "";

/** Telegram Desktop "Export chat history" JSON message -> draft. Returns null for service messages. */
export function mapExportMessage(chatId: string | number, m: any): InboxDraft | null {
  if (m.type !== "message") return null;
  const text = flatten(m.text).trim();
  const mediaRel: string | undefined = m.photo ?? m.file;
  const kind = m.photo ? "photo" : (m.media_type ?? (m.file ? "file" : undefined));
  if (!text && !mediaRel) return null;
  const tags = ["telegram"]; if (m.forwarded_from) tags.push("forwarded");
  if (kind === "voice_message" || kind === "video_message") tags.push(kind === "voice_message" ? "voice" : "video-note");
  const date = m.date_unixtime ? Number(m.date_unixtime) * 1000 : Date.parse(m.date + "Z");
  return {
    externalId: `telegram:${chatId}:${m.id}`, text, originalDate: date, source: "telegram", tags,
    provenance: { chatId, messageId: m.id, from: m.from, fromId: m.from_id, forwardedFrom: m.forwarded_from, replyTo: m.reply_to_message_id, edited: m.edited, mediaKind: kind },
    media: mediaRel && !String(mediaRel).startsWith("(") ? { ref: mediaRel, name: mediaRel.split("/").pop()!, mime: m.mime_type, kind: kind ?? "file" } : undefined,
  };
}

/** Bot API update -> draft (or command). */
export type BotAction =
  | { type: "inbox"; draft: InboxDraft }
  | { type: "task"; title: string }
  | { type: "note"; title: string; body: string }
  | { type: "reject"; reason: string }
  | { type: "ignore" };

export function mapUpdate(update: any, allowed: Set<string>): BotAction {
  const m = update.message ?? update.channel_post;
  if (!m) return { type: "ignore" };
  if (!allowed.has(String(m.from?.id))) return { type: "reject", reason: "not allowed" };
  const text: string = (m.text ?? m.caption ?? "").trim();
  const cmd = /^\/(task|note)(?:@\w+)?\s+([\s\S]+)/.exec(text);
  if (cmd) {
    if (cmd[1] === "task") return { type: "task", title: cmd[2]!.split("\n")[0]!.slice(0, 300) };
    const [title, ...rest] = cmd[2]!.split("\n"); return { type: "note", title: title!.slice(0, 300), body: rest.join("\n").trim() };
  }
  if (/^\/\w+/.test(text) && !m.photo && !m.voice) return { type: "ignore" };
  let media: InboxDraft["media"];
  if (m.photo?.length) { const p = m.photo[m.photo.length - 1]; media = { ref: p.file_id, name: `photo-${m.message_id}.jpg`, mime: "image/jpeg", kind: "photo" }; }
  else if (m.voice) media = { ref: m.voice.file_id, name: `voice-${m.message_id}.ogg`, mime: m.voice.mime_type ?? "audio/ogg", kind: "voice_message" };
  else if (m.video_note) media = { ref: m.video_note.file_id, name: `videonote-${m.message_id}.mp4`, mime: "video/mp4", kind: "video_message" };
  else if (m.video) media = { ref: m.video.file_id, name: m.video.file_name ?? `video-${m.message_id}.mp4`, mime: m.video.mime_type, kind: "video" };
  else if (m.audio) media = { ref: m.audio.file_id, name: m.audio.file_name ?? `audio-${m.message_id}.mp3`, mime: m.audio.mime_type, kind: "audio" };
  else if (m.document) media = { ref: m.document.file_id, name: m.document.file_name ?? `doc-${m.message_id}`, mime: m.document.mime_type, kind: "document" };
  if (!text && !media) return { type: "ignore" };
  const fwd = m.forward_origin ?? m.forward_from ?? m.forward_from_chat;
  return { type: "inbox", draft: {
    externalId: `telegram:${m.chat.id}:${m.message_id}`, text, originalDate: (m.forward_date ?? m.date) * 1000, source: "telegram",
    tags: ["telegram", ...(fwd ? ["forwarded"] : []), ...(m.voice ? ["voice"] : []), ...(m.video_note ? ["video-note"] : [])],
    provenance: { chatId: m.chat.id, messageId: m.message_id, from: m.from?.username ?? m.from?.id, forwarded: !!fwd, forwardedFrom: fwd ?? undefined }, media,
  } };
}
