import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { EditorState, Prec, type Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType, keymap, placeholder } from "@codemirror/view";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { QUOTE_TYPE } from "../store";
import { chartDom, splitBlocks, tableDom } from "./blocks";
import { openLink, resolveImageSrc, uploadImages } from "../lib/attachments";
import { Bold, Code, Heading1, Heading2, Heading3, Image as ImageIcon, Italic, List, ListOrdered, Minus, Quote, SquareCheck, Table } from "lucide-react";

/**
 * Markdown stays the single source of truth (no lossy WYSIWYG round trip). The editor renders a "live preview":
 * on lines without the cursor, markup is hidden and images/checkboxes are drawn; the cursor line shows raw markdown.
 */
class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string) { super(); }
  eq(o: ImageWidget) { return o.src === this.src && o.alt === this.alt; }
  toDOM() {
    const wrap = document.createElement("span"); wrap.className = "cm-imgwrap";
    const img = document.createElement("img"); img.className = "cm-img"; img.alt = this.alt; img.loading = "lazy";
    resolveImageSrc(this.src).then((u) => { img.src = u; }).catch(() => { wrap.textContent = `⚠ image unavailable${this.alt ? `: ${this.alt}` : ""}`; wrap.className = "cm-imgerr"; });
    wrap.append(img); return wrap;
  }
  ignoreEvent() { return false; }
}
class CheckWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number) { super(); }
  eq(o: CheckWidget) { return o.checked === this.checked && o.pos === this.pos; }
  toDOM(view: EditorView) {
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = this.checked; cb.className = "cm-check";
    cb.addEventListener("mousedown", (e) => { e.preventDefault(); view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.checked ? " " : "x" } }); });
    return cb;
  }
  ignoreEvent() { return true; }
}
const hide = Decoration.replace({});

class BulletWidget extends WidgetType {
  toDOM() { const b = document.createElement("span"); b.className = "cm-bullet"; b.textContent = "•"; return b; }
}

class BlockWidget extends WidgetType {
  constructor(readonly type: "table" | "chart", readonly src: string) { super(); }
  eq(o: BlockWidget) { return o.type === this.type && o.src === this.src; }
  toDOM() { const box = document.createElement("div"); box.className = "cm-block"; box.append(this.type === "table" ? tableDom(this.src) : chartDom(this.src)); return box; }
  ignoreEvent(e: Event) { return !!(e.target as HTMLElement).closest("summary, a"); } // a click elsewhere opens the source
}

/** Tables and charts are drawn in place of their source until the cursor goes into them. */
const setFocus = StateEffect.define<boolean>();
function drawBlocks(state: EditorState, focused: boolean): DecorationSet {
  const sel = state.selection.main;
  return Decoration.set(splitBlocks(state.doc.toString()).filter((b) => b.type !== "md" && !(focused && sel.from <= b.to && sel.to >= b.from))
    .map((b) => Decoration.replace({ widget: new BlockWidget(b.type as "table" | "chart", b.src), block: true }).range(b.from, b.to)));
}
const blocks = StateField.define<{ focused: boolean; deco: DecorationSet }>({
  create: (state) => ({ focused: false, deco: drawBlocks(state, false) }),
  update(v, tr) {
    let focused = v.focused;
    for (const e of tr.effects) if (e.is(setFocus)) focused = e.value;
    return focused === v.focused && !tr.docChanged && !tr.selection ? v : { focused, deco: drawBlocks(tr.state, focused) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

interface Command { id: string; label: string; icon: ReactNode; run: (v: EditorView) => void }
const COMMANDS: Command[] = [
  { id: "h1", label: "Заголовок 1", icon: <Heading1 />, run: (v) => linePrefix(v, "# ") },
  { id: "h2", label: "Заголовок 2", icon: <Heading2 />, run: (v) => linePrefix(v, "## ") },
  { id: "h3", label: "Заголовок 3", icon: <Heading3 />, run: (v) => linePrefix(v, "### ") },
  { id: "list", label: "Список", icon: <List />, run: (v) => linePrefix(v, "- ") },
  { id: "num", label: "Нумерованный список", icon: <ListOrdered />, run: (v) => linePrefix(v, "1. ") },
  { id: "todo", label: "Чек-лист", icon: <SquareCheck />, run: (v) => linePrefix(v, "- [ ] ") },
  { id: "quote", label: "Цитата", icon: <Quote />, run: (v) => linePrefix(v, "> ") },
  { id: "code", label: "Код", icon: <Code />, run: (v) => put(v, "```\n\n```", 4) },
  { id: "table", label: "Таблица", icon: <Table />, run: (v) => put(v, "| Колонка | Колонка |\n| --- | --- |\n|  |  |\n", 2) },
  { id: "line", label: "Разделитель", icon: <Minus />, run: (v) => put(v, "---\n", 4) },
  { id: "image", label: "Картинка", icon: <ImageIcon />, run: () => {} },
];
function put(v: EditorView, text: string, caret: number) {
  const at = v.state.selection.main.head;
  v.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + caret } });
}
type Menu = { left: number; top: number } & ({ kind: "slash"; query: string; from: number } | { kind: "format" });

function build(view: EditorView): DecorationSet {
  const { state } = view; const out: Range<Decoration>[] = [];
  const active = new Set<number>();
  if (view.hasFocus) for (const r of state.selection.ranges) { for (let l = state.doc.lineAt(r.from).number; l <= state.doc.lineAt(r.to).number; l++) active.add(l); }
  const on = (from: number) => active.has(state.doc.lineAt(from).number);
  syntaxTree(state).iterate({
    enter: (n) => {
      const name = n.name;
      const h = /^ATXHeading([1-6])$/.exec(name);
      if (h) out.push(Decoration.line({ class: `cm-h cm-h${h[1]}` }).range(state.doc.lineAt(n.from).from));
      else if (name === "Blockquote") { for (let p = n.from; p <= n.to;) { const ln = state.doc.lineAt(p); out.push(Decoration.line({ class: "cm-quote" }).range(ln.from)); p = ln.to + 1; } }
      else if (name === "StrongEmphasis") out.push(Decoration.mark({ class: "cm-strong" }).range(n.from, n.to));
      else if (name === "Emphasis") out.push(Decoration.mark({ class: "cm-em" }).range(n.from, n.to));
      else if (name === "Strikethrough") out.push(Decoration.mark({ class: "cm-strike" }).range(n.from, n.to));
      else if (name === "InlineCode") out.push(Decoration.mark({ class: "cm-icode" }).range(n.from, n.to));
      else if (name === "FencedCode" || name === "CodeBlock") { for (let p = n.from; p <= n.to;) { const ln = state.doc.lineAt(p); out.push(Decoration.line({ class: "cm-codeblock" }).range(ln.from)); p = ln.to + 1; } }
      else if (name === "Image") {
        const m = /^!\[([^\]]*)\]\(\s*<?([^)\s>]+)/.exec(state.sliceDoc(n.from, n.to));
        if (m) {
          const w = Decoration.widget({ widget: new ImageWidget(m[2]!, m[1]!), side: 1 });
          if (on(n.from)) out.push(w.range(n.to)); else out.push(Decoration.replace({ widget: new ImageWidget(m[2]!, m[1]!) }).range(n.from, n.to));
        }
        return false;
      } else if (name === "Link") {
        const raw = state.sliceDoc(n.from, n.to), m = /^\[([^\]]*)\]\(\s*<?([^)\s>]+)/.exec(raw);
        if (m) {
          const href = m[2]!;
          out.push(Decoration.mark({ class: "cm-link", attributes: { "data-href": href, title: href } }).range(n.from + 1, n.from + 1 + m[1]!.length));
          if (!on(n.from)) { out.push(hide.range(n.from, n.from + 1)); out.push(hide.range(n.from + 1 + m[1]!.length, n.to)); }
        }
        return false;
      } else if (name === "ListMark" && !on(n.from) && /^[-*+]$/.test(state.sliceDoc(n.from, n.to))) {
        // a task line shows only its checkbox
        if (/^ \[[ xX]\]/.test(state.sliceDoc(n.to, n.to + 4))) out.push(hide.range(n.from, n.to + 1));
        else out.push(Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
      } else if (name === "TaskMarker") {
        const checked = /\[[xX]\]/.test(state.sliceDoc(n.from, n.to));
        out.push(Decoration.replace({ widget: new CheckWidget(checked, n.from) }).range(n.from, n.to));
        if (checked) { const ln = state.doc.lineAt(n.from); out.push(Decoration.mark({ class: "cm-done" }).range(Math.min(n.to + 1, ln.to), ln.to)); }
      } else if (!on(n.from) && (name === "HeaderMark" || name === "EmphasisMark" || name === "CodeMark" && n.node.parent?.name === "InlineCode" || name === "StrikethroughMark")) {
        out.push(hide.range(n.from, name === "HeaderMark" ? Math.min(n.to + 1, state.doc.lineAt(n.from).to) : n.to));
      }
    },
  });
  return Decoration.set(out, true);
}

const livePreview = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(v: EditorView) { this.decorations = build(v); }
  update(u: ViewUpdate) { if (u.docChanged || u.selectionSet || u.focusChanged || u.viewportChanged) this.decorations = build(u.view); }
}, { decorations: (v) => v.decorations });

const norm = (s: string) => s.replace(/\r\n?/g, "\n"); // Notion exports use CRLF; CodeMirror normalizes to LF

/** A click on the empty page under the text puts the cursor at the end of it. */
export function focusEnd(page: HTMLElement, y: number): boolean {
  const content = page.querySelector<HTMLElement>(".cm-content"), view = content && EditorView.findFromDOM(content);
  if (!content || !view || y <= content.getBoundingClientRect().bottom - 4) return false;
  let end = view.state.doc.length;
  // after a table or chart, start a new line instead of opening the block's source
  if (splitBlocks(view.state.doc.toString()).some((b) => b.type !== "md" && b.to === end)) view.dispatch({ changes: { from: end, insert: "\n" } }), end++;
  view.dispatch({ selection: { anchor: end } }); view.focus();
  return true;
}

export function MarkdownEditor({ value, onChange, placeholder: ph }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const host = useRef<HTMLDivElement>(null); const view = useRef<EditorView | null>(null); const cb = useRef(onChange); cb.current = onChange;
  const [menu, setMenu] = useState<Menu | null>(null), [cursor, setCursor] = useState(0);
  const live = useRef<{ menu: Menu | null; cursor: number }>({ menu: null, cursor: 0 }); live.current = { menu, cursor };
  const picker = useRef<HTMLInputElement>(null);
  const items = (q: string) => COMMANDS.filter((c) => (c.label + " " + c.id).toLowerCase().includes(q.toLowerCase()));
  const choose = (c: Command) => {
    const v = view.current!, m = live.current.menu;
    if (m?.kind === "slash") v.dispatch({ changes: { from: m.from, to: v.state.selection.main.head, insert: "" } });
    setMenu(null);
    if (c.id === "image") picker.current?.click(); else c.run(v);
    v.focus();
  };
  /** "/" at the start of a line opens the block menu, a selection opens the formatting bubble. */
  const track = (v: EditorView) => v.requestMeasure({
    read: () => {
      const sel = v.state.selection.main, line = v.state.doc.lineAt(sel.head), slash = /^\/([\p{L}\d ]{0,20})$/u.exec(line.text.slice(0, sel.head - line.from));
      const at = v.coordsAtPos(sel.from); // viewport coordinates: the menus are fixed, so no scroll box clips them
      if (!at || !v.hasFocus) return null;
      if (!sel.empty) return { kind: "format" as const, left: at.left, top: at.top - 40 };
      return slash ? { kind: "slash" as const, query: slash[1]!, from: line.from, left: at.left, top: at.bottom + 306 > window.innerHeight ? at.top - 306 : at.bottom + 4 } : null;
    },
    write: (m) => setTimeout(() => { setMenu(m); setCursor(0); }), // not inside CodeMirror's measure cycle
  });
  const menuKey = (key: "up" | "down" | "enter" | "escape") => {
    const { menu: m, cursor: c } = live.current;
    if (m?.kind !== "slash") return false;
    const list = items(m.query);
    if (key === "escape") setMenu(null);
    else if (!list.length) return false;
    else if (key === "enter") choose(list[Math.min(c, list.length - 1)]!);
    else setCursor((c + (key === "down" ? 1 : list.length - 1)) % list.length);
    return true;
  };
  useEffect(() => {
    const insertImages = async (v: EditorView, files: File[], at: number) => {
      try { const md = await uploadImages(files); v.dispatch({ changes: { from: at, insert: md + "\n" }, selection: { anchor: at + md.length + 1 } }); } catch (e) { alert(`Upload failed: ${(e as Error).message}`); }
    };
    const imgs = (list: FileList | null | undefined) => Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: norm(value),
        extensions: [
          Prec.highest(keymap.of([{ key: "ArrowUp", run: () => menuKey("up") }, { key: "ArrowDown", run: () => menuKey("down") }, { key: "Enter", run: () => menuKey("enter") }, { key: "Escape", run: () => menuKey("escape"), stopPropagation: true }])),
          blocks, EditorView.focusChangeEffect.of((_, focusing) => setFocus.of(focusing)),
          history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab,
            { key: "Mod-b", run: (x) => wrap(x, "**") }, { key: "Mod-i", run: (x) => wrap(x, "_") }]),
          markdown({ base: markdownLanguage }), livePreview, EditorView.lineWrapping, placeholder(ph ?? "Пиши здесь или набери «/»…"),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) cb.current(u.state.doc.toString());
            if (u.docChanged || u.selectionSet || u.focusChanged) track(u.view);
          }),
          EditorView.domEventHandlers({
            paste(e, view) { const f = imgs(e.clipboardData?.files); if (!f.length) return false; e.preventDefault(); void insertImages(view, f, view.state.selection.main.head); return true; },
            drop(e, view) {
              const quote = e.dataTransfer?.types.includes(QUOTE_TYPE), text = e.dataTransfer?.getData("text/plain");
              if (quote && text) { // a passage from a chat becomes its own paragraph
                e.preventDefault();
                const at = view.state.doc.lineAt(view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length).to;
                const insert = (at ? "\n\n" : "") + text.trim() + "\n";
                view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } });
                return true;
              }
              const f = imgs(e.dataTransfer?.files); if (!f.length) return false; e.preventDefault(); void insertImages(view, f, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length); return true; },
            click(e) { const a = (e.target as HTMLElement).closest<HTMLElement>(".cm-link"); if (a && (e.metaKey || e.ctrlKey) && a.dataset.href) { e.preventDefault(); void openLink(a.dataset.href); return true; } return false; },
          }),
        ],
      }),
    });
    view.current = v; return () => v.destroy();
  }, []);
  useEffect(() => { // external change (another device / server update) without clobbering local typing
    const v = view.current; if (v && v.state.doc.toString() !== norm(value) && !v.hasFocus) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: norm(value) } });
  }, [value]);
  const insertAtCursor = (text: string) => { const v = view.current!; const r = v.state.selection.main; v.dispatch({ changes: { from: r.from, to: r.to, insert: text }, selection: { anchor: r.from + text.length } }); v.focus(); };
  const bubble = (title: string, icon: ReactNode, run: (v: EditorView) => void) => <button title={title} onMouseDown={(e) => { e.preventDefault(); run(view.current!); }}>{icon}</button>;
  return (
    <div className="mdeditor">
      <div ref={host} className="mdhost" />
      {menu?.kind === "format" && <div className="bubble" style={{ left: menu.left, top: menu.top }}>
        {bubble("Жирный ⌘B", <Bold />, (v) => wrap(v, "**"))}{bubble("Курсив ⌘I", <Italic />, (v) => wrap(v, "_"))}{bubble("Код", <Code />, (v) => wrap(v, "`"))}
        {bubble("Заголовок", <Heading2 />, (v) => linePrefix(v, "## "))}{bubble("Список", <List />, (v) => linePrefix(v, "- "))}{bubble("Чек-лист", <SquareCheck />, (v) => linePrefix(v, "- [ ] "))}
      </div>}
      {menu?.kind === "slash" && items(menu.query).length > 0 && <div className="slash" style={{ left: menu.left, ...(menu.top < (view.current?.coordsAtPos(menu.from)?.top ?? 0) ? { bottom: window.innerHeight - (view.current!.coordsAtPos(menu.from)!.top - 4) } : { top: menu.top }) }}>
        {items(menu.query).map((c, i) => <button key={c.id} className={i === cursor ? "at" : ""} onMouseEnter={() => setCursor(i)} onMouseDown={(e) => { e.preventDefault(); choose(c); }}>{c.icon}{c.label}</button>)}
      </div>}
      <input ref={picker} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={async (e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) try { insertAtCursor((await uploadImages(f)) + "\n"); } catch (er) { alert((er as Error).message); } }} />
    </div>
  );
}

function wrap(v: EditorView, mark: string) {
  const r = v.state.selection.main, sel = v.state.sliceDoc(r.from, r.to);
  v.dispatch({ changes: { from: r.from, to: r.to, insert: mark + sel + mark }, selection: { anchor: r.from + mark.length, head: r.from + mark.length + sel.length } }); v.focus(); return true;
}
function linePrefix(v: EditorView, prefix: string) {
  const ln = v.state.doc.lineAt(v.state.selection.main.from);
  v.dispatch({ changes: { from: ln.from, insert: prefix } }); v.focus();
}
