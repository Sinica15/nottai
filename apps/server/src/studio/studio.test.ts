import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { buildApp } from "../app";
import { openDb } from "../db";
import { boxOf, elementsOf, readBoard, setBox, setText } from "./board";
import { canvasLines } from "./context";

const A = { authorization: "Bearer api" }, M = { authorization: "Bearer mcp" };
let app: ReturnType<typeof buildApp>;
beforeEach(() => { app = buildApp(openDb(":memory:").db, { apiToken: "api", runnerToken: "run", mcpToken: "mcp", mcpWrite: true, dataDir: mkdtempSync(join(tmpdir(), "pos-")), workspacesRoot: "/workspaces" }); });
afterEach(() => app.close());
const j = async (method: any, url: string, payload?: any, headers = A) => { const r = await app.inject({ method, url, headers, payload }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }; };
/** What an editor does: its own replica of the document, edits sent back as increments. */
const replica = async (id: string) => { const d = new Y.Doc(); Y.applyUpdate(d, Buffer.from((await j("GET", `/api/studio/${id}`)).body.state, "base64")); return d; };
const edit = async (id: string, fn: (d: Y.Doc) => void) => { const d = await replica(id); const before = Y.encodeStateVector(d); fn(d); await j("POST", `/api/studio/${id}/updates`, { update: Buffer.from(Y.encodeStateAsUpdate(d, before)).toString("base64"), origin: "test" }); };
const apply = (id: string, ops: unknown[], extra: object = {}, headers = A) => j("POST", `/api/studio/${id}/operations`, { ops, ...extra }, headers);
const newDoc = async () => (await j("POST", "/api/studio", { title: "Б" })).body.id as string;
const overlap = (a: any, b: any) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const SEED = [
  { op: "node", ref: "a", text: "Идея: умная лампа" }, { op: "node", ref: "b", text: "Что с питанием?", kind: "question" },
  { op: "node", ref: "c", text: "Можно взять ESP32", kind: "suggestion" },
  { op: "edge", from: "a", to: "b" }, { op: "edge", from: "a", to: "c", label: "вариант" }, { op: "group", title: "Железо", nodes: ["b", "c"] },
];

describe("studio board", () => {
  it("builds a board from operations with a layout that does not overlap, and survives a reload", async () => {
    const id = await newDoc();
    const out = (await apply(id, SEED)).body;
    expect(out.errors).toEqual([]);
    const board = readBoard(await replica(id));
    expect(board.nodes.map((n) => n.text).sort()).toEqual(["Идея: умная лампа", "Можно взять ESP32", "Что с питанием?"]);
    expect(board.edges).toHaveLength(2);
    expect(board.groups[0]).toMatchObject({ title: "Железо" }); expect(board.groups[0]!.nodes).toHaveLength(2);
    for (const a of board.nodes) for (const b of board.nodes) if (a !== b) expect(overlap(a, b)).toBe(false);
    const view = (await j("GET", `/api/studio/${id}/view`)).body;
    expect(view.board).toContain("[question]"); expect(view.board).not.toContain("xywh");
  });

  it("expanding one branch leaves manual positions and unrelated cards alone", async () => {
    const id = await newDoc(); const first = (await apply(id, SEED)).body; const { a, b, c } = first.ids;
    await edit(id, (d) => setBox(d, a, { ...boxOf(d, a)!, x: 1234, y: 777 }));
    const before = readBoard(await replica(id));
    await apply(id, [{ op: "node", ref: "n", text: "Аккумулятор 18650" }, { op: "edge", from: b, to: "n" }]);
    const after = readBoard(await replica(id));
    for (const n of before.nodes) expect(after.nodes.find((x) => x.id === n.id)).toMatchObject({ x: n.x, y: n.y, text: n.text });
    const fresh = after.nodes.find((n) => n.text === "Аккумулятор 18650")!;
    for (const n of after.nodes) if (n !== fresh) expect(overlap(fresh, n)).toBe(false);
    expect(after.nodes.find((n) => n.id === c)).toBeTruthy();
  });

  it("undoes an AI batch but keeps what the user changed", async () => {
    const id = await newDoc(); const { a } = (await apply(id, SEED)).body.ids;
    const batch = (await apply(id, [{ op: "node", ref: "x", text: "Лишнее" }, { op: "node", ref: "y", text: "Поправлю сам" }, { op: "update", id: a, text: "Идея: лампа v2" }])).body;
    await edit(id, (d) => setText(d, batch.ids.y, "Мой текст"));
    const undone = (await j("POST", `/api/studio/batches/${batch.id}/undo`)).body;
    expect(undone.status).toBe("undone"); expect(undone.errors.join()).toContain("меняли");
    const texts = readBoard(await replica(id)).nodes.map((n) => n.text);
    expect(texts).toContain("Идея: умная лампа"); expect(texts).toContain("Мой текст"); expect(texts).not.toContain("Лишнее");
    expect((await j("POST", `/api/studio/batches/${batch.id}/undo`)).status).toBe(409);
  });

  it("keeps deletions and suggestions waiting for the user; the MCP token cannot accept them", async () => {
    const id = await newDoc(); const { b } = (await apply(id, SEED, {}, M)).body.ids;
    await apply(id, [{ op: "delete", id: b }], {}, M);
    let batches = (await j("GET", `/api/studio/${id}/batches`)).body;
    const pending = batches.find((x: any) => x.status === "proposed");
    expect(pending.changes[0]).toMatchObject({ kind: "remove" });
    expect(readBoard(await replica(id)).nodes).toHaveLength(3);
    expect((await j("POST", `/api/studio/batches/${pending.id}/accept`, {}, M)).status).toBe(403);
    await j("POST", `/api/studio/batches/${pending.id}/accept`);
    expect(readBoard(await replica(id)).nodes).toHaveLength(2);
    const s = (await apply(id, [{ op: "node", text: "Только предложение" }], { mode: "suggest" })).body;
    expect(s.status).toBe("proposed"); expect(readBoard(await replica(id)).nodes).toHaveLength(2);
    await j("POST", `/api/studio/batches/${s.id}/reject`);
    expect(readBoard(await replica(id)).nodes).toHaveLength(2);
  });

  it("is idempotent, reports bad operations, and references entities without copying or deleting them", async () => {
    const id = await newDoc();
    const note = (await j("POST", "/api/notes", { title: "Схема питания", body: "длинный текст заметки" })).body;
    const ops = [{ op: "ref", ref: "r", entityType: "note", entityId: note.id }, { op: "edge", from: "r", to: "nope" }, { op: "bogus" }];
    const one = (await apply(id, ops, { idempotencyKey: "k1" })).body, two = (await apply(id, ops, { idempotencyKey: "k1" })).body;
    expect(two.id).toBe(one.id); expect(one.errors).toHaveLength(2);
    let board = readBoard(await replica(id));
    expect(board.nodes).toHaveLength(1); expect(board.nodes[0]!.text).toBe("📝 Схема питания"); expect(board.nodes[0]!.meta.refId).toBe(note.id);
    await j("PATCH", `/api/notes/${note.id}`, { title: "Новое имя" });
    expect(readBoard(await replica(id)).nodes[0]!.text).toBe("📝 Новое имя");
    await apply(id, [{ op: "delete", id: board.nodes[0]!.id }]);
    board = readBoard(await replica(id)); expect(board.nodes).toHaveLength(0);
    expect((await j("GET", `/api/notes/${note.id}`)).status).toBe(200);
  });

  it("keeps groups around their cards when the layout is changed", async () => {
    const id = await newDoc(); await apply(id, SEED);
    await apply(id, [{ op: "layout", algorithm: "tree" }]);
    const board = readBoard(await replica(id)), frame = boxOf(await replica(id), board.groups[0]!.id)!;
    for (const n of board.nodes) {
      const inside = n.x >= frame.x && n.y >= frame.y && n.x + n.w <= frame.x + frame.w && n.y + n.h <= frame.y + frame.h;
      expect(inside).toBe(board.groups[0]!.nodes.includes(n.id));
    }
  });

  it("keeps the source page of a researched card, also after its text changes", async () => {
    const id = await newDoc();
    const out = (await apply(id, [{ op: "node", ref: "a", text: "Экран 1.6 дюйма", url: "https://www.example.com/fit3" }, { op: "node", text: "x", url: "javascript:alert(1)" }])).body;
    expect(out.errors).toHaveLength(1);
    await apply(id, [{ op: "update", id: out.ids.a, text: "Экран 1.6 дюйма, AMOLED" }]);
    const doc = await replica(id);
    expect(readBoard(doc).nodes.map((n) => n.text)).toEqual(["Экран 1.6 дюйма, AMOLED\n↗ example.com"]);
    expect((await j("GET", `/api/studio/${id}/view`)).body.board).toContain("url=https://www.example.com/fit3");
  });

  it("finds related notes by any word of the query", async () => {
    await j("POST", "/api/notes", { title: "Насос и датчики", body: "мембранный насос тише" });
    const hits = (await j("GET", `/api/studio/search?q=${encodeURIComponent("автополив ESP32 насоса датчик")}`)).body;
    expect(hits.map((h: any) => h.title)).toContain("Насос и датчики");
  });

  it("creates real tasks from cards", async () => {
    const id = await newDoc(); const { c } = (await apply(id, SEED)).body.ids;
    await apply(id, [{ op: "task", from: c, title: "Купить ESP32" }]);
    expect((await j("GET", "/api/tasks")).body.map((t: any) => t.title)).toContain("Купить ESP32");
    expect(elementsOf(await replica(id)).has(c)).toBe(true);
  });
});

describe("agent output", () => {
  it("takes only complete JSON lines inside canvas fences", () => {
    const text = 'Вот:\n```canvas\n{"op":"node","text":"a"},\n{"op":"node","text":"b"';
    expect(canvasLines(text, false)).toEqual(['{"op":"node","text":"a"}']);
    expect(canvasLines(text + '}\n```\n{"op":"x"}', true)).toEqual(['{"op":"node","text":"a"}', '{"op":"node","text":"b"}']);
  });
});
