import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType, keymap, placeholder } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { openLink, resolveImageSrc, uploadImages } from "../lib/attachments";
import { Image as ImageIcon, SquareCheck } from "lucide-react";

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

export function MarkdownEditor({ value, onChange, placeholder: ph }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const host = useRef<HTMLDivElement>(null); const view = useRef<EditorView | null>(null); const cb = useRef(onChange); cb.current = onChange;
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
          history(), keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab,
            { key: "Mod-b", run: (x) => wrap(x, "**") }, { key: "Mod-i", run: (x) => wrap(x, "_") }]),
          markdown({ base: markdownLanguage }), livePreview, EditorView.lineWrapping, placeholder(ph ?? "Write…"),
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current(u.state.doc.toString()); }),
          EditorView.domEventHandlers({
            paste(e, view) { const f = imgs(e.clipboardData?.files); if (!f.length) return false; e.preventDefault(); void insertImages(view, f, view.state.selection.main.head); return true; },
            drop(e, view) { const f = imgs(e.dataTransfer?.files); if (!f.length) return false; e.preventDefault(); void insertImages(view, f, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length); return true; },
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
  return (
    <div className="mdeditor">
      <div className="mdtools">
        <button className="mini" title="Bold ⌘B" onClick={() => wrap(view.current!, "**")}>B</button>
        <button className="mini" title="Italic ⌘I" onClick={() => wrap(view.current!, "_")}>I</button>
        <button className="mini" title="Heading" onClick={() => linePrefix(view.current!, "## ")}>H</button>
        <button className="mini" title="List" onClick={() => linePrefix(view.current!, "- ")}>•</button>
        <button className="mini" title="Checklist" onClick={() => linePrefix(view.current!, "- [ ] ")}><SquareCheck /></button>
        <label className="mini" title="Insert image (or paste / drop one)"><ImageIcon /><input type="file" accept="image/*" multiple hidden onChange={async (e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) try { insertAtCursor((await uploadImages(f)) + "\n"); } catch (er) { alert((er as Error).message); } }} /></label>
      </div>
      <div ref={host} className="mdhost" />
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
