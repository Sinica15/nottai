import { useEffect, useState } from "react";
import { useApi } from "./api";
import { useStore, type Section, currentProject } from "./store";
import { Calendar } from "./views/Calendar";
import { ChatPanel } from "./views/ChatPanel";
import { Inbox } from "./views/Inbox";
import { Notes } from "./views/Notes";
import { Palette } from "./views/Palette";
import { TaskDetail, Tasks } from "./views/Tasks";
import { Today } from "./views/Today";
import { SettingsPage } from "./views/SettingsPage";
import { SidebarInfo } from "./views/SidebarInfo";
import { Workspaces } from "./views/Workspaces";
import { Settings as SettingsIcon, CalendarDays, CircleCheckBig, Compass, Inbox as InboxIcon, MessageSquare, StickyNote, Sun, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { ReactNode } from "react";

const NAV: { id: Section; label: string; icon: ReactNode }[] = [
  { id: "today", label: "Today", icon: <Sun /> }, { id: "inbox", label: "Inbox", icon: <InboxIcon /> }, { id: "tasks", label: "Tasks", icon: <CircleCheckBig /> }, { id: "calendar", label: "Calendar", icon: <CalendarDays /> },
  { id: "notes", label: "Knowledge", icon: <StickyNote /> }, { id: "workspaces", label: "Workspaces", icon: <Compass /> },
];

function Settings() {
  const s = useStore();
  const [url, setUrl] = useState(s.baseUrl), [tok, setTok] = useState(s.token);
  return (
    <div className="center"><form className="card" onSubmit={(e) => { e.preventDefault(); s.configure(url, tok); location.reload(); }}>
      <h2>Connect to Personal OS</h2>
      <label>Server URL<input value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      <label>API token<input type="password" autoComplete="off" value={tok} onChange={(e) => setTok(e.target.value)} /></label>
      <button>Connect</button>
    </form></div>
  );
}

export function App() {
  const s = useStore();
  const collapsed = s.navCollapsed, toggleNav = () => s.set({ navCollapsed: !collapsed });
  useEffect(() => s.start(), [s.token]);
  const project = currentProject(s), chatsLoaded = s.conversations.length > 0;
  useEffect(() => { if (project && chatsLoaded) s.followProject(project); }, [project, chatsLoaded]);
  // "auto" is resolved here: the board editor reads data-theme and only understands light or dark
  useEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => { document.documentElement.dataset.theme = s.theme === "auto" ? (system.matches ? "dark" : "light") : s.theme; };
    apply(); system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [s.theme]);
  const { data: inbox = [] } = useApi<unknown[]>("/api/inbox?status=new", !!s.token);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "k") { e.preventDefault(); s.set({ paletteOpen: !s.paletteOpen }); }
      else if (e.key === "j") { e.preventDefault(); s.set({ chatOpen: !s.chatOpen }); }
      else if (e.key === "b") { e.preventDefault(); toggleNav(); }
      else if (/^[1-7]$/.test(e.key)) { e.preventDefault(); s.set({ section: NAV[Number(e.key) - 1]!.id }); }
    };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  });
  if (!s.token) return <Settings />;

  const online = s.runners.filter((r) => r.online);
  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => s.set({ chatWidth: Math.min(800, Math.max(300, window.innerWidth - ev.clientX)) });
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  };
  const View = { today: Today, inbox: Inbox, calendar: Calendar, notes: Notes, workspaces: Workspaces, chats: Today, tasks: Tasks, settings: SettingsPage }[s.section];
  return (
    <div className="shell" style={{ gridTemplateColumns: `${collapsed ? 52 : 200}px 1fr ${s.chatOpen ? `6px ${s.chatWidth}px` : "0px 0px"}`, "--chatw": s.chatOpen ? `${s.chatWidth + 6}px` : "0px" } as React.CSSProperties}>
      <aside>
        <div className="brand">{!collapsed && <span className="grow">Personal OS</span>}
          <button title={(collapsed ? "Развернуть" : "Свернуть") + " панель (⌘B)"} onClick={toggleNav}>{collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}</button></div>
        <button className="ghost" onClick={() => s.set({ paletteOpen: true })}>{collapsed ? "⌘K" : "Search ⌘K"}</button>
        {NAV.map((n, i) => (
          <div key={n.id} className={"navitem " + (s.section === n.id ? "on" : "")} title={`⌘${i + 1}`} onClick={() => s.set({ section: n.id })}>
            <span className="navico">{n.icon}</span>{!collapsed && <span className="grow">{n.label}</span>}{!collapsed && n.id === "inbox" && inbox.length > 0 && <span className="badge">{inbox.length}</span>}
          </div>
        ))}
        {!s.chatOpen && <div className="navitem" onClick={() => s.set({ chatOpen: true })}><span><MessageSquare /></span>{!collapsed && <span>AI chat ⌘J</span>}</div>}
        <div className="grow" />
        <div className={"navitem " + (s.section === "settings" ? "on" : "")} onClick={() => s.set({ section: "settings" })}><span className="navico"><SettingsIcon /></span>{!collapsed && <span>Настройки</span>}</div>
        <SidebarInfo collapsed={collapsed} />
        {!collapsed && <div className="status">
          <span className={"dot " + (s.connected ? "ok" : "bad")} /> {s.connected ? "server connected" : "server offline"}<br />
          <span className={"dot " + (online.length ? "ok" : "bad")} /> {online.length ? `runner: ${online.map((r) => r.name).join(", ")}` : "no runner online"}
        </div>}
      </aside>
      <main><View /></main>
      {s.chatOpen && <><div className="resizer" onMouseDown={startResize} /><ChatPanel /></>}
      {s.paletteOpen && <Palette />}
      <TaskDetail />
    </div>
  );
}
