import type { Workspace } from "@pos/contracts";
import { useEffect, useMemo, useState } from "react";
import { api, refresh, useApi } from "../api";
import { useStore } from "../store";
import { WorkspacePage } from "./WorkspacePage";
import { Badge, BulkBar, CoverImg, INTEREST, Select, WS_STATUS, Tile, TileBoard, TileFoot, useSelection, type TileGroup } from "../ui";
import { Check, Folder, LayoutGrid, X } from "lucide-react";

const interestOpt = (n: number | null) => INTEREST.find((o) => o.value === n);
const statusOpt = (s: string) => WS_STATUS.find((o) => o.value === s);

/** Projects are grouped by how much they pull right now: the mood board. */
const groupLabel = (w: Workspace) => (w.interest ? interestOpt(w.interest)!.label : "Без оценки");

export function Workspaces() {
  const { data: list = [] } = useApi<Workspace[]>("/api/workspaces");
  const { activeWorkspaceId, set } = useStore();
  const [title, setTitle] = useState(""), [showArchive, setShowArchive] = useState(false), [q, setQ] = useState(""), [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const archivedCount = list.filter((w) => w.archived).length;
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shown = list.filter((w) => !!w.archived === showArchive && (!status || w.status === status) && (!needle || (w.title + "\n" + w.description).toLowerCase().includes(needle)))
      .sort((a, b) => (b.interest ?? 0) - (a.interest ?? 0) || b.updatedAt - a.updatedAt);
    const out: TileGroup<Workspace>[] = [];
    for (const w of shown) {
      const label = groupLabel(w), last = out[out.length - 1];
      if (last && last.label === label) last.items.push(w); else out.push({ label, items: [w] });
    }
    return out;
  }, [list, showArchive, status, q]);
  const order = groups.flatMap((g) => g.items);
  const sel = useSelection(order);
  const { picked, clear } = sel;
  useEffect(() => { clear(); }, [showArchive, status, q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && useStore.getState().studioDocId === null) { clear(); set({ activeWorkspaceId: null }); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const create = async () => { if (!title.trim()) return; const w = await api.post<Workspace>("/api/workspaces", { title: title.trim() }); setTitle(""); set({ activeWorkspaceId: w.id }); refresh(); };
  const bulk = async (p: object) => {
    let failed = 0;
    for (const w of picked) { try { await api.patch(`/api/workspaces/${w.id}`, p); } catch { failed++; } }
    setError(failed ? `Не получилось: ${failed}` : ""); clear(); refresh();
  };
  if (activeWorkspaceId) return <WorkspacePage id={activeWorkspaceId} key={activeWorkspaceId} onBack={() => set({ activeWorkspaceId: null })} />;
  const weight = (w: Workspace) => 4 + Math.min(8, Math.ceil(w.description.length / 34)) + (w.coverId ? 1 : 0);
  return (
    <div className="keep">
      <div className="khead">
        {picked.length > 0 ? (
          <BulkBar count={picked.length} total={order.length} onClear={clear} onAll={sel.all}>
            <Select action value={null as number | null} options={INTEREST} placeholder="Приоритет…" onChange={(v) => void bulk({ interest: v })} />
            {showArchive ? <button className="ghost" onClick={() => void bulk({ archived: false })}>Вернуть из архива</button> : <>
              <button className="ghost" onClick={() => void bulk({ archived: true, status: "done" })}><Check /> Завершены → архив</button>
              <button className="ghost" onClick={() => void bulk({ archived: true, status: "dropped" })}><X /> Дропнуть → архив</button></>}
          </BulkBar>
        ) : (
          <div className="row wrap">
            <input className="grow" value={q} placeholder="Поиск по проектам…" onChange={(e) => setQ(e.target.value)} />
            <Select value={status} options={[{ value: "", label: "Все статусы", icon: <LayoutGrid /> }, ...WS_STATUS]} onChange={setStatus} />
            <button className={showArchive ? "ghost" : ""} onClick={() => setShowArchive(false)}>Активные ({list.length - archivedCount})</button>
            <button className={showArchive ? "" : "ghost"} onClick={() => setShowArchive(true)}>Архив ({archivedCount})</button>
            <input value={title} placeholder="Новый проект ↵" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void create()} />
          </div>
        )}
        {error && <p className="error" onClick={() => setError("")}>{error}</p>}
      </div>
      <TileBoard groups={groups} weight={weight} selecting={picked.length > 0} resetKey={String(showArchive) + status + q}
        empty={showArchive ? "Архив пуст." : "Нет активных проектов. Создай первый выше или отправь запись из Inbox кнопкой «→ Workspaces»."}
        render={(w) => (
          <Tile key={w.id} selected={sel.has(w.id)} selecting={picked.length > 0} onOpen={() => set({ activeWorkspaceId: w.id })} onSelect={(r) => sel.select(w.id, r)}>
            <div className={w.coverId ? "kwith" : undefined}>
              {w.coverId && <CoverImg id={w.coverId} className="ksq" />}
              <div className="kbody">
                <b>{w.title}</b>
                {w.description && <div className="ktext">{w.description.slice(0, 300)}</div>}
                <TileFoot meta={<>{w.directoryPath ? <Folder className="inl" /> : null}{new Date(w.updatedAt).toLocaleDateString("ru-RU")}</>}>
                  <Badge opt={statusOpt(w.status)} />
                  {w.interest ? <Badge opt={interestOpt(w.interest)} label={interestOpt(w.interest)!.label.split(" · ")[1]} /> : null}
                </TileFoot>
              </div>
            </div>
          </Tile>
        )} />
    </div>
  );
}
