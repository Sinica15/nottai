import { describe, expect, it } from "vitest";
import { mapExportMessage, mapUpdate } from "./mapping";

// Fixtures follow the documented Telegram Desktop export / Bot API shapes; NOT captured from a live account.
describe("telegram export mapping", () => {
  it("maps text with entities, voice, forwarded; skips service messages", () => {
    const t = mapExportMessage(42, { id: 7, type: "message", date: "2024-03-01T10:00:00", date_unixtime: "1709287200", from: "Me", text: ["see ", { type: "text_link", text: "this", href: "https://x.io" }] })!;
    expect(t.text).toBe("see this (https://x.io)"); expect(t.externalId).toBe("telegram:42:7"); expect(t.originalDate).toBe(1709287200000);
    const v = mapExportMessage(42, { id: 8, type: "message", date_unixtime: "1", file: "voice_messages/a.ogg", media_type: "voice_message", mime_type: "audio/ogg", text: "", forwarded_from: "Bob" })!;
    expect(v.tags).toEqual(expect.arrayContaining(["voice", "forwarded"])); expect(v.media).toMatchObject({ ref: "voice_messages/a.ogg", name: "a.ogg" });
    expect(mapExportMessage(42, { id: 9, type: "service", action: "join" })).toBeNull();
    expect(mapExportMessage(42, { id: 10, type: "message", text: "", photo: "(File not included. Change data export settings to download.)" })?.media).toBeUndefined();
  });
});
describe("bot update mapping", () => {
  const allowed = new Set(["1"]);
  const base = { message_id: 5, date: 100, chat: { id: 9 }, from: { id: 1 } };
  it("only allowed users; commands; media; forwards", () => {
    expect(mapUpdate({ message: { ...base, from: { id: 2 }, text: "hi" } }, allowed).type).toBe("reject");
    expect(mapUpdate({ message: { ...base, text: "/task buy milk\nmore" } }, allowed)).toEqual({ type: "task", title: "buy milk" });
    expect(mapUpdate({ message: { ...base, text: "/note Title\nbody here" } }, allowed)).toEqual({ type: "note", title: "Title", body: "body here" });
    const voice = mapUpdate({ message: { ...base, voice: { file_id: "F", mime_type: "audio/ogg" } } }, allowed);
    expect(voice).toMatchObject({ type: "inbox", draft: { media: { ref: "F", kind: "voice_message" }, tags: expect.arrayContaining(["voice"]) } });
    const fwd = mapUpdate({ message: { ...base, text: "x", forward_origin: { type: "user" }, forward_date: 50 } }, allowed) as any;
    expect(fwd.draft.originalDate).toBe(50000); expect(fwd.draft.tags).toContain("forwarded");
    expect(mapUpdate({ message: { ...base, text: "/start" } }, allowed).type).toBe("ignore");
  });
});
