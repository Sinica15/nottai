import type { Note, Task, Workspace } from "@pos/contracts";
import { ArrowDownToLine, ArrowLeft, ArrowUpToLine, Check, ChevronDown, ChevronRight, Lock, MessageSquare, Plus, RotateCcw, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, refresh, useApi } from "../api";
import { MarkdownView } from "../components/MarkdownView";
import { useStore } from "../store";
import { CoverImg, INTEREST, Select, WS_STATUS, useAutosave } from "../ui";
import { TaskRow } from "./Today";
import { WorkspaceCover } from "./WorkspaceCover";
import { WorkspaceFiles } from "./WorkspaceFiles";

// BlockSuite is large: it loads only when a board is opened.
const WorkspaceBoard = lazy(() => import("./WorkspaceBoard").then((m) => ({ default: m.WorkspaceBoard })));

type Detail = Workspace & { tasks: Task[]; conversations: string[]; notes: Note[] };

/** A project as a page: description and the notes attached to it (readable in place) on the left, its tasks in a side panel on the right. */
export function WorkspacePage({ id, onBack }: { id: string; onBack: () => void }) {
  const { data: w } = useApi<Detail>(`/api/workspaces/${id}`);
  const { set, toggleContext, contextRefs, newChat, select, wsView } = useStore();
  const patch = (p: object) => api.patch(`/api/workspaces/${id}`, p).then(refresh);

  // Title and description save by themselves while typing and on leaving the page.
  const [draft, setDraft] = useState<{ title: string; description: string } | null>(null);
  const base = useRef<{ title: string; description: string } | null>(null); // the cached copy can be stale on open: follow the server until the user types
  useEffect(() => {
    if (!w) return;
    const next = { title: w.title, description: w.description }, was = base.current;
    base.current = next;
    setDraft((cur) => (!cur || (was && cur.title === was.title && cur.description === was.description) ? next : cur));
  }, [w?.title, w?.description]);
  useAutosave(draft, w && { title: w.title, description: w.description }, (c) => { const { title, ...rest } = c; const p = title?.trim() ? { ...rest, title } : rest; if (Object.keys(p).length) return patch(p); });
  if (!w) return <div className="wpage"><button className="ghost" onClick={onBack}><ArrowLeft /> Проекты</button></div>;
  const d = draft ?? { title: w.title, description: w.description };

  const chat = async () => {
    const { conversations, activeId } = useStore.getState(), own = conversations.filter((c) => c.workspaceId === id);
    const chat = own.find((c) => c.id === activeId) ?? own[0];
    if (chat) await select(chat.id); else newChat();
    if (!contextRefs.some((r) => r.type === "workspace" && r.id === id)) toggleContext({ type: "workspace", id });
    set({ contextMode: "workspace", chatOpen: true });
  };

  return (
    <div className={"wpage" + (wsView === "board" ? " onboard" : "")}>
      <div className="whead">
        <button className="ghost" title="К списку проектов (Esc)" onClick={onBack}><ArrowLeft /> Проекты</button>
        {w.coverId && <CoverImg id={w.coverId} className="wthumb" />}
        <input className="title grow" value={d.title} onChange={(e) => setDraft({ ...d, title: e.target.value })} />
        <div className="seg"><button className={wsView === "list" ? "" : "ghost"} onClick={() => set({ wsView: "list" })}>Обзор</button><button className={wsView === "board" ? "" : "ghost"} onClick={() => set({ wsView: "board" })}>Доска</button></div>
      </div>
      {wsView === "board" ? <Suspense fallback={<div className="muted">Загружаю доску…</div>}><WorkspaceBoard w={w} /></Suspense> : <>
      <div className="row wrap wbar">
        <Select value={w.status} options={WS_STATUS} title="Статус" onChange={(v) => patch({ status: v })} />
        <Select value={w.interest} options={INTEREST} title="Приоритет" onChange={(v) => patch({ interest: v })} />
        {w.archived ? <button onClick={() => patch({ archived: false })}><RotateCcw /> Вернуть из архива</button> : <>
          <button className="ghost" onClick={() => patch({ archived: true, status: "done" })}><Check /> Завершён → архив</button>
          <button className="ghost" onClick={() => patch({ archived: true, status: "dropped" })}><X /> Дропнуть → архив</button></>}
        <div className="grow" />
        <button onClick={chat}><MessageSquare /> Обсудить с AI</button>
      </div>

      <div className="wbody">
        <div className="wmain">
          <textarea className="desc" value={d.description} placeholder="О чём этот проект?" onChange={(e) => setDraft({ ...d, description: e.target.value })} />
          <NotesSection workspaceId={id} notes={w.notes} />
          <details className="wfold"><summary>Обложка</summary><WorkspaceCover w={w} /></details>
          <WorkspaceFolder w={w} patch={patch} />
        </div>
        <TasksPanel workspaceId={id} tasks={w.tasks} />
      </div>
      </>}
    </div>
  );
}

/** Attached notes, readable in place: rendered text with a "read more" fold, a jump to the note in Knowledge, and detach. */
function NotesSection({ workspaceId, notes }: { workspaceId: string; notes: Note[] }) {
  const set = useStore((s) => s.set);
  const detach = async (noteId: string) => {
    const rels = await api.get<{ id: string; fromId: string; toType: string; toId: string }[]>(`/api/relations?type=note&id=${noteId}`);
    for (const r of rels.filter((r) => r.fromId === noteId && r.toType === "workspace" && r.toId === workspaceId)) await api.del(`/api/relations/${r.id}`);
    refresh();
  };
  return (
    <section>
      <h3>Заметки <small>{notes.length}</small></h3>
      {notes.length === 0 && <p className="muted">Пока ничего не прикреплено. Отправляй записи из Inbox кнопкой «→ Workspaces».</p>}
      <div className="wnotes">{notes.map((n) => <NoteCard key={n.id} n={n} onOpen={() => set({ section: "notes", openNoteId: n.id })} onDetach={() => void detach(n.id)} />)}</div>
    </section>
  );
}

function NoteCard({ n, onOpen, onDetach }: { n: Note; onOpen: () => void; onDetach: () => void }) {
  const [open, setOpen] = useState(false), [tall, setTall] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // measure the rendered text (images and fonts change its height after the first paint)
  useEffect(() => {
    const el = box.current; if (!el) return;
    const measure = () => setTall(el.scrollHeight > 260);
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, [n.body]);
  return (
    <article className="wnote">
      <header><b className="grow">{n.sensitive ? <Lock className="inl" /> : null} {n.title}</b>
        <button className="mini" title="Открыть в Knowledge" onClick={onOpen}>Открыть</button>
        <button className="mini" title="Открепить от проекта (заметка останется в Knowledge)" onClick={onDetach}>Открепить</button></header>
      {n.body.trim()
        ? <div ref={box} className={"wnbody md" + (open || !tall ? "" : " clamp")}><MarkdownView>{n.body}</MarkdownView></div>
        : <p className="muted">Пустая заметка.</p>}
      {tall && <button className="ghost mini" onClick={() => setOpen(!open)}>{open ? <><ChevronDown /> Свернуть</> : <><ChevronRight /> Читать целиком</>}</button>}
    </article>
  );
}

/** Side panel: a plain task list for this project. */
function TasksPanel({ workspaceId, tasks }: { workspaceId: string; tasks: Task[] }) {
  const [title, setTitle] = useState(""), [showBacklog, setShowBacklog] = useState(false), [showDone, setShowDone] = useState(false);
  const open = tasks.filter((t) => t.status !== "done" && t.status !== "cancelled");
  const now = open.filter((t) => !t.backlog), backlog = open.filter((t) => t.backlog), done = tasks.filter((t) => t.status === "done");
  const add = async () => { const v = title.trim(); if (!v) return; setTitle(""); await api.post("/api/tasks", { title: v, workspaceId }); refresh(); };
  const move = (t: Task, backlogFlag: boolean) => api.patch(`/api/tasks/${t.id}`, { backlog: backlogFlag }).then(refresh);
  return (
    <aside className="wtasks">
      <h3>Задачи <small>{now.length}</small></h3>
      <div className="row"><input className="grow" value={title} placeholder="Новая задача ↵" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <button className="mini" title="Добавить" onClick={() => void add()}><Plus /></button></div>
      {now.length === 0 && <p className="muted">Нет открытых задач.</p>}
      {now.map((t) => <div key={t.id} className="row wtask"><div className="grow"><TaskRow t={t} /></div><button className="mini" title="В бэклог" onClick={() => void move(t, true)}><ArrowDownToLine /></button></div>)}
      {backlog.length > 0 && <>
        <button className="ghost mini fold" onClick={() => setShowBacklog(!showBacklog)}>{showBacklog ? <ChevronDown /> : <ChevronRight />} Бэклог ({backlog.length})</button>
        {showBacklog && backlog.map((t) => <div key={t.id} className="row wtask"><div className="grow"><TaskRow t={t} /></div><button className="mini" title="Вернуть в работу" onClick={() => void move(t, false)}><ArrowUpToLine /></button></div>)}</>}
      {done.length > 0 && <>
        <button className="ghost mini fold" onClick={() => setShowDone(!showDone)}>{showDone ? <ChevronDown /> : <ChevronRight />} Выполнено ({done.length})</button>
        {showDone && done.map((t) => <TaskRow key={t.id} t={t} />)}</>}
    </aside>
  );
}

/** Folder binding + files/git/terminal: rarely needed, so folded away. */
function WorkspaceFolder({ w, patch }: { w: Detail; patch: (p: object) => Promise<unknown> }) {
  const [dir, setDir] = useState(w.directoryPath ?? "");
  return (
    <details className="wfold"><summary>Папка проекта{w.directoryPath ? <small> · {w.directoryPath}</small> : null}</summary>
      <div className="row"><input className="grow" value={dir} placeholder="(нет — абстрактный проект)  например /workspaces/robot" onChange={(e) => setDir(e.target.value)} />
        <button className="ghost" onClick={() => void patch({ directoryPath: dir.trim() || null })}>Привязать</button></div>
      <p className="muted">Папка создаётся сама при первом чате проекта: в неё Claude и Codex клонируют репозитории и складывают файлы. Всё, кроме notes/, удаляется после нескольких дней без изменений (по умолчанию 3).</p>
      {w.directoryPath && <WorkspaceFiles id={w.id} />}
    </details>
  );
}
