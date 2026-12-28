import type { Workspace } from "@pos/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, refresh, useApi } from "../api";
import { ArrowRight, Plus, Star } from "lucide-react";

/**
 * Dropdown for attaching something to a workspace: search first, then "create new", then the list
 * (best-liked projects first, archived ones hidden). Reusable wherever an item is filed under a project.
 *  - `suggest` supplies the name used when the user presses Enter on an empty "new workspace" field.
 *  - `onPick` receives the chosen (or freshly created) workspace.
 */
export function WorkspacePicker({ onPick, suggest, label = "Workspaces…", disabled = false }: {
  onPick: (w: Workspace) => void | Promise<void>; suggest?: () => string; label?: string; disabled?: boolean;
}) {
  const { data = [] } = useApi<Workspace[]>("/api/workspaces");
  const [open, setOpen] = useState(false), [q, setQ] = useState(""), [creating, setCreating] = useState(false), [name, setName] = useState(""), [at, setAt] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return data.filter((w) => !w.archived && (!needle || (w.title + " " + w.description).toLowerCase().includes(needle)))
      .sort((a, b) => (b.interest ?? 0) - (a.interest ?? 0) || b.updatedAt - a.updatedAt);
  }, [data, q]);
  const close = () => { setOpen(false); setQ(""); setCreating(false); setName(""); setAt(0); };
  useLayoutEffect(() => { // fixed position: the toolbar rows clip anything that overflows them
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < 340 && r.top > 340;
    setPos({ left: Math.min(r.left, window.innerWidth - 300), top: up ? r.top - 4 : r.bottom + 4, up });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); creating ? setCreating(false) : close(); } };
    window.addEventListener("mousedown", down); window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("keydown", key, true); };
  }, [open, creating]);
  const pick = async (w: Workspace) => { close(); await onPick(w); };
  const create = async () => {
    const title = (name.trim() || suggest?.().trim() || "Новый проект").slice(0, 80); // empty field: a name is made up
    const w = await api.post<Workspace>("/api/workspaces", { title });
    refresh(); await pick(w);
  };
  return (
    <>
      <button ref={btn} className="ghost" disabled={disabled} onClick={() => (open ? close() : setOpen(true))}><ArrowRight />{label}</button>
      {open && pos && (
        <div ref={pop} className="wspick" style={{ left: pos.left, top: pos.top, transform: pos.up ? "translateY(-100%)" : undefined }}>
          <input autoFocus value={q} placeholder="Поиск проекта…" onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, list.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
              else if (e.key === "Enter" && list[at]) void pick(list[at]!);
            }} />
          {creating
            ? <input autoFocus value={name} placeholder="Название (Enter — придумать само)" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void create(); }} />
            : <button className="wsnew" onClick={() => setCreating(true)}><Plus /> Создать новый workspace</button>}
          <div className="wslist">
            {list.map((w, i) => (
              <div key={w.id} className={"wsopt" + (i === at ? " on" : "")} onMouseEnter={() => setAt(i)} onClick={() => void pick(w)}>
                <span className="wst">{w.title}</span>{w.interest ? <span className="wsstar">{Array.from({ length: w.interest }, (_, k) => <Star key={k} />)}</span> : null}
              </div>
            ))}
            {!list.length && <div className="muted wsempty">{q ? "Ничего не найдено" : "Проектов пока нет"}</div>}
          </div>
        </div>
      )}
    </>
  );
}
