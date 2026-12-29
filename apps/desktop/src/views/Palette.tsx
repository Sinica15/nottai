import type { SearchHit } from "@pos/contracts";
import { useEffect, useState } from "react";
import { api } from "../api";
import { useStore, type Section } from "../store";

export function Palette() {
  const s = useStore();
  const [q, setQ] = useState(""); const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => { if (!q.trim()) return setHits([]); const t = setTimeout(() => api.get<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}`).then(setHits).catch(() => {}), 150); return () => clearTimeout(t); }, [q]);
  const close = () => s.set({ paletteOpen: false });
  const go = (section: Section, extra: object = {}) => { s.set({ section, ...extra, paletteOpen: false }); };
  const open = (h: SearchHit) => {
    if (h.type === "note") go("notes", { openNoteId: h.id });
    else if (h.type === "workspace") go("workspaces", { activeWorkspaceId: h.id });
    else if (h.type === "task") go("today");
    else if (h.type === "inbox") go("inbox");
    else if (h.type === "message" && h.conversationId) { close(); void s.select(h.conversationId, h.id); } // the chat panel scrolls to the message
    else go("today");
  };
  const cmds: [string, () => void][] = [
    ["Go to Today", () => go("today")], ["Go to Inbox", () => go("inbox")], ["Go to Calendar", () => go("calendar")], ["Go to Notes", () => go("notes")],
    ["Go to Workspaces", () => go("workspaces")],
    ["New chat", () => { s.newChat(); close(); }], ["Toggle chat panel", () => { s.set({ chatOpen: !s.chatOpen, paletteOpen: false }); }],
    ["Theme: " + (s.theme === "dark" ? "light" : "dark"), () => { s.set({ theme: s.theme === "dark" ? "light" : "dark", paletteOpen: false }); }],
  ];
  const shown = cmds.filter(([n]) => n.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="modal top" onClick={close}><div className="modalbox palette" onClick={(e) => e.stopPropagation()}>
      <input autoFocus value={q} placeholder="Search everything or type a command…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") close(); if (e.key === "Enter") { (hits[0] ? open(hits[0]) : shown[0]?.[1]()); } }} />
      {hits.map((h) => <div key={h.type + h.id} className="hit" onClick={() => open(h)}><span className="tag">{h.type}</span> <b>{h.title}</b><small dangerouslySetInnerHTML={{ __html: h.snippet.replace(/</g, "&lt;").replace(/\[/g, "<mark>").replace(/\]/g, "</mark>") }} /></div>)}
      {shown.map(([n, f]) => <div key={n} className="hit" onClick={f}>⌘ {n}</div>)}
    </div></div>
  );
}
