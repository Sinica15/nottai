// The Yjs layout BlockSuite 0.22 uses (captured from the live editor), read and written with plain `yjs`.
import { randomBytes } from "node:crypto";
import * as Y from "yjs";
import type { StudioNodeKind } from "@pos/contracts";

const NATIVE = "$blocksuite:internal:native$";
export const newId = () => randomBytes(8).toString("base64url").slice(0, 10);

type YMap = Y.Map<any>;
export interface Box { x: number; y: number; w: number; h: number }
export const parseXywh = (s: unknown): Box => { try { const [x, y, w, h] = JSON.parse(String(s)); return { x, y, w, h }; } catch { return { x: 0, y: 0, w: 220, h: 60 }; } };
export const xywh = (b: Box) => `[${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.w)},${Math.round(b.h)}]`;

export interface NodeMeta { kind?: StudioNodeKind; refType?: string; refId?: string; taskId?: string; runId?: string; url?: string; sourceConversationId?: string; sourceMessageId?: string }
export interface BoardNode extends Box { id: string; type: "shape" | "note" | "text"; text: string; meta: NodeMeta; group?: string }
export interface BoardEdge { id: string; from: string; to: string; label: string }
export interface BoardGroup { id: string; title: string; nodes: string[]; frame: boolean }
export interface Board { nodes: BoardNode[]; edges: BoardEdge[]; groups: BoardGroup[] }

const block = (id: string, flavour: string, version: number, children: string[], props: Record<string, unknown>) => {
  const m = new Y.Map<unknown>();
  m.set("sys:id", id); m.set("sys:flavour", flavour); m.set("sys:version", version);
  const c = new Y.Array<string>(); c.push(children); m.set("sys:children", c);
  for (const [k, v] of Object.entries(props)) m.set("prop:" + k, v);
  return m;
};

/** A new empty board: page → surface. */
export function createBoardDoc(title: string): Y.Doc {
  const doc = new Y.Doc();
  const blocks = doc.getMap<YMap>("blocks");
  const root = newId(), surface = newId();
  const elements = new Y.Map<unknown>(); elements.set("type", NATIVE); elements.set("value", new Y.Map());
  doc.transact(() => {
    blocks.set(root, block(root, "affine:page", 2, [surface], { title: new Y.Text(title) }));
    blocks.set(surface, block(surface, "affine:surface", 5, [], { elements }));
  });
  return doc;
}

export const blocksOf = (doc: Y.Doc) => doc.getMap<YMap>("blocks");
export const metaOf = (doc: Y.Doc) => doc.getMap<NodeMeta>("pos:meta");
const findBlock = (doc: Y.Doc, flavour: string) => [...blocksOf(doc).values()].find((b) => b.get("sys:flavour") === flavour);
export const surfaceOf = (doc: Y.Doc) => findBlock(doc, "affine:surface")!;
export const elementsOf = (doc: Y.Doc) => (surfaceOf(doc).get("prop:elements") as YMap).get("value") as Y.Map<YMap>;
const str = (v: unknown) => (v instanceof Y.Text ? v.toString() : typeof v === "string" ? v : "");

/** Text of a note block = its descendants' texts. */
function blockText(doc: Y.Doc, id: string): string {
  const b = blocksOf(doc).get(id); if (!b) return "";
  const own = str(b.get("prop:text"));
  const kids = (b.get("sys:children") as Y.Array<string> | undefined)?.toArray() ?? [];
  return [own, ...kids.map((k) => blockText(doc, k))].filter(Boolean).join("\n");
}

export function readBoard(doc: Y.Doc): Board {
  const meta = metaOf(doc), nodes: BoardNode[] = [], edges: BoardEdge[] = [], groups: BoardGroup[] = [];
  for (const [id, el] of elementsOf(doc).entries()) {
    const type = el.get("type") as string;
    if (type === "shape" || type === "text") nodes.push({ id, type, text: str(el.get("text")), meta: meta.get(id) ?? {}, ...parseXywh(el.get("xywh")) });
    else if (type === "connector") {
      const from = (el.get("source") as { id?: string } | undefined)?.id, to = (el.get("target") as { id?: string } | undefined)?.id;
      if (from && to) edges.push({ id, from, to, label: str(el.get("text")) });
    } else if (type === "group") {
      groups.push({ id, title: str(el.get("title")), nodes: [...((el.get("children") as YMap | undefined)?.keys() ?? [])], frame: false });
    }
  }
  for (const [id, b] of blocksOf(doc).entries()) {
    const f = b.get("sys:flavour");
    if (f === "affine:note") nodes.push({ id, type: "note", text: blockText(doc, id), meta: meta.get(id) ?? {}, ...parseXywh(b.get("prop:xywh")) });
    if (f === "affine:frame") {
      const kids = b.get("prop:childElementIds");
      groups.push({ id, title: str(b.get("prop:title")), nodes: kids instanceof Y.Map ? [...kids.keys()] : Object.keys((kids as object) ?? {}), frame: true });
    }
  }
  // Frames the user draws by hand carry no member list: membership is then "lies inside".
  for (const g of groups.filter((g) => g.frame && !g.nodes.length)) {
    const b = parseXywh(blocksOf(doc).get(g.id)!.get("prop:xywh"));
    g.nodes = nodes.filter((n) => n.x >= b.x && n.y >= b.y && n.x + n.w <= b.x + b.w && n.y + n.h <= b.y + b.h).map((n) => n.id);
  }
  for (const g of groups) for (const id of g.nodes) { const n = nodes.find((n) => n.id === id); if (n) n.group = g.id; }
  return { nodes, edges, groups };
}

/** Sticky notes: a flat colour per kind, no outline. The same paper in light and dark. */
export const STYLE: Record<StudioNodeKind | "ref", { fill: string }> = {
  idea: { fill: "#fdeb95" },
  statement: { fill: "#c7ddff" },
  interpretation: { fill: "#e2d6ff" },
  question: { fill: "#ffd3a8" },
  suggestion: { fill: "#c9efc0" },
  ref: { fill: "#e4e7ee" },
};

/** A sourced card names its site on the card itself; the full address lives in the card's metadata. */
export function withSource(text: string, url: string | undefined): string {
  const bare = text.replace(/\n↗ \S+$/, "");
  if (!url) return bare;
  try { return `${bare}\n↗ ${new URL(url).hostname.replace(/^www\./, "")}`; } catch { return bare; }
}

export function sizeFor(text: string): { w: number; h: number } {
  const w = text.length > 90 ? 300 : 230, per = Math.floor((w - 40) / 9);
  const lines = text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / per)), 0);
  return { w, h: Math.max(64, 24 * lines + 32) };
}

let order = 0;
/** Fractional-indexing key that sorts after existing ones. */
const nextIndex = (doc: Y.Doc) => {
  const D = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const n = (elementsOf(doc).size + blocksOf(doc).size + order++) % (62 * 62);
  return "b" + D[Math.floor(n / 62)] + D[n % 62];
};
const seed = () => randomBytes(4).readUInt32BE() >>> 1;
const putElement = (doc: Y.Doc, id: string, props: Record<string, unknown>) => {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries({ index: nextIndex(doc), seed: seed(), id, ...props })) m.set(k, v);
  elementsOf(doc).set(id, m);
};

export function styleProps(kind: StudioNodeKind | "ref") {
  const s = STYLE[kind];
  return { fillColor: s.fill, strokeColor: s.fill, strokeStyle: "none" };
}

export function addShape(doc: Y.Doc, id: string, text: string, kind: StudioNodeKind | "ref", box: Box) {
  putElement(doc, id, {
    type: "shape", shapeType: "rect", shapeStyle: "General", radius: 6, filled: true, strokeWidth: 2, roughness: 0, ...styleProps(kind),
    color: "#1f2328", fontSize: 16, textAlign: "left", textVerticalAlign: "top", text: new Y.Text(text), textResizing: 1, padding: [14, 16], rotate: 0, xywh: xywh(box),
  });
}

export function addConnector(doc: Y.Doc, id: string, from: string, to: string, label: string) {
  putElement(doc, id, {
    type: "connector", mode: 2, roughness: 0, stroke: "#8a8f98", strokeStyle: "solid", strokeWidth: 2,
    source: { id: from }, target: { id: to }, ...(label ? { text: new Y.Text(label) } : {}),
  });
}

/** Visual groups are frames (titled containers behind the nodes). */
export function addFrame(doc: Y.Doc, id: string, title: string, box: Box, members: string[]) {
  const kids = new Y.Map<boolean>(); for (const m of members) kids.set(m, true);
  blocksOf(doc).set(id, block(id, "affine:frame", 1, [], {
    title: new Y.Text(title), background: "transparent", xywh: xywh(box), index: nextIndex(doc), childElementIds: kids,
    presentationIndex: "a0" + newId().replace(/[^A-Za-z0-9]/g, "V") + "V", lockedBySelf: false,
  }));
  const s = surfaceOf(doc).get("sys:children") as Y.Array<string>;
  s.push([id]);
}

export function removeBlock(doc: Y.Doc, id: string) {
  for (const b of blocksOf(doc).values()) {
    const c = b.get("sys:children") as Y.Array<string> | undefined; if (!c) continue;
    const i = c.toArray().indexOf(id); if (i >= 0) c.delete(i, 1);
  }
  const walk = (bid: string) => { const b = blocksOf(doc).get(bid); if (!b) return; for (const k of (b.get("sys:children") as Y.Array<string>).toArray()) walk(k); blocksOf(doc).delete(bid); };
  walk(id);
}

export function boxOf(doc: Y.Doc, id: string): Box | null {
  const el = elementsOf(doc).get(id); if (el) return el.get("xywh") ? parseXywh(el.get("xywh")) : null;
  const b = blocksOf(doc).get(id); return b?.get("prop:xywh") ? parseXywh(b.get("prop:xywh")) : null;
}
export function setBox(doc: Y.Doc, id: string, box: Box) {
  const el = elementsOf(doc).get(id); if (el) return void el.set("xywh", xywh(box));
  blocksOf(doc).get(id)?.set("prop:xywh", xywh(box));
}

export function setText(doc: Y.Doc, id: string, text: string) {
  const el = elementsOf(doc).get(id);
  if (el) return void el.set(el.get("type") === "group" ? "title" : "text", new Y.Text(text));
  const b = blocksOf(doc).get(id); if (!b) return;
  if (b.get("sys:flavour") === "affine:frame") return void b.set("prop:title", new Y.Text(text));
  // note block: replace its paragraphs with one
  const kids = b.get("sys:children") as Y.Array<string>;
  for (const k of kids.toArray()) blocksOf(doc).delete(k);
  kids.delete(0, kids.length);
  const pid = newId();
  blocksOf(doc).set(pid, block(pid, "affine:paragraph", 1, [], { type: "text", text: new Y.Text(text), collapsed: false }));
  kids.push([pid]);
}

/** Serialisable copy of one element/block, enough to bring it back. */
export type Snapshot = { where: "element" | "block"; data: unknown; meta: NodeMeta | null; parent?: string };
const pack = (v: unknown): unknown =>
  v instanceof Y.Text ? { $text: v.toString() } : v instanceof Y.Map ? { $map: [...v.entries()].map(([k, x]) => [k, pack(x)]) }
    : v instanceof Y.Array ? { $arr: v.toArray().map(pack) } : v;
const unpack = (v: any): unknown =>
  v && typeof v === "object" && "$text" in v ? new Y.Text(v.$text) : v && typeof v === "object" && "$map" in v ? new Y.Map(v.$map.map(([k, x]: [string, unknown]) => [k, unpack(x)]))
    : v && typeof v === "object" && "$arr" in v ? Y.Array.from(v.$arr.map(unpack)) : v;

export function snapshot(doc: Y.Doc, id: string): Snapshot | null {
  const meta = metaOf(doc).get(id) ?? null;
  const el = elementsOf(doc).get(id); if (el) return { where: "element", data: pack(el), meta };
  const b = blocksOf(doc).get(id); if (!b) return null;
  const parent = [...blocksOf(doc).entries()].find(([, p]) => (p.get("sys:children") as Y.Array<string> | undefined)?.toArray().includes(id))?.[0];
  const family: [string, unknown][] = [];
  const walk = (bid: string) => { const x = blocksOf(doc).get(bid); if (!x) return; family.push([bid, pack(x)]); for (const k of (x.get("sys:children") as Y.Array<string>).toArray()) walk(k); };
  walk(id);
  return { where: "block", data: family, meta, parent };
}

export function restore(doc: Y.Doc, id: string, s: Snapshot) {
  if (s.where === "element") elementsOf(doc).set(id, unpack(s.data) as YMap);
  else {
    for (const [bid, data] of s.data as [string, unknown][]) blocksOf(doc).set(bid, unpack(data) as YMap);
    const kids = s.parent ? (blocksOf(doc).get(s.parent)?.get("sys:children") as Y.Array<string> | undefined) : undefined;
    if (kids && !kids.toArray().includes(id)) kids.push([id]);
  }
  if (s.meta) metaOf(doc).set(id, s.meta); else metaOf(doc).delete(id);
}

export function remove(doc: Y.Doc, id: string) {
  if (elementsOf(doc).has(id)) elementsOf(doc).delete(id); else removeBlock(doc, id);
  metaOf(doc).delete(id);
}
