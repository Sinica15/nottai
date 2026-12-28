import type { CalendarEvent, Task, Workspace } from "@pos/contracts";
import { useState } from "react";
import { api, refresh, useApi } from "../api";
import { useStore } from "../store";
import { ArrowRight, Inbox } from "lucide-react";

const dayBounds = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return { from: d.getTime(), to: d.getTime() + 86_400_000 }; };
export const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function TaskRow({ t }: { t: Task }) {
  return (
    <div className={"task " + (t.status === "done" ? "done" : "")}>
      <input type="checkbox" checked={t.status === "done"} onChange={async (e) => {
        try { await api.patch(`/api/tasks/${t.id}`, { status: e.target.checked ? "done" : "todo" }); } catch (err: any) { alert(String(err.message)); }
        refresh();
      }} />
      <span className="grow link" onClick={() => useStore.getState().set({ openTaskId: t.id })}>{t.title}</span>
      {t.estimateMin ? <span className="tag">{t.estimateMin}m</span> : null}
      <span className={"prio p" + t.priority}>P{t.priority}</span>
      {t.dueAt ? <span className="muted">{new Date(t.dueAt).toLocaleDateString()}</span> : null}
    </div>
  );
}

export function Today() {
  const { from, to } = dayBounds();
  const { data } = useApi<{ overdue: Task[]; today: Task[]; events: CalendarEvent[]; inboxNew: number; activeWorkspaces: Workspace[] }>(`/api/today?from=${from}&to=${to}`);
  const [title, setTitle] = useState("");
  const set = useStore((s) => s.set);
  const add = async () => { const t = title.trim(); if (!t) return; setTitle(""); await api.post("/api/tasks", { title: t, dueAt: from + 12 * 3_600_000 }); refresh(); };
  return (
    <div className="page">
      <h2>Today <small>{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</small></h2>
      <div className="row"><input className="grow" value={title} placeholder="Add a task for today…" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} /><button onClick={add}>Add</button></div>
      {!!data?.inboxNew && <p className="banner" onClick={() => set({ section: "inbox" })}><Inbox className="inl" /> {data.inboxNew} unprocessed in Inbox <ArrowRight className="inl" /></p>}
      {!!data?.overdue.length && <><h3 className="bad">Overdue</h3>{data.overdue.map((t) => <TaskRow key={t.id} t={t} />)}</>}
      <h3>Tasks</h3>{data?.today.length ? data.today.map((t) => <TaskRow key={t.id} t={t} />) : <p className="muted">Nothing planned.</p>}
      <h3>Events</h3>{data?.events.length ? data.events.map((e) => <div key={e.id} className="task"><span className="muted">{fmtTime(e.startsAt)}–{fmtTime(e.endsAt)}</span><span className="grow">{e.title}</span></div>) : <p className="muted">No events.</p>}
      {!!data?.activeWorkspaces.length && <><h3>Recently active</h3>{data.activeWorkspaces.map((w) => <div key={w.id} className="task link" onClick={() => set({ section: "workspaces", activeWorkspaceId: w.id })}>{w.title} <span className="tag">{w.status}</span></div>)}</>}
    </div>
  );
}
