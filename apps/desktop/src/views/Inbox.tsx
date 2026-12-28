import { WorkspacePicker } from "../ui";
import { plainTitle, type InboxItem, type Workspace } from "@pos/contracts";
import { useMemo, useRef, useState } from "react";
import { api, client, refresh, useApi } from "../api";
import { useStore } from "../store";
import { ArrowRight, Check, Download, Paperclip, X } from "lucide-react";
import { inTauri, video } from "../lib/native";
import { useLocalJobs } from "../lib/activity";

type Item = InboxItem & { tags: string[] };
const tagOf = (i: Item, p: string) => i.tags.find((t) => t.startsWith(p))?.slice(p.length);
const isSecret = (i: Item) => i.tags.includes("sensitive");
const PAGE = 150;
/** Links to short videos that yt-dlp handles well (the button only shows for these, inside the desktop app). */
const VIDEO_LINK = /^https?:\/\/(?:[\w-]+\.)?(?:instagram\.com\/(?:reels?|p|tv)\/|tiktok\.com\/|youtube\.com\/shorts\/|youtu\.be\/|facebook\.com\/(?:reel|share\/[rv])|x\.com\/\w+\/status\/|twitter\.com\/\w+\/status\/)\S*$/i;
const videoUrl = (i: { kind: string; content: string }) => (i.kind === "url" && VIDEO_LINK.test(i.content.trim()) ? i.content.trim() : null);
type Target = { kind: "task" } | { kind: "knowledge" } | { kind: "workspace"; id: string; title: string };
type Moved = { inboxId: string; type: string; id: string };

export function Inbox() {
  const [status, setStatus] = useState<"new" | "processed" | "archived">("new");
  const { data: items = [] } = useApi<Item[]>(`/api/inbox?status=${status}`);
  const [text, setText] = useState("");
  const [cat, setCat] = useState(""); const [typ, setTyp] = useState(""); const [q, setQ] = useState("");
  const [hideJunk, setHideJunk] = useState(true);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [msg, setMsg] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const add = async () => { const t = text.trim(); if (!t) return; setText(""); await api.post("/api/inbox", { text: t }); refresh(); };
  const [grabbing, setGrabbing] = useState<Set<string>>(new Set());
  /** Downloads each link's video on this computer, files it into the Inbox as a file (so the transcription job picks it up) and marks the link processed. */
  const grab = async (list: Item[]) => {
    let ok = 0; const errs: string[] = [];
    for (const i of list) {
      const url = videoUrl(i); if (!url) continue;
      setGrabbing((s) => new Set(s).add(i.id));
      const done = useLocalJobs.getState().start("video", `Видео · ${url.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)}`);
      try {
        const dl = await video.download(url);
        const bytes = await video.take(dl.name);
        const r = await client.importItem({ text: `${dl.title}\n${url}`, source: "video-download", externalId: "video:" + url, tags: JSON.stringify(["видео"]) }, new Blob([bytes], { type: "video/mp4" }), dl.name);
        await api.patch(`/api/inbox/${i.id}`, { status: "processed" });
        if (r.status === "created") ok++; else errs.push("уже скачано раньше");
      } catch (e) { errs.push(typeof e === "string" ? e : (e as Error).message); }
      finally { done(); setGrabbing((s) => { const n = new Set(s); n.delete(i.id); return n; }); }
    }
    setMsg(`Видео скачано: ${ok}${errs.length ? `. Не вышло: ${errs.length} — ${errs[0]}` : ""}`); refresh();
  };
  const upload = async (f: File) => { await client.uploadToInbox(f, f.name); refresh(); };
  const { data: workspaces = [] } = useApi<Workspace[]>("/api/workspaces");
  // In-app confirmation: the desktop webview has no dependable window.confirm.
  const [ask, setAsk] = useState<{ text: string; go: () => void } | null>(null);
  const [undo, setUndo] = useState<Moved[]>([]);
  const cats = useMemo(() => count(items, "кат: "), [items]);
  const types = useMemo(() => count(items, "тип: "), [items]);
  const shown = useMemo(() => items.filter((i) => {
    const c = tagOf(i, "кат: "), t = tagOf(i, "тип: ");
    if (hideJunk && !cat && !typ && (t === "мусор" || c === "обрывки")) return false;
    return (!cat || c === cat) && (!typ || t === typ) && (!q || i.content.toLowerCase().includes(q.toLowerCase()) || i.tags.some((x) => x.includes(q.toLowerCase())));
  }), [items, cat, typ, q, hideJunk]);
  /** Secrets stay sensitive in Knowledge; tasks have no such flag, so they cannot go there. */
  const allowed = (list: Item[], to: Target) => (to.kind === "task" ? list.filter((i) => !isSecret(i)) : list);
  const convertOne = async (i: Item, to: Target): Promise<Moved> => {
    const as = to.kind === "task" ? "task" : i.kind === "url" ? "reference" : "note";
    const made = await api.post<{ type: string; id: string }>(`/api/inbox/${i.id}/convert`, { to: as, ...(i.originalDate ? { createdAt: i.originalDate } : {}) });
    if (to.kind === "workspace") await api.post("/api/relations", { fromType: "note", fromId: made.id, toType: "workspace", toId: to.id, kind: "part_of" });
    return { inboxId: i.id, type: made.type, id: made.id };
  };
  const move = async (list: Item[], to: Target) => {
    const moved: Moved[] = [];
    for (const i of list) { try { moved.push(await convertOne(i, to)); } catch { /* keep going */ } }
    setUndo(moved); setSel(new Set());
    const where = to.kind === "task" ? "Tasks" : to.kind === "knowledge" ? "Knowledge" : `Workspaces → ${to.title}`;
    setMsg(`Перенесено в ${where}: ${moved.length}${moved.length < list.length ? ` из ${list.length}` : ""}.`); refresh();
  };
  /** Removes what the move created and puts the originals back. */
  const undoMove = async () => {
    const list = undo; setUndo([]);
    let n = 0;
    for (const m of list) {
      try {
        if (m.type === "task") await api.del(`/api/tasks/${m.id}`);
        else { await api.del(`/api/notes/${m.id}`); await api.del(`/api/notes/${m.id}?permanent=1`); }
        await api.patch(`/api/inbox/${m.inboxId}`, { status: "new" }); n++;
      } catch { /* keep going */ }
    }
    setMsg(`Возвращено в Inbox: ${n}.`); refresh();
  };
  const toWorkspace = (list: Item[]) => (w: Workspace) => move(list, { kind: "workspace", id: w.id, title: w.title });
  /** Name for "create" with an empty field: the first line of the first item. */
  const nameFor = (list: Item[]) => () => plainTitle(list[0]!.content.split("\n")[0] ?? "");
  const bulkArchive = async () => {
    let n = 0; for (const i of picked) { try { await api.patch(`/api/inbox/${i.id}`, { status: "archived" }); n++; } catch { /* keep going */ } }
    setSel(new Set()); setUndo([]); setMsg(`В архиве: ${n}.`); refresh();
  };
  const remove = (list: Item[]) => setAsk({
    text: `Удалить навсегда: ${list.length}? Это нельзя отменить (вложения и созданное из этих записей останутся).`,
    go: async () => {
      let n = 0; for (const i of list) { try { await api.del(`/api/inbox/${i.id}`); n++; } catch { /* keep going */ } }
      setSel(new Set()); setMsg(`Удалено ${n} из ${list.length}.`); refresh();
    },
  });
  const picker = (list: Item[]) => <WorkspacePicker onPick={toWorkspace(list)} suggest={nameFor(list)} />;
  const picked = shown.filter((i) => sel.has(i.id)); // nothing selected means nothing happens
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <div className="page inbox"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); Array.from(e.dataTransfer.files).forEach(upload); }}>
      <h2>Inbox <small>{shown.length}/{items.length}</small></h2>
      <div className="row">
        <textarea value={text} placeholder="Capture anything — text, link, thought. Drop files here." onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add(); }} />
        <div className="col">
          <button onClick={add}>Save ⌘↵</button>
          <button className="ghost" onClick={() => file.current?.click()}>Attach…</button>
          <input ref={file} type="file" hidden multiple onChange={(e) => Array.from(e.target.files ?? []).forEach(upload)} />
        </div>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {(["new", "processed", "archived"] as const).map((s) => <button key={s} className={status === s ? "" : "ghost"} onClick={() => { setStatus(s); setSel(new Set()); setLimit(PAGE); }}>{s === "new" ? "New" : s === "processed" ? "Processed" : "Archived"}</button>)}
        <input placeholder="Поиск…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} style={{ maxWidth: 200 }} />
        <label className="muted"><input type="checkbox" checked={hideJunk} onChange={(e) => setHideJunk(e.target.checked)} /> скрыть мусор</label>
      </div>
      <Chips label="Категория" opts={cats} value={cat} onChange={(v) => { setCat(v); setLimit(PAGE); }} />
      <Chips label="Тип" opts={types} value={typ} onChange={(v) => { setTyp(v); setLimit(PAGE); }} />
      {status === "new" && shown.length > 0 && (
        <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          <button className="ghost" onClick={() => setSel(new Set(shown.map((i) => i.id)))}>Выбрать все ({shown.length})</button>
          {picked.length > 0 && <>
            <b>Выбрано {picked.length}:</b>
            <button className="ghost" onClick={() => void move(allowed(picked, { kind: "task" }), { kind: "task" })}><ArrowRight /> Tasks</button>
            <button className="ghost" onClick={() => void move(picked, { kind: "knowledge" })}><ArrowRight /> Knowledge</button>
            {inTauri() && picked.some(videoUrl) && <button className="ghost" onClick={() => void grab(picked)}><Download /> Скачать видео ({picked.filter(videoUrl).length})</button>}
            {picker(picked)}
            <button className="ghost" onClick={() => void bulkArchive()}>В архив</button>
            <button className="ghost danger" onClick={() => remove(picked)}>Удалить</button>
            <button className="ghost" onClick={() => setSel(new Set())}>Сбросить</button>
          </>}
        </div>
      )}
      {msg && <p className="muted"><Check className="inl" /> {msg} {undo.length > 0 && <button className="mini" onClick={() => void undoMove()}>Отменить</button>}<button className="mini" onClick={() => { setMsg(""); setUndo([]); }}><X /></button></p>}
      {shown.length === 0 && <p className="muted">{items.length ? "Ничего не подходит под фильтры." : "Inbox zero."}</p>}
      {shown.slice(0, limit).map((i) => (
        <div key={i.id} className="card-row">
          {status === "new" && <input type="checkbox" checked={sel.has(i.id)} onChange={() => toggle(i.id)} />}
          <div className="grow">
            <div className="meta">{i.kind} · {i.source} · {new Date(i.originalDate ?? i.createdAt).toLocaleString()}</div>
            <div className="tags">{i.tags.map((t) => <span key={t} className={"tag" + (t.startsWith("кат: ") ? " cat" : t.startsWith("тип: ") ? " typ" : "")} onClick={() => t.startsWith("кат: ") ? setCat(t.slice(5)) : t.startsWith("тип: ") ? setTyp(t.slice(5)) : setQ(t)}>{t.startsWith("кат: ") || t.startsWith("тип: ") ? t.slice(5) : "#" + t}</span>)}</div>
            <div className="pre">{i.kind === "file" && i.attachmentId ? <a href={client.attachmentUrl(i.attachmentId) + "?"} onClick={(e) => { e.preventDefault(); void openAttachment(i.attachmentId!); }}><Paperclip className="inl" /> {i.content.split("\n")[0]}</a> : null}{i.kind === "file" ? "\n" + i.content.split("\n").slice(1).join("\n") : i.content}</div>
          </div>
          <div className="actions">
            {status === "new" && <>
              {inTauri() && videoUrl(i) && <button className="ghost" disabled={grabbing.has(i.id)} title="Скачать видео на этот компьютер (нужен yt-dlp: Настройки → Компоненты)" onClick={() => void grab([i])}><Download /> {grabbing.has(i.id) ? "Качаю…" : "Скачать видео"}</button>}
              {!isSecret(i) && <button className="ghost" onClick={() => void move([i], { kind: "task" })}><ArrowRight /> Tasks</button>}
              <button className="ghost" onClick={() => void move([i], { kind: "knowledge" })}><ArrowRight /> Knowledge</button>
              {picker([i])}
              <button className="ghost" onClick={async () => { await api.patch(`/api/inbox/${i.id}`, { status: "archived" }); refresh(); }}>В архив</button>
            </>}
            <button className="ghost danger" onClick={() => remove([i])}>Удалить</button>
          </div>
        </div>
      ))}
      {shown.length > limit && <button className="ghost" onClick={() => setLimit(limit + PAGE)}>Показать ещё ({shown.length - limit})</button>}
      {ask && (
        <div className="modal" onMouseDown={() => setAsk(null)}>
          <div className="modalbox" onMouseDown={(e) => e.stopPropagation()}>
            <p>{ask.text}</p>
            <div className="row">
              <button className="ghost danger" onClick={() => { const go = ask.go; setAsk(null); go(); }}>Удалить</button>
              <button onClick={() => setAsk(null)}>Отмена</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function count(items: Item[], p: string) {
  const m = new Map<string, number>();
  for (const i of items) { const v = tagOf(i, p); if (v) m.set(v, (m.get(v) ?? 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
function Chips({ label, opts, value, onChange }: { label: string; opts: [string, number][]; value: string; onChange: (v: string) => void }) {
  if (!opts.length) return null;
  return (
    <div className="row" style={{ gap: 4, flexWrap: "wrap", alignItems: "center" }}>
      <span className="muted">{label}:</span>
      {opts.map(([k, n]) => <button key={k} className={value === k ? "" : "ghost"} style={{ padding: "2px 8px", fontSize: 12 }} onClick={() => onChange(value === k ? "" : k)}>{k} {n}</button>)}
    </div>
  );
}

/** Authenticated download -> blob URL (the API needs the bearer header). */
export async function openAttachment(id: string) {
  const res = await fetch(client.attachmentUrl(id), { headers: { authorization: `Bearer ${client.cfg.token}` } });
  window.open(URL.createObjectURL(await res.blob()), "_blank");
}
