import { plainTitle, type Note, type Relation } from "@pos/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { MarkdownView } from "../components/MarkdownView";
import { api, refresh, useApi } from "../api";
import { resolveImageSrc } from "../lib/attachments";
import { useStore } from "../store";
import { BulkBar, Chip, Confirm, Modal, NOTE_KIND, Select, Tile, TileBoard, TileFoot, useSelection } from "../ui";
import { Archive, ArrowLeftRight, Check, Code, Eye, LayoutGrid, Lock, Pencil, Plus, X } from "lucide-react";

const IMAGE = /!\[[^\]]*\]\(([^)\s]+)[^)]*\)/;

/** Plain-text preview: keeps line breaks, drops the markdown syntax. */
function preview(n: Note): { title: string; text: string } {
  const text = n.body.replace(new RegExp(IMAGE, "g"), "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "").replace(/\*\*|__|<\/?u>/g, "").replace(/\n{3,}/g, "\n\n").trim();
  // Imported notes take their title from the first line, so showing both would repeat it.
  const repeats = plainTitle(n.body.split("\n")[0] ?? "").startsWith(n.title) || n.title === "Untitled";
  return { title: repeats ? "" : n.title, text: text.slice(0, 500) };
}

/** Rough height of a card in text lines, for the masonry layout. */
function weight(n: Note): number {
  const lines = preview(n).text.split("\n").reduce((t, l) => t + Math.max(1, Math.ceil(l.length / 30)), 0);
  return 3 + Math.min(lines, 12) + (IMAGE.test(n.body) ? 7 : 0);
}

function Thumb({ src }: { src: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { resolveImageSrc(src).then(setUrl).catch(() => setUrl(null)); }, [src]);
  // The box has a fixed height, so a late image does not move the list.
  return <div className="kthumb">{url && <img src={url} alt="" loading="lazy" />}</div>;
}

function Card({ n, onOpen, onTag, selected, selecting, onSelect }: { n: Note; onOpen: () => void; onTag: (t: string) => void; selected: boolean; selecting: boolean; onSelect: (range: boolean) => void }) {
  const p = preview(n);
  const image = n.body.match(IMAGE)?.[1];
  return (
    <Tile selected={selected} selecting={selecting} onOpen={onOpen} onSelect={onSelect}>
      {image && <Thumb src={image} />}
      {p.title && <b>{p.title}</b>}
      {p.text && <div className="ktext">{p.text}</div>}
      <TileFoot meta={<>{n.kind !== "note" ? n.kind + " · " : ""}{n.sensitive ? <Lock className="inl" /> : null}{new Date(n.createdAt).toLocaleDateString("ru-RU")}</>}>
        {n.tags.slice(0, 4).map((x) => <Chip key={x} selecting={selecting} onClick={() => onTag(x)}>#{x}</Chip>)}
        {n.tags.length > 4 && <Chip>+{n.tags.length - 4}</Chip>}
      </TileFoot>
    </Tile>
  );
}

const month = (ms: number) => new Date(ms).toLocaleDateString("ru-RU", { month: "long", year: "numeric" });

export function Notes() {
  const [kind, setKind] = useState<string>("");
  const [tag, setTag] = useState<string>("");
  const [q, setQ] = useState("");
  const archive = kind === "archived";
  const { data: notes = [] } = useApi<Note[]>(`/api/notes?${archive ? "status=archived&" : kind ? `kind=${kind}&` : ""}${tag ? `tag=${encodeURIComponent(tag)}` : ""}`);
  const { data: tags = [] } = useApi<{ tag: string; count: number }[]>("/api/tags?entityType=note");
  const [allTags, setAllTags] = useState(false);
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = notes.filter((n) => !needle || (n.title + "\n" + n.body + "\n" + n.tags.join(" ")).toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt); // `createdAt` is the original date for imported notes
    const out: { label: string; items: Note[] }[] = [];
    for (const n of list) {
      const label = month(n.createdAt);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(n); else out.push({ label, items: [n] });
    }
    return out;
  }, [notes, q]);
  const [undo, setUndo] = useState<string[]>([]);
  const [doomed, setDoomed] = useState<string[] | null>(null);
  const [newTag, setNewTag] = useState(""), [error, setError] = useState("");
  const order = groups.flatMap((g) => g.items);
  const sel_ = useSelection(order);
  const { picked, clear } = sel_;
  const run = async (items: Note[], one: (n: Note) => Promise<unknown>) => {
    let failed = 0, reason = "";
    for (const n of items) { try { await one(n); } catch (e) { failed++; reason = String((e as Error).message); } }
    setError(failed ? `Не получилось: ${failed}. ${reason}` : "");
    clear(); refresh();
  };
  const toArchive = async () => { const ids = picked.map((n) => n.id); await run(picked, (n) => api.del(`/api/notes/${n.id}`)); setUndo(ids); };
  const restore = (ids: string[]) => run(ids.map((id) => ({ id }) as Note), (n) => api.patch(`/api/notes/${n.id}`, { status: "active" }));
  const addTag = async () => {
    const t = newTag.trim().toLowerCase(); if (!t) return; setNewTag("");
    await run(picked, (n) => api.patch(`/api/notes/${n.id}`, { tags: [...new Set([...n.tags, t])] }));
  };
  const toContext = () => {
    const { contextRefs, toggleContext } = useStore.getState();
    for (const n of picked) if (!contextRefs.some((r) => r.type === "note" && r.id === n.id)) toggleContext({ type: "note", id: n.id });
    clear();
  };
  useEffect(() => { clear(); }, [kind, tag, q]);
  const open = useStore((s) => s.openNoteId);
  const [sel, setSel] = useState<string | null>(open);
  useEffect(() => { if (open) setSel(open); }, [open]);
  const close = () => { setSel(null); useStore.getState().set({ openNoteId: null }); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); clear(); setDoomed(null); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const create = async (k: "note" | "idea" | "reference") => { const n = await api.post<Note>("/api/notes", { kind: k, title: "Untitled" }); setSel(n.id); refresh(); };
  return (
    <div className="keep">
      <div className="khead">
        {picked.length > 0 ? (
          <BulkBar count={picked.length} total={order.length} onClear={clear} onAll={sel_.all}>
            {archive ? <>
              <button className="ghost" onClick={() => void restore(picked.map((n) => n.id))}>Вернуть из архива</button>
              <button className="ghost danger" onClick={() => setDoomed(picked.map((n) => n.id))}>Удалить</button>
            </> : <>
              <input value={newTag} placeholder="Добавить тег ↵" onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void addTag(); }} />
              <Select action value="" options={NOTE_KIND} placeholder="Сделать…" onChange={(k) => void run(picked, (n) => api.patch(`/api/notes/${n.id}`, { kind: k }))} />
              <button className="ghost" onClick={toContext}><Plus /> AI context</button>
              <button className="ghost" onClick={() => void toArchive()}>В архив</button>
              <button className="ghost danger" onClick={() => setDoomed(picked.map((n) => n.id))}>Удалить</button>
            </>}
          </BulkBar>
        ) : <div className="row wrap">
          <input className="grow" value={q} placeholder="Поиск по заметкам…" onChange={(e) => setQ(e.target.value)} />
          <Select value={kind} onChange={setKind} options={[{ value: "", label: "All", icon: <LayoutGrid /> }, ...NOTE_KIND.map((o) => ({ ...o, label: o.label + "s" })), { value: "archived", label: "Архив", icon: <Archive />, tone: "slate" as const }]} />
          <button onClick={() => create("note")}><Plus /> Note</button><button className="ghost" onClick={() => create("idea")}><Plus /> Idea</button>
        </div>}
        {error && <p className="error" onClick={() => setError("")}>{error}</p>}
        {undo.length > 0 && <div className="row muted">В архиве: {undo.length}. <button className="mini" onClick={() => { void restore(undo); setUndo([]); }}>Отменить</button><button className="mini" onClick={() => setUndo([])}><X /></button></div>}
        <div className="tags">
          {tags.slice(0, allTags ? undefined : 14).map((t) => <span key={t.tag} className={"tag click " + (tag === t.tag ? "on" : "")} onClick={() => setTag(tag === t.tag ? "" : t.tag)}>#{t.tag} {t.count}</span>)}
          {/* The selected tag stays visible (and removable) when the list is collapsed. */}
          {tag && !allTags && !tags.slice(0, 14).some((t) => t.tag === tag) && <span className="tag click on" onClick={() => setTag("")}>#{tag} <X className="inl" /></span>}
          {tags.length > 14 && <span className="tag click" onClick={() => setAllTags(!allTags)}>{allTags ? "свернуть" : `ещё ${tags.length - 14}…`}</span>}
        </div>
      </div>
      <TileBoard groups={groups} weight={weight} selecting={picked.length > 0} resetKey={kind + tag + q}
        render={(n) => <Card key={n.id} n={n} onOpen={() => setSel(n.id)} onTag={setTag} selected={sel_.has(n.id)} selecting={picked.length > 0} onSelect={(range) => sel_.select(n.id, range)} />} />
      {doomed && (
        <Confirm title={`Удалить навсегда: ${doomed.length}?`} text="Отменить будет нельзя. Вложения и исходные записи во вкладке Inbox → Processed останутся." danger="Удалить навсегда"
          onCancel={() => setDoomed(null)}
          onYes={() => { const ids = doomed; setDoomed(null); setUndo((u) => u.filter((id) => !ids.includes(id))); void run(ids.map((id) => ({ id }) as Note), async (n) => {
            // The server only deletes archived notes for good, so archive first.
            if (!archive) await api.del(`/api/notes/${n.id}`);
            await api.del(`/api/notes/${n.id}?permanent=1`);
          }); }}
          extra={!archive && <button className="ghost" onClick={() => { setDoomed(null); void toArchive(); }}>Лучше в архив</button>} />
      )}
      {sel && <Modal className="knote" onClose={close}><NoteEditor id={sel} key={sel} onClose={close} /></Modal>}
    </div>
  );
}

function NoteEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: note } = useApi<Note>(`/api/notes/${id}`);
  const { data: rels = [] } = useApi<Relation[]>(`/api/relations?type=note&id=${id}`);
  const { data: revs = [] } = useApi<{ id: string; body: string; createdAt: number }[]>(`/api/notes/${id}/revisions`);
  const loadedOnce = useRef(false);
  const [title, setTitle] = useState(""), [body, setBody] = useState(""), [tags, setTags] = useState(""), [mode, setMode] = useState<"live" | "raw" | "read">("live"); const [ask, setAsk] = useState(false);
  const ctx = useStore((s) => s.contextRefs); const toggle = useStore((s) => s.toggleContext);
  useEffect(() => { if (note) { setTitle(note.title); setBody(note.body); setTags(note.tags.join(", ")); loadedOnce.current = true; } }, [note?.id, note?.updatedAt]);
  useEffect(() => { // autosave
    if (!note || (title === note.title && body.replace(/\r\n?/g, "\n") === note.body.replace(/\r\n?/g, "\n"))) return;
    const t = setTimeout(() => api.patch(`/api/notes/${id}`, { title, body }).then(refresh), 700);
    return () => clearTimeout(t);
  }, [title, body]);
  // Closing the window must not drop what was typed within the autosave delay.
  const pending = useRef<{ title: string; body: string } | null>(null);
  pending.current = note && loadedOnce.current && (title || body) && (title !== note.title || body.replace(/\r\n?/g, "\n") !== note.body.replace(/\r\n?/g, "\n")) && title ? { title, body } : null;
  useEffect(() => () => { if (pending.current) void api.patch(`/api/notes/${id}`, pending.current).then(refresh); }, [id]);
  if (!note) return null;
  const inCtx = ctx.some((r) => r.type === "note" && r.id === id);
  return (
    <div className="editor">
      <div className="ehead">
        <input className="title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="ghost" title="Закрыть (Esc)" onClick={onClose}><X /></button>
      </div>
      <div className="row">
        <input className="grow" value={tags} placeholder="tags, comma separated" onChange={(e) => setTags(e.target.value)} onBlur={() => api.patch(`/api/notes/${id}`, { tags: tags.split(",").map((s) => s.trim()).filter(Boolean) }).then(refresh)} />
        <label className="chk"><input type="checkbox" checked={!!note.sensitive} onChange={(e) => api.patch(`/api/notes/${id}`, { sensitive: e.target.checked }).then(refresh)} /> sensitive (never sent to AI)</label>
        <button className={inCtx ? "" : "ghost"} onClick={() => toggle({ type: "note", id })}>{inCtx ? <><Check /> in AI context</> : <><Plus /> AI context</>}</button>
        <Select value={mode} onChange={setMode} options={[{ value: "live" as const, label: "Live", icon: <Pencil /> }, { value: "raw" as const, label: "Markdown", icon: <Code /> }, { value: "read" as const, label: "Read", icon: <Eye /> }]} />
        <button className="ghost" onClick={() => setAsk(true)}><Archive /> В архив</button>
      </div>
      {mode === "read" ? <div className="md"><MarkdownView>{body}</MarkdownView></div> : mode === "raw" ? <textarea className="body" value={body} onChange={(e) => setBody(e.target.value)} /> : <MarkdownEditor value={body} onChange={setBody} />}
      {ask && <Confirm title="Отправить заметку в архив?" text="Её можно вернуть из раздела «Архив» в Knowledge." danger="В архив" onCancel={() => setAsk(false)} onYes={async () => { setAsk(false); await api.del(`/api/notes/${id}`); refresh(); onClose(); }} />}
      <div className="meta">{rels.length} relations · {revs.length} revisions · {note.source}</div>
      {rels.map((r) => <div key={r.id} className="meta"><ArrowLeftRight className="inl" /> {r.kind}: {r.fromType === "note" && r.fromId === id ? `${r.toType} ${r.toId.slice(0, 8)}` : `${r.fromType} ${r.fromId.slice(0, 8)}`}</div>)}
    </div>
  );
}
