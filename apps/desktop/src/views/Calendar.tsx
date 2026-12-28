import { Select } from "../ui";
import type { CalendarEvent, Task } from "@pos/contracts";
import { useState } from "react";
import { api, refresh, useApi } from "../api";
import { fmtTime } from "./Today";
import { CalendarDays, CalendarRange, Plus, RefreshCw } from "lucide-react";

const DAY = 86_400_000;
const startOfWeek = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); };

export function Calendar() {
  const [mode, setMode] = useState<"week" | "month">("week");
  const [anchor, setAnchor] = useState(Date.now());
  const weekStart = startOfWeek(new Date(anchor));
  const m0 = new Date(anchor); m0.setDate(1); const monthStart = startOfWeek(m0);
  const from = mode === "week" ? weekStart : monthStart; const days = mode === "week" ? 7 : 42; const to = from + days * DAY;
  const { data: events = [] } = useApi<CalendarEvent[]>(`/api/events?from=${from}&to=${to}`);
  const { data: tasks = [] } = useApi<Task[]>("/api/tasks?status=todo");
  const [title, setTitle] = useState("");
  const shift = (n: number) => setAnchor(anchor + n * (mode === "week" ? 7 : 30) * DAY);

  const dropOn = async (day: number, e: React.DragEvent) => {
    e.preventDefault();
    const taskId = e.dataTransfer.getData("application/x-pos-task"); if (!taskId) return;
    await api.post(`/api/tasks/${taskId}/block`, { startsAt: day + 9 * 3_600_000 }); refresh(); // time-block at 09:00
  };
  const add = async (day: number) => {
    if (!title.trim()) return alert("Type a title first");
    await api.post("/api/events", { title: title.trim(), startsAt: day + 10 * 3_600_000, endsAt: day + 11 * 3_600_000, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    setTitle(""); refresh();
  };
  return (
    <div className="page cal">
      <h2>Calendar <small>{new Date(anchor).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</small></h2>
      <div className="row">
        <button className="ghost" onClick={() => shift(-1)}>‹</button><button className="ghost" onClick={() => setAnchor(Date.now())}>Today</button><button className="ghost" onClick={() => shift(1)}>›</button>
        <Select value={mode} onChange={setMode} options={[{ value: "week" as const, label: "Week", icon: <CalendarRange /> }, { value: "month" as const, label: "Month", icon: <CalendarDays /> }]} />
        <input className="grow" value={title} placeholder="Event title, then click + on a day" onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="calwrap">
        <div className={"grid " + mode}>
          {Array.from({ length: days }, (_, i) => from + i * DAY).map((day) => (
            <div key={day} className="day" onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropOn(day, e)}>
              <div className="dh">{new Date(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}<button className="mini" onClick={() => add(day)}><Plus /></button></div>
              {events.filter((e) => e.startsAt >= day && e.startsAt < day + DAY).map((e) => (
                <div key={e.id} className={"ev " + (e.taskId ? "blk" : "")} title={e.title}>{fmtTime(e.startsAt)} {e.title}{e.recurrence ? <RefreshCw className="inl" /> : null}</div>
              ))}
            </div>
          ))}
        </div>
        <div className="side"><h3>Unscheduled</h3><p className="muted">Drag onto a day to time-block.</p>
          {tasks.filter((t) => !t.scheduledAt && !t.backlog).slice(0, 30).map((t) => <div key={t.id} className="chip" draggable onDragStart={(e) => e.dataTransfer.setData("application/x-pos-task", t.id)}>{t.title}</div>)}
        </div>
      </div>
    </div>
  );
}
