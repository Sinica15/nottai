import type { Task, Workspace } from "@pos/contracts";
import { useState, type ReactNode } from "react";
import { api, refresh, useApi } from "../api";
import { MarkdownEditor } from "../components/MarkdownEditor";
import { CoverImg, PRIORITY, Select, TASK_STATUS, WorkspacePicker } from "../ui";
import { useStore } from "../store";
import { Check, ChevronDown, ChevronRight, Compass, X } from "lucide-react";

type Patch = Partial<{ status: Task["status"]; dueAt: number | null; backlog: boolean; workspaceId: string | null }>;
const DAY = 86_400_000;
const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
const dayOf = (t: Task) => t.dueAt ?? t.scheduledAt;
const isOpen = (t: Task) => t.status === "todo" || t.status === "doing";
const shortDate = (ms: number) => new Date(ms).toLocaleDateString("ru-RU", { day: "numeric", month: "short", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

/** A plain to-do list: add, tick off, open for details. Sections follow the date. */
export function Tasks() {
  const { data: all = [] } = useApi<Task[]>("/api/tasks");
  const { data: workspaces = [] } = useApi<Workspace[]>("/api/workspaces");
  const ws = new Map(workspaces.map((w) => [w.id, w]));
  const [title, setTitle] = useState(""), [date, setDate] = useState(""), [project, setProject] = useState<Workspace | null>(null);
  // "По датам" (a plain to-do list) or "По проектам" (tasks grouped under their project, like issues under an epic)
  const [mode, setModeState] = useState<"date" | "project">(() => (localStorage.getItem("pos.tasks.mode") === "project" ? "project" : "date"));
  const setMode = (m: "date" | "project") => { setModeState(m); localStorage.setItem("pos.tasks.mode", m); };
  const [groupDraft, setGroupDraft] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [showDone, setShowDone] = useState(false), [showArchive, setShowArchive] = useState(false);
  // In-app confirmation: the desktop webview has no dependable window.confirm.
  const [doomed, setDoomed] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  const today = startOfDay(Date.now()), tomorrow = startOfDay(today + DAY + 3_600_000), after = startOfDay(tomorrow + DAY + 3_600_000);
  const open = all.filter(isOpen);
  const byDay = (a: Task, b: Task) => dayOf(a)! - dayOf(b)!;
  const dated = (from: number, to: number) => open.filter((t) => dayOf(t) !== null && dayOf(t)! >= from && dayOf(t)! < to).sort(byDay);
  const overdue = dated(-Infinity, today);
  const sections: [string, Task[]][] = [
    ["Просрочено", overdue],
    ["Сегодня", dated(today, tomorrow)],
    ["Завтра", dated(tomorrow, after)],
    ["Позже", dated(after, Infinity)],
    ["Без даты", open.filter((t) => dayOf(t) === null).sort((a, b) => b.createdAt - a.createdAt)],
  ];
  // epics: open tasks grouped by project (best-liked projects first), then those without one
  const epics = (() => {
    const by = new Map<string | null, Task[]>();
    for (const t of open) { const k = t.workspaceId && ws.has(t.workspaceId) ? t.workspaceId : null; by.set(k, [...(by.get(k) ?? []), t]); }
    const ordered = [...by.keys()].filter((k): k is string => k !== null).sort((a, b) => (ws.get(b)!.interest ?? 0) - (ws.get(a)!.interest ?? 0) || ws.get(b)!.updatedAt - ws.get(a)!.updatedAt);
    return [...ordered, ...(by.has(null) ? [null] : [])].map((k) => {
      const mine = k ? all.filter((t) => t.workspaceId === k && t.status !== "cancelled") : [];
      return { id: k, w: k ? ws.get(k) : undefined, items: (by.get(k) ?? []).sort((a, b) => (dayOf(a) ?? Infinity) - (dayOf(b) ?? Infinity) || a.createdAt - b.createdAt), total: mine.length, done: mine.filter((t) => t.status === "done").length };
    });
  })();
  const done = all.filter((t) => t.status === "done").sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));
  const archived = all.filter((t) => t.status === "cancelled").sort((a, b) => b.updatedAt - a.updatedAt);

  const run = async (ids: string[], one: (id: string) => Promise<unknown>) => {
    let failed = 0, reason = "";
    for (const id of ids) { try { await one(id); } catch (e) { failed++; reason = String((e as Error).message); } }
    setError(failed ? `Не получилось: ${failed}. ${reason}` : "");
    refresh();
  };
  const patch = (ids: string[], p: Patch) => run(ids, (id) => api.patch(`/api/tasks/${id}`, p));
  const stop = () => { setSel(new Set()); setSelecting(false); };
  const bulk = async (p: Patch) => { await patch([...sel], p); stop(); };
  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const add = async () => {
    const text = title.trim(); if (!text) return; setTitle("");
    await api.post("/api/tasks", { title: text, dueAt: date ? new Date(date + "T00:00:00").getTime() : null, workspaceId: project?.id ?? null });
    refresh();
  };
  const addIn = async (workspaceId: string | null) => {
    const key = workspaceId ?? "_", text = (groupDraft[key] ?? "").trim(); if (!text) return;
    setGroupDraft((g) => ({ ...g, [key]: "" }));
    await api.post("/api/tasks", { title: text, workspaceId });
    refresh();
  };
  const openProject = (id: string) => useStore.getState().set({ section: "workspaces", activeWorkspaceId: id });

  const row = (t: Task, inGroup = false) => {
    const day = dayOf(t), picking = selecting || sel.size > 0, w = t.workspaceId ? ws.get(t.workspaceId) : undefined;
    return (
      <div key={t.id} className={"todo " + (t.status === "done" ? "done " : "") + (sel.has(t.id) ? "sel" : "")}
        onClick={(e) => { if (picking || e.metaKey || e.shiftKey) toggleSel(t.id); else useStore.getState().set({ openTaskId: t.id }); }}>
        {picking
          ? <input type="checkbox" checked={sel.has(t.id)} readOnly />
          : <button className="tick" aria-label={t.status === "done" ? "Вернуть" : "Готово"} onClick={(e) => { e.stopPropagation(); void patch([t.id], { status: isOpen(t) ? "done" : "todo" }); }}>{t.status === "done" ? <Check /> : null}</button>}
        <span className="ttext">{t.title}</span>
        {w && !inGroup && <span className="pchip" title="Открыть проект" onClick={(e) => { e.stopPropagation(); if (!picking) openProject(w.id); }}><Compass />{w.title.slice(0, 28)}</span>}
        {day !== null && <span className={"tdate " + (isOpen(t) && day < today ? "bad" : "")}>{shortDate(day)}</span>}
        {!picking && isOpen(t) && (day === null || day < today) && <button className="mini tact" onClick={(e) => { e.stopPropagation(); void patch([t.id], { dueAt: today, backlog: false }); }}>на сегодня</button>}
        {!picking && <button className="mini tact" title="Удалить" onClick={(e) => { e.stopPropagation(); setDoomed([t.id]); }}><X /></button>}
      </div>
    );
  };
  /** Tasks of one project that sit in the same section hang together in one bordered block (placed where the first of them is);
   *  a project's lone task and tasks without a project stay plain rows. */
  const rows = (list: Task[]) => {
    const count = new Map<string, number>();
    for (const t of list) if (t.workspaceId && ws.has(t.workspaceId)) count.set(t.workspaceId, (count.get(t.workspaceId) ?? 0) + 1);
    const seen = new Set<string>(), out: ReactNode[] = [];
    for (const t of list) {
      const k = t.workspaceId && (count.get(t.workspaceId) ?? 0) >= 2 ? t.workspaceId : null;
      if (!k) { out.push(row(t)); continue; }
      if (seen.has(k)) continue; seen.add(k);
      const w = ws.get(k)!;
      out.push(
        <div key={"g" + k} className="tcluster">
          <div className="tchead link" onClick={() => openProject(k)} title="Открыть проект">
            {w.coverId ? <CoverImg id={w.coverId} className="ethumb sm" /> : <Compass className="ethumb sm ico" />}<b>{w.title}</b><span className="muted">{count.get(k)}</span>
          </div>
          {list.filter((x) => x.workspaceId === k).map((x) => row(x, true))}
        </div>);
    }
    return out;
  };
  const fold = (label: string, list: Task[], shown: boolean, show: (v: boolean) => void) => list.length > 0 && (
    <>
      <h4 className="link" onClick={() => show(!shown)}>{shown ? <ChevronDown className="inl" /> : <ChevronRight className="inl" />} {label} · {list.length}</h4>
      {shown && list.map((t) => row(t))}
    </>
  );

  return (
    <div className="page tasks">
      <h2>Tasks <small>{open.length}</small></h2>
      <div className="row">
        <input className="grow" value={title} placeholder="Что сделать? ↵" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <WorkspacePicker label={project ? project.title.slice(0, 20) : "Проект…"} onPick={(w) => setProject(w)} />
        {project && <button className="ghost mini" title="Без проекта" onClick={() => setProject(null)}><X /></button>}
        <button className="ghost" onClick={() => (selecting || sel.size ? stop() : setSelecting(true))}>{selecting || sel.size ? "Отмена" : "Выбрать"}</button>
      </div>
      <div className="row seg"><button className={mode === "date" ? "" : "ghost"} onClick={() => setMode("date")}>По датам</button><button className={mode === "project" ? "" : "ghost"} onClick={() => setMode("project")}>По проектам</button></div>
      {error && <p className="error" onClick={() => setError("")}>{error}</p>}
      {sel.size > 0 && (
        <div className="bulkbar">
          <b>Выбрано: {sel.size}</b>
          <button className="ghost" onClick={() => void bulk({ status: "done" })}>Готово</button>
          <button className="ghost" onClick={() => void bulk({ dueAt: today, backlog: false, status: "todo" })}>На сегодня</button>
          <button className="ghost" onClick={() => void bulk({ dueAt: null })}>Убрать дату</button>
          <WorkspacePicker label="В проект…" onPick={(w) => bulk({ workspaceId: w.id })} />
          <button className="ghost" onClick={() => void bulk({ workspaceId: null })}>Убрать из проекта</button>
          <button className="ghost" onClick={() => void bulk({ status: "cancelled" })}>В архив</button>
          <button className="ghost danger" onClick={() => setDoomed([...sel])}>Удалить</button>
        </div>
      )}
      {mode === "project" && epics.map((g) => (
        <section key={g.id ?? "_"} className="epic">
          <header className={g.w ? "link" : ""} onClick={() => g.w && openProject(g.w.id)}>
            {g.w?.coverId ? <CoverImg id={g.w.coverId} className="ethumb" /> : <Compass className="ethumb ico" />}
            <b className="grow">{g.w ? g.w.title : "Без проекта"}</b>
            {g.w && g.total > 0 && <span className="muted" title="выполнено из всех задач проекта">{g.done}/{g.total}</span>}
          </header>
          {g.w && g.total > 0 && <div className="eprog"><i style={{ width: Math.round((g.done / g.total) * 100) + "%" }} /></div>}
          {g.items.map((t) => row(t, true))}
          <input className="eadd" value={groupDraft[g.id ?? "_"] ?? ""} placeholder={g.w ? "Задача в этот проект ↵" : "Задача без проекта ↵"}
            onChange={(e) => setGroupDraft((d) => ({ ...d, [g.id ?? "_"]: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") void addIn(g.id); }} />
        </section>
      ))}
      {mode === "date" && sections.map(([label, list]) => list.length > 0 && (
        <div key={label}>
          <h4 className={label === "Просрочено" ? "bad" : ""}>{label} · {list.length}</h4>
          {rows(list)}
        </div>
      ))}
      {!open.length && <p className="muted">Всё сделано.</p>}
      {fold("Сделано", done, showDone, setShowDone)}
      {fold("Архив", archived, showArchive, setShowArchive)}
      {doomed && (
        <div className="modal" onMouseDown={() => setDoomed(null)}>
          <div className="modalbox" onMouseDown={(e) => e.stopPropagation()}>
            <h3>Удалить навсегда {doomed.length === 1 ? "задачу" : `задачи (${doomed.length})`}?</h3>
            {doomed.slice(0, 5).map((id) => <div key={id} className="muted">{all.find((t) => t.id === id)?.title}</div>)}
            <p>Отменить будет нельзя.</p>
            <div className="row">
              <button className="ghost danger" onClick={async () => { const ids = doomed; setDoomed(null); await run(ids, (id) => api.del(`/api/tasks/${id}`)); stop(); }}>Удалить</button>
              <button className="ghost" onClick={async () => { const ids = doomed; setDoomed(null); await patch(ids, { status: "cancelled" }); stop(); }}>В архив</button>
              <button onClick={() => setDoomed(null)}>Отмена</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const DAY_INPUT = (ms: number | null) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "");

/** Task detail drawer: the notes field is a full markdown document (images, checklists, links). */
export function TaskDetail() {
  const id = useStore((s) => s.openTaskId); const close = () => useStore.getState().set({ openTaskId: null });
  const { data: t } = useApi<Task>(`/api/tasks/${id}`, !!id);
  const [notes, setNotes] = useState<string | null>(null), [title, setTitle] = useState<string | null>(null);
  const { data: wsAll = [] } = useApi<Workspace[]>("/api/workspaces", !!id);
  if (!id || !t) return null;
  const project = wsAll.find((w) => w.id === t.workspaceId) ?? null;
  const curNotes = notes ?? t.notes, curTitle = title ?? t.title;
  const patch = (p: object) => api.patch(`/api/tasks/${id}`, p).then(refresh).catch((e) => alert(String(e.message)));
  const n = (x: string) => x.replace(/\r\n?/g, "\n");
  const dirty = n(curNotes) !== n(t.notes) || curTitle !== t.title;
  return (
    <div className="drawer-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !dirty) close(); }}>
      <div className="drawer" key={id}>
        <div className="row"><input className="title grow" value={curTitle} onChange={(e) => setTitle(e.target.value)} />
          <button className="ghost" onClick={close}>{dirty ? <>Discard <X /></> : <X />}</button></div>
        <div className="row">
          <Select value={t.status} options={TASK_STATUS} onChange={(v) => patch({ status: v })} />
          <Select value={t.priority} options={PRIORITY} onChange={(v) => patch({ priority: v })} />
          <label>due <input type="date" value={DAY_INPUT(t.dueAt)} onChange={(e) => patch({ dueAt: e.target.value ? new Date(e.target.value + "T00:00:00").getTime() : null })} /></label>
          <label><input type="checkbox" checked={!!t.backlog} onChange={(e) => patch({ backlog: e.target.checked })} /> backlog</label>
          <WorkspacePicker label={project ? project.title.slice(0, 28) : "Проект…"} onPick={(w) => patch({ workspaceId: w.id })} />
          {project && <button className="ghost mini" title="Убрать из проекта" onClick={() => patch({ workspaceId: null })}><X /></button>}
          <span className="muted">{t.source}</span>
          <div className="grow" />
          <button disabled={!dirty} onClick={async () => { await patch({ title: curTitle, notes: curNotes }); setNotes(null); setTitle(null); }}>Save</button>
        </div>
        <MarkdownEditor value={curNotes} onChange={setNotes} placeholder="Notes, links, images…" />
      </div>
    </div>
  );
}
