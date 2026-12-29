import type { Conversation, SearchHit, Workspace } from "@pos/contracts";
import { Check, ChevronDown, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useApi } from "../api";
import { currentProject, useStore } from "../store";
import { Confirm } from "../ui";

const DAY = 86_400_000;
/** Short age label of a chat: the list is sorted by it, so it has to read at a glance. */
function when(ts: number) {
  const today = new Date().setHours(0, 0, 0, 0);
  if (ts >= today) return new Date(ts).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
  if (ts >= today - DAY) return "вчера";
  return new Date(ts).toLocaleDateString("ru", { day: "numeric", month: "short" });
}

/** The chat switcher. Inside a project its chats come first; other projects' chats stay out of the list unless searched for. */
export function ChatPicker() {
  const s = useStore();
  const project = currentProject(s);
  const { data: projects } = useApi<Workspace[]>("/api/workspaces");
  const [open, setOpen] = useState(false), [q, setQ] = useState(""), [cursor, setCursor] = useState(0);
  const [found, setFound] = useState<Set<string>>(new Set());
  const [doomed, setDoomed] = useState<Conversation | null>(null), [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const name = (id: string | null) => projects?.find((w) => w.id === id)?.title;

  useEffect(() => {
    if (!open || doomed) return;
    const outside = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", outside);
    return () => window.removeEventListener("mousedown", outside);
  }, [open, doomed]);
  // the search also looks inside the messages, not only at titles
  useEffect(() => {
    setFound(new Set()); setCursor(0);
    if (q.trim().length < 2) return;
    const t = setTimeout(() => void api.get<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`)
      .then((hits) => setFound(new Set(hits.flatMap((h) => (h.conversationId ? [h.conversationId] : []))))).catch(() => {}), 200);
    return () => clearTimeout(t);
  }, [q]);

  const needle = q.trim().toLowerCase();
  const sorted = [...s.conversations].sort((a, b) => b.updatedAt - a.updatedAt);
  const match = (c: Conversation) => `${c.title} ${name(c.workspaceId) ?? ""}`.toLowerCase().includes(needle) || found.has(c.id);
  const sections: { label: string; chats: Conversation[] }[] = needle
    ? [{ label: "Найдено", chats: sorted.filter(match) }]
    : [
      ...(project ? [{ label: name(project) ?? "Этот проект", chats: sorted.filter((c) => c.workspaceId === project) }] : []),
      { label: project ? "Без проекта (прикрепятся сюда)" : "Чаты", chats: sorted.filter((c) => !c.workspaceId) },
    ];
  const flat = sections.flatMap((x) => x.chats);
  const active = s.conversations.find((c) => c.id === s.activeId);

  const toggle = () => { setOpen(!open); setQ(""); setCursor(0); };
  const pick = (c: Conversation) => { setOpen(false); void s.select(c.id); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setCursor((i) => Math.max(0, Math.min(flat.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))); }
    else if (e.key === "Enter" && flat[cursor]) pick(flat[cursor]!);
  };

  return (
    <div className="cpick" ref={root}>
      <button className="cpick-btn" onClick={toggle}><span>{active?.title ?? "Новый чат"}</span><ChevronDown /></button>
      {open && <div className="cpick-pop" onKeyDown={onKey}>
        <label className="cpick-search"><Search /><input autoFocus value={q} placeholder="Поиск по чатам и сообщениям" onChange={(e) => setQ(e.target.value)} /></label>
        <div className="cpick-list">
          {sections.filter((x) => x.chats.length).map((x) => <div key={x.label}>
            <div className="cpick-label">{x.label}</div>
            {x.chats.map((c) => <div key={c.id} className={"cpick-row" + (flat[cursor]?.id === c.id ? " at" : "")} onMouseEnter={() => setCursor(flat.indexOf(c))}>
              <button className="open" onClick={() => pick(c)}>
                <span className="t">{c.title}</span>
                {c.workspaceId && c.workspaceId !== project && name(c.workspaceId) && <span className="p">{name(c.workspaceId)}</span>}
                {c.id === s.activeId ? <Check /> : <time>{when(c.updatedAt)}</time>}
              </button>
              <button className="del" title="Удалить чат" onClick={() => { setError(""); setDoomed(c); }}><Trash2 /></button>
            </div>)}
          </div>)}
          {!flat.length && <div className="cpick-label">{needle ? "Ничего не нашлось" : "Пока нет чатов"}</div>}
        </div>
      </div>}
      {doomed && <Confirm title="Удалить чат?" text={error || `«${doomed.title}» и вся переписка в нём удалятся навсегда. Заметки и стикеры, сделанные из него, останутся.`}
        onCancel={() => setDoomed(null)} onYes={() => void s.removeChat(doomed.id).then(() => setDoomed(null), (e) => setError((e as Error).message))} />}
    </div>
  );
}
