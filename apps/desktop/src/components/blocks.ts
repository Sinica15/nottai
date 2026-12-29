/**
 * Tables and charts of a markdown text, as plain DOM so the chat (React) and the note editor (CodeMirror) draw the same thing.
 */
import { ChartSpec } from "@pos/contracts";

export type Block = { type: "md" | "table" | "chart"; src: string; from: number; to: number };

const ROW = /^\s*\|.*\|\s*$/, RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** Cuts a text into tables, charts and everything between them. `from`/`to` are character offsets. */
export function splitBlocks(text: string): Block[] {
  const lines = text.split("\n"), out: Block[] = [];
  const at: number[] = []; let pos = 0; for (const l of lines) { at.push(pos); pos += l.length + 1; }
  let plain = 0, fence = false;
  const push = (type: Block["type"], a: number, b: number) => { if (b > a) out.push({ type, src: lines.slice(a, b).join("\n"), from: at[a]!, to: at[b - 1]! + lines[b - 1]!.length }); };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (!fence && /^```chart\s*$/.test(l)) {
      const end = lines.findIndex((x, j) => j > i && /^```\s*$/.test(x));
      if (end < 0) break;
      push("md", plain, i); push("chart", i, end + 1); plain = end + 1; i = end;
    } else if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    else if (!fence && ROW.test(l) && RULE.test(lines[i + 1] ?? "")) {
      let end = i + 2; while (end < lines.length && ROW.test(lines[end]!)) end++;
      push("md", plain, i); push("table", i, end); plain = end; i = end - 1;
    }
  }
  push("md", plain, lines.length);
  return out;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

/** Inline markdown of a cell: bold, code and links. Built from text nodes, never from HTML. */
function inline(parent: HTMLElement, text: string) {
  for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/)) {
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) { const a = el("a", "", link[1]); a.href = link[2]!; a.target = "_blank"; a.rel = "noreferrer"; parent.append(a); }
    else if (part.startsWith("**") && part.length > 4) parent.append(el("b", "", part.slice(2, -2)));
    else if (part.startsWith("`") && part.length > 2) parent.append(el("code", "", part.slice(1, -1)));
    else parent.append(part);
  }
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

function table(head: string[], rows: string[][]) {
  const wrap = el("div", "tbl"), t = el("table"), tr = el("tr");
  for (const h of head) { const th = el("th"); inline(th, h); tr.append(th); }
  const thead = el("thead"); thead.append(tr); t.append(thead);
  const body = el("tbody");
  for (const r of rows) { const row = el("tr"); head.forEach((_, i) => { const td = el("td"); inline(td, r[i] ?? ""); row.append(td); }); body.append(row); }
  t.append(body); wrap.append(t); return wrap;
}

export const tableDom = (src: string) => { const [head, , ...rows] = src.split("\n"); return table(cells(head!), rows.map(cells)); };

const num = (v: number) => v.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
const color = (i: number) => `var(--series-${i + 1})`;
const SVG = "http://www.w3.org/2000/svg";
const svg = (tag: string, attrs: Record<string, string | number>, title?: string) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (title) { const t = document.createElementNS(SVG, "title"); t.textContent = title; e.append(t); }
  return e;
};

/** Horizontal bars: long labels stay readable in a narrow chat. */
function bars(c: ChartSpec) {
  const box = el("div", "bars");
  const all = c.series.flatMap((s) => s.data.map((v) => v ?? 0)), min = Math.min(0, ...all), span = Math.max(0, ...all) - min || 1;
  c.labels.forEach((label, i) => {
    const group = el("div", "bgroup"); group.append(el("div", "blabel", label));
    c.series.forEach((s, k) => {
      const v = s.data[i]; if (v === null || v === undefined) return;
      const row = el("div", "brow"), track = el("div", "btrack"), bar = el("div", "bar" + (v < 0 ? " neg" : ""));
      bar.style.cssText = `left:${((Math.min(v, 0) - min) / span) * 100}%;width:${(Math.abs(v) / span) * 100}%;background:${color(k)}`;
      row.title = `${label} · ${s.name}: ${num(v)} ${c.unit ?? ""}`.trim();
      track.append(bar); row.append(track, el("span", "bval", num(v))); group.append(row);
    });
    box.append(group);
  });
  return box;
}

function lineChart(c: ChartSpec) {
  const W = 440, H = 200, L = 46, R = 10, T = 8, B = 24;
  const all = c.series.flatMap((s) => s.data.filter((v): v is number => v !== null));
  let min = Math.min(...all), max = Math.max(...all); if (!all.length) { min = 0; max = 1; } if (min === max) { min -= 1; max += 1; }
  const x = (i: number) => L + (c.labels.length === 1 ? (W - L - R) / 2 : (i / (c.labels.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "lines" });
  for (const v of [min, (min + max) / 2, max]) {
    s.append(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" }));
    const t = svg("text", { x: L - 6, y: y(v) + 4, "text-anchor": "end" }); t.textContent = num(v); s.append(t);
  }
  const step = Math.ceil(c.labels.length / 6);
  c.labels.forEach((l, i) => { if (i % step) return; const t = svg("text", { x: x(i), y: H - 6, "text-anchor": i === 0 ? "start" : i === c.labels.length - 1 ? "end" : "middle" }); t.textContent = l.slice(0, 12); s.append(t); });
  c.series.forEach((series, k) => {
    let d = "", pen = false;
    series.data.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i)} ${y(v)}`; pen = true; });
    const path = svg("path", { d, fill: "none", "stroke-width": 2 }); path.style.stroke = color(k); s.append(path);
    series.data.forEach((v, i) => { if (v === null) return; const dot = svg("circle", { cx: x(i), cy: y(v), r: 4 }, `${c.labels[i]} · ${series.name}: ${num(v)} ${c.unit ?? ""}`.trim()); dot.style.fill = color(k); s.append(dot); });
  });
  return s;
}

/** A broken or half-written spec is shown as the text it is. */
export function chartDom(src: string): HTMLElement {
  let c: ChartSpec;
  try { c = ChartSpec.parse(JSON.parse(src.replace(/^```chart\s*|```\s*$/g, ""))); }
  catch { return el("pre", "chart-bad", src); }
  const box = el("div", "chart");
  if (c.title || c.unit) box.append(el("div", "ctitle", [c.title, c.unit].filter(Boolean).join(", ")));
  if (c.series.length > 1) {
    const legend = el("div", "legend");
    c.series.forEach((s, k) => { const item = el("span"), key = el("i"); key.style.background = color(k); item.append(key, s.name); legend.append(item); });
    box.append(legend);
  }
  box.append(c.type === "bar" ? bars(c) : (lineChart(c) as unknown as HTMLElement));
  const data = el("details", "cdata"); data.append(el("summary", "", "Данные"), table(["", ...c.series.map((s) => s.name)], c.labels.map((l, i) => [l, ...c.series.map((s) => (s.data[i] == null ? "—" : num(s.data[i]!)))])));
  box.append(data);
  return box;
}
