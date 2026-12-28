import { useState } from "react";
import { api, refresh, useApi } from "../api";
import { ChevronDown, ChevronRight, File } from "lucide-react";

type Entry = { name: string; path: string; dir: boolean; size: number };
type GitStatus = { repo: boolean; branch: string | null; files: { status: string; path: string }[] };
type FileRes = { path: string; size: number; binary: boolean; tooLarge: boolean; content: string };
type ExecRes = { command: string; exitCode: number; output: string; truncated: boolean; timedOut: boolean };

/** Phase 7 panel: file tree, preview, git status/diff/commit, one-shot terminal. Needs a bound directory under WORKSPACES_ROOT. */
export function WorkspaceFiles({ id }: { id: string }) {
  const base = `/api/workspaces/${id}`;
  const probe = useApi<Entry[]>(`${base}/fs/tree`);
  const [open, setOpen] = useState<string | null>(null);
  const [diffOf, setDiffOf] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const git = useApi<GitStatus>(`${base}/git/status`, !probe.isError);
  const log = useApi<{ hash: string; subject: string; author: string; at: number }[]>(`${base}/git/log`, !!git.data?.repo);
  if (probe.isError) return <p className="muted">Files unavailable: {(probe.error as Error).message}</p>;
  return (
    <div className="devpanel">
      <div className="devcols">
        <div className="tree"><Tree base={base} path="" onOpen={(p) => { setOpen(p); setDiffOf(null); }} /></div>
        <div className="viewer">
          {diffOf !== null ? <Diff base={base} path={diffOf} /> : open ? <Preview base={base} path={open} /> : <p className="muted">Pick a file or a changed file below.</p>}
        </div>
      </div>
      <h4>Git {git.data?.branch && <small>{git.data.branch}</small>}</h4>
      {git.data && !git.data.repo && <button className="ghost" onClick={async () => { await api.post(`${base}/git/init`); refresh(); }}>git init</button>}
      {git.data?.repo && <>
        {git.data.files.length === 0 && <p className="muted">Clean working tree.</p>}
        {git.data.files.map((f) => <div key={f.path} className="task link" onClick={() => { setDiffOf(f.path); setOpen(null); }}><code>{f.status}</code> {f.path}</div>)}
        {git.data.files.length > 0 && <div className="row"><input className="grow" value={msg} placeholder="Commit message (stages everything)" onChange={(e) => setMsg(e.target.value)} />
          <button onClick={async () => { if (!msg.trim()) return; try { await api.post(`${base}/git/commit`, { message: msg.trim() }); setMsg(""); } catch (e) { alert((e as Error).message); } refresh(); }}>Commit</button></div>}
        {log.data?.slice(0, 8).map((c) => <div key={c.hash} className="meta"><code>{c.hash}</code> {c.subject} — {c.author}, {new Date(c.at).toLocaleDateString()}</div>)}
      </>}
      <Terminal base={base} />
    </div>
  );
}

function Tree({ base, path, onOpen }: { base: string; path: string; onOpen: (p: string) => void }) {
  const { data = [] } = useApi<Entry[]>(`${base}/fs/tree?path=${encodeURIComponent(path)}`);
  return <>{data.map((e) => <Node key={e.path} base={base} e={e} onOpen={onOpen} />)}</>;
}
function Node({ base, e, onOpen }: { base: string; e: Entry; onOpen: (p: string) => void }) {
  const [exp, setExp] = useState(false);
  return (
    <div className="tnode">
      <div className="tname" onClick={() => (e.dir ? setExp(!exp) : onOpen(e.path))}>{e.dir ? (exp ? <ChevronDown className="inl" /> : <ChevronRight className="inl" />) : <File className="inl" />} {e.name}</div>
      {exp && <div className="tchild"><Tree base={base} path={e.path} onOpen={onOpen} /></div>}
    </div>
  );
}
function Preview({ base, path }: { base: string; path: string }) {
  const { data } = useApi<FileRes>(`${base}/fs/file?path=${encodeURIComponent(path)}`);
  if (!data) return null;
  return <><div className="meta">{path} · {data.size} B</div>
    {data.binary ? <p className="muted">Binary file — no preview.</p> : data.tooLarge ? <p className="muted">Larger than 512 KB — no preview.</p> : <pre className="code">{data.content}</pre>}</>;
}
function Diff({ base, path }: { base: string; path: string }) {
  const { data } = useApi<{ diff: string }>(`${base}/git/diff?path=${encodeURIComponent(path)}`);
  if (!data) return null;
  return <><div className="meta">diff: {path}</div>
    <pre className="code">{data.diff.split("\n").map((l, i) => <div key={i} className={l.startsWith("+") && !l.startsWith("+++") ? "dadd" : l.startsWith("-") && !l.startsWith("---") ? "ddel" : l.startsWith("@@") ? "dhunk" : ""}>{l || " "}</div>)}</pre></>;
}
function Terminal({ base }: { base: string }) {
  const [cmd, setCmd] = useState(""), [hist, setHist] = useState<ExecRes[]>([]), [busy, setBusy] = useState(false);
  const run = async () => {
    if (!cmd.trim() || busy) return; setBusy(true);
    try { const r = await api.post<ExecRes>(`${base}/exec`, { command: cmd }); setHist((h) => [...h, r]); setCmd(""); refresh(); }
    catch (e) { setHist((h) => [...h, { command: cmd, exitCode: -1, output: (e as Error).message, truncated: false, timedOut: false }]); }
    setBusy(false);
  };
  return (
    <>
      <h4>Terminal <small>one-shot commands in the workspace folder, 30 s limit — not an interactive shell</small></h4>
      <pre className="code term">{hist.map((h, i) => <div key={i}><b>$ {h.command}</b>{"\n"}{h.output}{h.timedOut ? "\n[timed out]" : h.truncated ? "\n[output truncated]" : ""}{h.exitCode ? `\n[exit ${h.exitCode}]` : ""}</div>)}</pre>
      <div className="row"><input className="grow mono" value={cmd} disabled={busy} placeholder="ls -la" onChange={(e) => setCmd(e.target.value)} onKeyDown={(e) => e.key === "Enter" && run()} /><button onClick={run} disabled={busy}>Run</button></div>
    </>
  );
}
