// Deterministic placement: agents describe structure, coordinates come from here (ELK for whole layouts, collision search for additions).
import ELKModule from "elkjs/lib/elk.bundled.js";
import type { Board, Box } from "./board";

const ELK = ((ELKModule as unknown as { default?: unknown }).default ?? ELKModule) as new () => { layout(g: unknown): Promise<any> };
const elk = new ELK();
export type Algorithm = "layered" | "tree" | "grid";

const WALL = 4; // stickers per row
const overlaps = (a: Box, b: Box, gap = 24) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Full layout of `ids` (default: every node); groups become compound nodes. The result keeps the set's old top-left corner. */
export async function layoutAll(board: Board, algorithm: Algorithm, ids?: string[]): Promise<Map<string, Box>> {
  const nodes = board.nodes.filter((n) => !ids || ids.includes(n.id));
  const out = new Map<string, Box>(); if (!nodes.length) return out;
  const origin = { x: Math.min(...nodes.map((n) => n.x)), y: Math.min(...nodes.map((n) => n.y)) };
  // trees and grids cannot keep a group's cards together, so a grouped board is always laid out in layers
  if (board.groups.some((g) => g.nodes.some((id) => nodes.some((n) => n.id === id)))) algorithm = "layered";
  // loose stickers (no links, no groups) read best as a wall of rows
  if (!board.groups.length && !board.edges.length) algorithm = "grid";
  if (algorithm === "grid") {
    const cols = Math.ceil(Math.sqrt(nodes.length)); let x = 0, y = 0, rowH = 0;
    nodes.forEach((n, i) => { if (i && i % cols === 0) { x = 0; y += rowH + 40; rowH = 0; } out.set(n.id, { x: origin.x + x, y: origin.y + y, w: n.w, h: n.h }); x += n.w + 40; rowH = Math.max(rowH, n.h); });
    return out;
  }
  const inSet = new Set(nodes.map((n) => n.id));
  const groups = board.groups.filter((g) => g.nodes.some((id) => inSet.has(id)));
  const grouped = new Set<string>();
  const leaf = (id: string) => { const n = nodes.find((n) => n.id === id)!; return { id, width: n.w, height: n.h }; };
  const options = algorithm === "tree"
    ? { "elk.algorithm": "mrtree", "elk.direction": "RIGHT", "elk.spacing.nodeNode": "40", "elk.spacing.edgeNode": "30" }
    : { "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.layered.spacing.nodeNodeBetweenLayers": "110", "elk.spacing.nodeNode": "36", "elk.spacing.componentComponent": "60" };
  const children: any[] = groups.map((g) => {
    const members = g.nodes.filter((id) => inSet.has(id) && !grouped.has(id)); members.forEach((id) => grouped.add(id));
    return { id: "g:" + g.id, layoutOptions: { ...options, "elk.padding": "[top=56,left=28,bottom=28,right=28]" }, children: members.map(leaf) };
  }).filter((g) => g.children.length);
  children.push(...nodes.filter((n) => !grouped.has(n.id)).map((n) => leaf(n.id)));
  const edges = board.edges.filter((e) => inSet.has(e.from) && inSet.has(e.to)).map((e) => ({ id: e.id, sources: [e.from], targets: [e.to] }));
  const graph = await elk.layout({ id: "root", layoutOptions: { ...options, "elk.hierarchyHandling": "INCLUDE_CHILDREN" }, children, edges });
  const walk = (list: any[], dx: number, dy: number) => {
    for (const c of list ?? []) {
      if (c.children) walk(c.children, dx + c.x, dy + c.y);
      else out.set(c.id, { x: origin.x + dx + c.x, y: origin.y + dy + c.y, w: c.width, h: c.height });
    }
  };
  walk(graph.children, 0, 0);
  return out;
}

/** Places only the `fresh` nodes: next to what they connect to (or their group), never moving anything else. */
export function placeNew(board: Board, fresh: string[]): Map<string, Box> {
  const pending = new Set(fresh), out = new Map<string, Box>();
  const placed: Box[] = board.nodes.filter((n) => !pending.has(n.id));
  const at = (id: string) => out.get(id) ?? board.nodes.find((n) => n.id === id && !pending.has(n.id));
  const free = (b: Box) => { let y = b.y; for (let i = 0; i < 400; i++) { const c = { ...b, y }; const hit = placed.find((p) => overlaps(c, p)); if (!hit) return c; y = hit.y + hit.h + 28; } return b; };
  const put = (id: string, x: number, y: number) => { const n = board.nodes.find((n) => n.id === id)!; const b = free({ x, y, w: n.w, h: n.h }); out.set(id, b); placed.push(b); pending.delete(id); };
  for (let progressed = true; progressed && pending.size;) {
    progressed = false;
    for (const id of [...pending]) {
      const parent = board.edges.find((e) => e.to === id && at(e.from)), child = board.edges.find((e) => e.from === id && at(e.to));
      const mate = board.groups.find((g) => g.nodes.includes(id))?.nodes.map(at).find(Boolean);
      const me = board.nodes.find((n) => n.id === id)!;
      if (parent) { const p = at(parent.from)!; put(id, p.x + p.w + 100, p.y); progressed = true; }
      else if (child) { const c = at(child.to)!; put(id, c.x - me.w - 100, c.y); progressed = true; }
      else if (mate) { put(id, mate.x, mate.y + mate.h + 28); progressed = true; }
    }
    if (!progressed && pending.size) { // a loose sticker: the first free spot of a wall a few notes wide
      const id = [...pending][0]!, me = board.nodes.find((n) => n.id === id)!;
      const left = placed.length ? Math.min(...placed.map((p) => p.x)) : 0, top = placed.length ? Math.min(...placed.map((p) => p.y)) : 0;
      let spot: Box | null = null;
      for (let row = 0; !spot; row++) for (let col = 0; col < WALL && !spot; col++) {
        const c = { x: left + col * 270, y: top + row * 40, w: me.w, h: me.h };
        if (!placed.some((p) => overlaps(c, p))) spot = c;
      }
      put(id, spot.x, spot.y); progressed = true;
    }
  }
  return out;
}

export const boundsOf = (boxes: Box[], pad = 28, top = 56): Box => {
  const x = Math.min(...boxes.map((b) => b.x)) - pad, y = Math.min(...boxes.map((b) => b.y)) - top;
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) + pad - x, h: Math.max(...boxes.map((b) => b.y + b.h)) + pad - y };
};
