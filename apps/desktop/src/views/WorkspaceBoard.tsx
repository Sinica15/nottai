import type { Note, StudioBatch, StudioDoc, Workspace } from "@pos/contracts";
import { Check, Eraser, ExternalLink, FileText, Hand, Maximize, MessageSquare, MousePointer2, Pencil, Sparkles, StickyNote, Trash2, Type, Undo2, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { api, client, qc, refresh, useApi } from "../api";
import { QUOTE_TYPE, useStore } from "../store";
import { mountEditor, openDoc, type BoardTool } from "../studio/blocksuite";
import { Confirm, Modal } from "../ui";

const toBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const ORIGIN = crypto.randomUUID(); // this window, to skip the echo of its own edits
type Meta = { refType?: string; refId?: string; kind?: string; sourceConversationId?: string; sourceMessageId?: string; url?: string };
type Editor = ReturnType<typeof mountEditor>;
const TOOLBAR: { tool: BoardTool; title: string; Icon: typeof Hand }[] = [
  { tool: "select", title: "Выделять (V)", Icon: MousePointer2 }, { tool: "hand", title: "Двигать доску (H)", Icon: Hand },
  { tool: "text", title: "Текст (T)", Icon: Type }, { tool: "pen", title: "Карандаш (P)", Icon: Pencil }, { tool: "eraser", title: "Ластик (E)", Icon: Eraser },
];

type Project = Workspace & { conversations: string[]; notes: Note[] };

/** The second view of a project: its board. Same tasks and notes, laid out in space and editable together with the agent. */
export function WorkspaceBoard({ w }: { w: Project }) {
  const { studioSelection, set, activeRunId } = useStore();
  const { data: docs, isSuccess } = useApi<StudioDoc[]>("/api/studio");
  const doc = docs?.find((d) => d.workspaceId === w.id);
  const id = doc?.id ?? null;
  const { data: batches = [] } = useApi<StudioBatch[]>(`/api/studio/${id}/batches`, !!id);
  const [mode, setMode] = useState<"edgeless" | "page">("edgeless");
  const [creating, setCreating] = useState(false), [doomed, setDoomed] = useState(false), [error, setError] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [tool, setTool] = useState<BoardTool>("select"), [dropping, setDropping] = useState(false);
  const box = useRef<HTMLDivElement>(null), editor = useRef<Editor | null>(null), replica = useRef<ReturnType<typeof openDoc> | null>(null);

  // while the board is on screen, chat messages are about it
  useEffect(() => {
    set({ studioDocId: id });
    return () => { set({ studioDocId: null, studioSelection: [] }); void api.put("/api/studio/active", { docId: null }).catch(() => {}); };
  }, [id]);

  // ---- editor: a replica of the server's document ----
  useEffect(() => {
    if (!id || !box.current) return;
    let alive = true, unsub: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const queued: Uint8Array[] = [], early: string[] = [];
    let spaceDoc: Y.Doc | null = null;
    // a board that opened empty keeps itself in view while the agent fills it, until the user touches it
    let follow = false, fitTimer: ReturnType<typeof setTimeout> | undefined;
    const stopFollowing = () => { follow = false; };
    const el = box.current;
    el.addEventListener("pointerdown", stopFollowing, true); el.addEventListener("wheel", stopFollowing, true);
    const send = () => { if (!queued.length) return; const update = Y.mergeUpdates(queued.splice(0)); void api.post(`/api/studio/${id}/updates`, { update: toB64(update), origin: ORIGIN }).catch((e) => setError(`Не сохранилось: ${e.message}`)); };
    const load = async () => (await api.get<StudioDoc & { state: string }>(`/api/studio/${id}`)).state;
    // subscribe before loading so nothing is missed in between
    unsub = client.subscribe((ev) => {
      if (ev.type !== "studio.update" || ev.docId !== id || ev.origin === ORIGIN) return;
      if (spaceDoc) Y.applyUpdate(spaceDoc, toBytes(ev.update), "remote"); else early.push(ev.update);
      if (follow) { clearTimeout(fitTimer); fitTimer = setTimeout(() => editor.current?.fit(), 400); }
    }, (connected) => {
      if (!connected) return;
      if (spaceDoc) void load().then((s) => alive && Y.applyUpdate(spaceDoc!, toBytes(s), "remote")).catch(() => {});
      else open(); // the server was not there when the board was first opened
    });
    let opening = false;
    const open = () => { if (opening || spaceDoc) return; opening = true; void load().then((state) => {
      if (!alive || !box.current) return;
      setError("");
      const r = openDoc(id, toBytes(state)); replica.current = r; spaceDoc = r.spaceDoc;
      for (const u of early) Y.applyUpdate(r.spaceDoc, toBytes(u), "remote");
      r.spaceDoc.on("update", (u: Uint8Array, origin: unknown) => { if (origin === "remote") return; queued.push(u); clearTimeout(timer); timer = setTimeout(send, 250); });
      follow = ![...r.spaceDoc.getMap<Y.Map<any>>("blocks").values()].some((b) => b.get("sys:flavour") === "affine:surface" && b.get("prop:elements")?.get("value")?.size > 0);
      editor.current = mountEditor(r.doc, mode, box.current, (ids) => set({ studioSelection: ids }));
    }).catch((e) => { if (/\b404\b|not found/i.test(String(e.message))) refresh(); else setError(String(e.message ?? e)); }).finally(() => { opening = false; }); };
    open();
    return () => { alive = false; clearTimeout(timer); clearTimeout(fitTimer); el.removeEventListener("pointerdown", stopFollowing, true); el.removeEventListener("wheel", stopFollowing, true); send(); unsub?.(); editor.current?.unmount(); editor.current = null; replica.current?.dispose(); replica.current = null; set({ studioSelection: [] }); };
  }, [id, mode]);

  // the server knows what is on screen (MCP tools ask for it)
  useEffect(() => { void api.put("/api/studio/active", { docId: id, selection: studioSelection }).catch(() => {}); }, [id, studioSelection.join()]);
  useEffect(() => {
    const only = studioSelection.length === 1 ? studioSelection[0]! : null;
    setMeta(only ? ((replica.current?.spaceDoc.getMap("pos:meta").get(only) as Meta | undefined) ?? null) : null);
  }, [studioSelection.join()]);

  /** A sticker put at a chosen spot: typed by hand or dragged out of an answer. */
  const pin = async (text: string, at: { x: number; y: number }, source?: { conversationId: string; messageId: string }) => {
    if (!id) return;
    const clean = text.trim().slice(0, 2000); if (!clean) return;
    try {
      const b = await api.post<StudioBatch & { ids?: Record<string, string> }>(`/api/studio/${id}/operations`, { ops: [{ op: "node", ref: "s", text: clean, kind: source ? "interpretation" : "idea", source }, { op: "move", id: "s", x: Math.round(at.x - 115), y: Math.round(at.y - 32) }] });
      const made = b.ids?.s; if (made && !source) setTimeout(() => editor.current?.select([made]), 300);
      setError("");
    } catch (e) { setError((e as Error).message); }
  };
  const onDrop = (e: React.DragEvent) => {
    const text = e.dataTransfer.getData("text/plain"), at = editor.current?.at(e.clientX, e.clientY);
    setDropping(false);
    if (!text || !at) return; // files and anything else stay with the editor
    e.preventDefault(); e.stopPropagation();
    const quote = e.dataTransfer.getData(QUOTE_TYPE);
    void pin(text, at, quote ? JSON.parse(quote) : undefined);
  };
  const create = async () => { await api.post("/api/studio", { title: w.title.slice(0, 200), workspaceId: w.id }); refresh(); };
  const openSource = async () => {
    if (!meta) return;
    const { refType, refId } = meta;
    if (meta.url && /^https?:\/\//i.test(meta.url)) return void window.open(meta.url, "_blank", "noopener");
    if (refType === "note") set({ section: "notes", openNoteId: refId! });
    else if (refType === "task") set({ openTaskId: refId! });
    else if (refType === "workspace") set({ section: "workspaces", activeWorkspaceId: refId! });
    else if (refType === "inbox") set({ section: "inbox" });
    else if (refType === "conversation") await useStore.getState().select(refId!);
    else if (meta.sourceConversationId) await useStore.getState().select(meta.sourceConversationId, meta.sourceMessageId);
    else if (refType === "attachment") window.open(URL.createObjectURL(await client.fetchBlob(`/api/attachments/${refId}`)), "_blank");
  };
  const act = async (b: StudioBatch, what: "accept" | "reject" | "undo") => {
    try { await api.post(`/api/studio/batches/${b.id}/${what}`); setError(""); } catch (e) { setError((e as Error).message); }
    void qc.invalidateQueries();
  };
  const ask = async () => {
    set({ chatOpen: true });
    const s = useStore.getState();
    const own = s.conversations.filter((c) => c.workspaceId === w.id);
    if (!own.some((c) => c.id === s.activeId)) { if (own[0]) await s.select(own[0].id); else s.newChat(); }
    setTimeout(() => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus(), 50);
  };

  const proposals = batches.filter((b) => b.status === "proposed" && b.changes.length);
  // board changes only: tasks an agent created live in the organizer and are removed there, not by this button
  const last = batches.find((b) => b.status === "applied" && b.actor !== "user" && b.changes.some((c) => c.kind !== "task"));
  const mark = { add: "+", change: "~", remove: "−", task: "☑" } as const;

  return (
    <div className="smain">
        {doc && <div className="sbar">
          <button className="ghost" title={studioSelection.length ? "Спросить о выделенном" : "Обсудить доску"} onClick={() => void ask()}><MessageSquare /></button>
          <button className="ghost" title="Дополнить доску из текста или заметок проекта" onClick={() => setCreating(true)}><Sparkles /></button>
          {meta && (meta.url || meta.refType || meta.sourceConversationId) && <button className="ghost" onClick={() => void openSource()}><ExternalLink /> Открыть источник</button>}
          <div className="grow" />
          {activeRunId && <span className="sbusy"><span className="spin">◌</span> AI работает <button className="mini" onClick={() => void useStore.getState().cancel()}>Стоп</button></span>}
          {last && <button className="ghost" title={"Отменить изменения AI:\n" + last.changes.filter((c) => c.kind !== "task").map((c) => mark[c.kind] + " " + c.label).join("\n")} onClick={() => void act(last, "undo")}><Undo2 /></button>}
          <button className="ghost" title={mode === "page" ? "Вернуться к доске" : "Открыть как страницу"} onClick={() => setMode(mode === "page" ? "edgeless" : "page")}><FileText /></button>
          <button className="ghost" title="Удалить доску" onClick={() => setDoomed(true)}><Trash2 /></button>
        </div>}
        {proposals.map((p) => <div key={p.id} className="sproposal">
          <div className="grow"><b>AI предлагает:</b>
            <ul>{p.changes.slice(0, 40).map((c, i) => <li key={i} className={"c-" + c.kind}>{mark[c.kind]} {c.label}</li>)}</ul></div>
          <button onClick={() => void act(p, "accept")}><Check /> Принять</button><button className="ghost" onClick={() => void act(p, "reject")}><X /> Отклонить</button>
        </div>)}
        {last && last.errors.length > 0 && <div className="warn">Не всё применилось: {last.errors.slice(0, 3).join("; ")}</div>}
        {error && <div className="error" onClick={() => setError("")}>{error}</div>}
        {isSuccess && !doc && <div className="center sempty">
          <p className="muted">У проекта пока нет доски.</p>
          <div className="row"><button onClick={() => setCreating(true)}><Sparkles /> Собрать из проекта с AI</button><button className="ghost" onClick={() => void create()}>Пустая доска</button></div>
        </div>}
        <div className={"sboard" + (dropping ? " dropping" : "")} hidden={!doc}
          onDragOverCapture={(e) => { if (e.dataTransfer.types.includes("text/plain")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setDropping(true); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }} onDropCapture={onDrop}>
          <div className="scanvas" ref={box} />
          {mode === "edgeless" && <div className="stools">
            <button title="Новый стикер" onClick={() => void pin("Новый стикер", editor.current?.center() ?? { x: 0, y: 0 })}><StickyNote /></button>
            {TOOLBAR.map(({ tool: t, title, Icon }) => <button key={t} className={tool === t ? "on" : ""} title={title} onClick={() => { setTool(t); editor.current?.tool(t); }}><Icon /></button>)}
            <i />
            <button title="Отдалить" onClick={() => editor.current?.zoom(0.8)}><ZoomOut /></button>
            <button title="Показать всё" onClick={() => editor.current?.fit()}><Maximize /></button>
            <button title="Приблизить" onClick={() => editor.current?.zoom(1.25)}><ZoomIn /></button>
          </div>}
        </div>
      {creating && <BoardWithAI w={w} docId={id} onClose={() => setCreating(false)} />}
      {doomed && doc && <Confirm title="Удалить доску проекта?" text="Сам проект, его заметки, задачи и чаты останутся." onCancel={() => setDoomed(false)}
        onYes={async () => { setDoomed(false); await api.del(`/api/studio/${doc.id}`); refresh(); }} />}
    </div>
  );
}

/** Builds the project's board (or adds to it) from its description, tasks and notes plus anything typed here, through an ordinary chat turn. */
function BoardWithAI({ w, docId, onClose }: { w: Project; docId: string | null; onClose: () => void }) {
  const [text, setText] = useState(""), [agent, setAgent] = useState(() => localStorage.getItem("pos.agent")?.startsWith("claudexor:") ? localStorage.getItem("pos.agent")! : "claudexor:claude");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const notes = w.notes.filter((n) => !n.sensitive);
  const [withNotes, setWithNotes] = useState(true);
  const go = async () => {
    setBusy(true);
    try {
      const target = docId ?? (await api.post<StudioDoc>("/api/studio", { title: w.title.slice(0, 200), workspaceId: w.id })).id;
      const s = useStore.getState();
      s.set({ studioDocId: target, chatOpen: true, studioSelection: [], studioMode: "edit", studioScope: "project", contextRefs: withNotes ? notes.map((n) => ({ type: "note" as const, id: n.id })) : [], contextMode: "selected" });
      s.newChat(); // the message below creates it, inside this project
      const task = docId ? "Добавь на доску стикеры с тем полезным по проекту, чего там ещё нет. Существующие не переделывай." : "Повесь на доску стикеры с самым полезным по проекту.";
      await s.send([task, `Проект «${w.title}». ${w.description}`.trim(), text.trim()].filter(Boolean).join("\n\n"), "claudexor", agent.split(":")[1]!);
      useStore.getState().set({ contextRefs: [], studioScope: "neighbors" });
      localStorage.setItem("pos.agent", agent); refresh(); onClose();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <Modal onClose={onClose}>
      <h3>{docId ? "Дополнить доску" : "Собрать доску из проекта"}</h3>
      <p className="muted">Агент увидит описание и задачи проекта. Ниже можно добавить мысли, расшифровку или кусок переписки.</p>
      <textarea autoFocus rows={7} value={text} placeholder="Что ещё учесть (необязательно)…" onChange={(e) => setText(e.target.value)} />
      {notes.length > 0 && <label className="chk"><input type="checkbox" checked={withNotes} onChange={() => setWithNotes(!withNotes)} /> Передать заметки проекта ({notes.length})</label>}
      {error && <div className="error">{error}</div>}
      <div className="row"><select value={agent} onChange={(e) => setAgent(e.target.value)}><option value="claudexor:claude">Claude (подписка)</option><option value="claudexor:codex">Codex (подписка)</option></select>
        <div className="grow" /><button className="ghost" onClick={onClose}>Отмена</button><button disabled={busy} onClick={() => void go()}><Sparkles /> {busy ? "Отправляю…" : docId ? "Дополнить" : "Собрать"}</button></div>
    </Modal>
  );
}
