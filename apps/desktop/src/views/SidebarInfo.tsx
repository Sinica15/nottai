import type { Activity } from "@pos/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Image as ImageIcon, Loader, MessageSquare, Video } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useLocalJobs } from "../lib/activity";

type Constraint = { id: string; label: string; used_ratio: number | null; window_seconds: number | null; resets_at: string | null };
type Snapshot = { subject: { harness: string; plan_label: string | null }; constraints: Constraint[]; observed_at: string };

const HARNESS: Record<string, string> = { claude: "Claude", codex: "Codex" };
const WINDOWS: [number, string][] = [[18000, "5 ч"], [604800, "7 дн"]];

/** One row per harness. Each window (5 h, 7 days) comes from the freshest snapshot that reports it: snapshots from different sources carry different windows. */
export function pickQuota(snaps: Snapshot[]) {
  const harnesses = [...new Set(snaps.map((s) => s.subject.harness))];
  return harnesses.map((h) => {
    const mine = snaps.filter((s) => s.subject.harness === h).sort((x, y) => (y.observed_at > x.observed_at ? 1 : -1));
    const bars = WINDOWS.flatMap(([sec, label]) => {
      for (const s of mine) { const c = s.constraints.find((c) => c.window_seconds === sec && c.used_ratio != null); if (c) return [{ label, c }]; }
      return [];
    });
    return { harness: h, plan: mine.find((s) => s.subject.plan_label)?.subject.plan_label ?? null, bars };
  }).filter((q) => q.bars.length);
}

const resetText = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso), sameDay = d.toDateString() === new Date().toDateString();
  return "сбросится " + (sameDay ? d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
};
const ICON = { chat: MessageSquare, text: FileText, image: ImageIcon, video: Video } as const;
const mmss = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${s} с`; };

/** Bottom-left of the sidebar: long jobs running right now, and what is left of the subscription limits the engine reports. */
export function SidebarInfo({ collapsed }: { collapsed: boolean }) {
  const qc = useQueryClient();
  const { data: server = [] } = useQuery({ queryKey: ["activity"], queryFn: () => api.get<Activity[]>("/api/activity"), refetchInterval: 3000, retry: false });
  const local = useLocalJobs((s) => s.jobs);
  const { data: quota } = useQuery({ queryKey: ["engine-quota"], queryFn: () => api.get<{ snapshots: Snapshot[] }>("/api/engine/quota"), refetchInterval: 120_000, retry: false, staleTime: 60_000 });
  const jobs = [...server, ...local];
  const [, tick] = useState(0);
  useEffect(() => { if (!jobs.length) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [jobs.length]);
  // a job finishing has spent some allowance: look at the limits again shortly after
  const was = useRef(0);
  useEffect(() => { if (jobs.length < was.current) { const t = setTimeout(() => qc.invalidateQueries({ queryKey: ["engine-quota"] }), 4000); was.current = jobs.length; return () => clearTimeout(t); } was.current = jobs.length; }, [jobs.length]);

  const q = quota?.snapshots ? pickQuota(quota.snapshots) : [];
  if (collapsed) return jobs.length ? <div className="navitem" title={jobs.map((j) => j.title).join("\n")}><span className="navico"><Loader className="spin" /></span></div> : null;
  if (!jobs.length && !q.length) return null;
  return (
    <div className="sbinfo">
      {jobs.map((j) => { const I = ICON[j.kind]; return (
        <div key={j.id} className="job" title={j.title}><Loader className="spin" /><I className="jk" /><span className="jt">{j.title}</span><span className="jm">{mmss(Date.now() - j.startedAt)}</span></div>); })}
      {q.length > 0 && <div className="quota">
        {q.map((e) => <div key={e.harness} className="qrow">
          <div className="qname">{HARNESS[e.harness] ?? e.harness}{e.plan ? <span className="muted"> · {e.plan}</span> : null}</div>
          {e.bars.map((b) => { const pct = Math.min(100, Math.round(b.c.used_ratio! * 100)); return (
            <div key={b.label} className="qbar" title={`${HARNESS[e.harness] ?? e.harness}, окно ${b.label}: использовано ${pct}%, ${resetText(b.c.resets_at)}`}>
              <span className="ql">{b.label}</span><div className="qtrack"><i className={pct >= 85 ? "hi" : pct >= 60 ? "mid" : ""} style={{ width: pct + "%" }} /></div><span className="qp">{pct}%</span>
            </div>); })}
        </div>)}
      </div>}
    </div>
  );
}
