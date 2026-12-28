import type { AgentId, ContextPreview } from "@pos/contracts";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { api, refresh } from "../api";
import { useStore } from "../store";
import { ArrowRight, CircleCheck, CircleX, Hourglass, Plus, ShieldQuestion, X } from "lucide-react";

const AGENTS: { id: AgentId; label: string }[] = [{ id: "claude-code", label: "Claude Code" }, { id: "mock", label: "Mock (not an AI)" }];

export function ChatPanel() {
  const s = useStore();
  const [agent, setAgent] = useState<AgentId>("claude-code");
  const [text, setText] = useState("");
  const [raw, setRaw] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<ContextPreview | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!s.focusMessageId) bottom.current?.scrollIntoView({ block: "end" }); }, [s.messages.length, s.messages.at(-1)?.content.length]);
  useEffect(() => {
    if (!s.focusMessageId) return;
    const el = document.getElementById("msg-" + s.focusMessageId);
    if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); setTimeout(() => { el.classList.remove("flash"); s.set({ focusMessageId: null }); }, 1800); }
  }, [s.focusMessageId, s.messages.length]);

  const active = s.conversations.find((c) => c.id === s.activeId);
  const online = s.runners.filter((r) => r.online);
  const agentReady = online.some((r) => r.agents.includes(agent));
  const busy = !!s.activeRunId;
  const submit = () => { const t = text.trim(); if (!t || busy) return; setText(""); void s.send(t, agent); };

  // Map a DOM text selection inside an assistant message to offsets in the RAW message text.
  const onMouseUp = () => {
    const sel = window.getSelection(); const str = sel?.toString() ?? "";
    if (!sel || sel.isCollapsed || !str.trim()) { return; }
    let node: Node | null = sel.anchorNode; let mid: string | null = null;
    while (node && !mid) { if (node instanceof HTMLElement && node.dataset.mid) mid = node.dataset.mid; node = node.parentNode; }
    const m = s.messages.find((x) => x.id === mid);
    if (!m || m.role !== "assistant") return;
    const start = m.content.indexOf(str.trim());
    if (start < 0) { setHint("Can't map this selection to the raw text (markdown formatting). Switch that message to “raw” and select again."); s.set({ quote: null }); return; }
    setHint(null);
    s.set({ quote: { messageId: m.id, conversationId: m.conversationId, start, end: start + str.trim().length, text: str.trim() } });
  };
  /** The selected passage of an answer becomes a Knowledge note (it used to be dropped on the canvas). */
  const addQuote = async () => {
    if (!s.quote) return;
    const text = s.quote.text, first = text.split("\n").find((l) => l.trim()) ?? text;
    await api.post("/api/notes", { kind: "note", title: first.replace(/^[#>*\-\s]+/, "").slice(0, 80) || "Из чата", body: text, source: "chat-quote" });
    s.set({ quote: null }); refresh(); setHint("Сохранено в Knowledge.");
  };
  const showPreview = async () => setPreview(await api.post<ContextPreview>("/api/context/preview", { refs: s.contextRefs, mode: s.contextMode, workspaceId: null }));

  return (
    <div className="chatpanel" onMouseUp={onMouseUp}>
      <div className="chead">
        <select className="grow" value={s.activeId ?? ""} onChange={(e) => e.target.value && s.select(e.target.value)}>
          <option value="">Select chat…</option>{s.conversations.map((c) => <option key={c.id} value={c.id}>{c.title} · {new Date(c.updatedAt).toLocaleDateString()}</option>)}
        </select>
        <button onClick={() => s.newChat(agent)}><Plus /></button>
        <button className="ghost" onClick={() => s.set({ chatOpen: false })}><X /></button>
      </div>
      {s.approvals.map((a) => (
        <div key={a.id} className="approval">
          <b><ShieldQuestion className="inl" /> {a.toolName}</b> wants to run<pre>{JSON.stringify(a.input, null, 2).slice(0, 500)}</pre>
          <button onClick={() => s.decide(a.id, "approved")}>Approve</button> <button className="ghost" onClick={() => s.decide(a.id, "denied")}>Deny</button>
        </div>
      ))}
      {!active ? <div className="center muted">Select or create a chat</div> : (<>
        <div className="messages">
          {s.messages.map((m) => (
            <div key={m.id} id={"msg-" + m.id} className={"msg " + m.role}>
              <div className="who">{m.role === "user" ? "You" : (m.agent ?? "assistant")}{m.status === "streaming" && " …"}{m.status === "cancelled" && " (stopped)"}
                {m.role === "assistant" && <button className="mini" onClick={() => setRaw({ ...raw, [m.id]: !raw[m.id] })}>{raw[m.id] ? "md" : "raw"}</button>}</div>
              {m.toolCalls.map((t) => (
                <details key={t.id} className={"tool " + (t.isError ? "err" : "")}><summary>{t.status === "running" ? <Hourglass className="inl" /> : t.isError ? <CircleX className="inl" /> : <CircleCheck className="inl" />} {t.name}</summary><pre>{JSON.stringify(t.input, null, 2)}{t.output ? "\n→ " + t.output : ""}</pre></details>
              ))}
              <div className="body" data-mid={m.id}>{m.role === "assistant" && !raw[m.id] ? <Markdown>{m.content}</Markdown> : <div className="pre">{m.content}</div>}</div>
            </div>
          ))}
          <div ref={bottom} />
        </div>
        {s.quote && <div className="quotebar">“{s.quote.text.slice(0, 60)}…” <button onClick={addQuote}><ArrowRight /> В Knowledge</button></div>}
        {hint && <div className="warn">{hint}</div>}
        {s.error && <div className="error">{s.error}</div>}
        {!agentReady && <div className="warn">No online runner provides “{agent}”. Start the runner (see README).</div>}
        <div className="ctxbar">
          <span>Context: {s.contextRefs.length ? `${s.contextRefs.length} selected` : "none"}</span>
          <select value={s.contextMode} onChange={(e) => s.set({ contextMode: e.target.value as any })}><option value="selected">selected only</option><option value="workspace">workspace</option><option value="related">related knowledge</option><option value="global">global search</option></select>
          <button className="mini" onClick={showPreview}>preview</button>{s.contextRefs.length > 0 && <button className="mini" onClick={() => s.set({ contextRefs: [] })}>clear</button>}
        </div>
        <div className="composer">
          <select value={agent} onChange={(e) => setAgent(e.target.value as AgentId)}>{AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
          <textarea value={text} placeholder="Message…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }} />
          {busy ? <button onClick={() => s.cancel()}>Stop</button> : <button onClick={submit}>Send</button>}
        </div>
      </>)}
      {preview && (
        <div className="modal" onClick={() => setPreview(null)}><div className="modalbox" onClick={(e) => e.stopPropagation()}>
          <h3>What the agent will see</h3>
          {preview.items.map((i) => <div key={i.type + i.id}><CircleCheck className="inl" /> {i.type}: {i.title} <span className="muted">({i.chars} chars)</span></div>)}
          {preview.excluded.map((i) => <div key={i.type + i.id} className="bad"><CircleX className="inl" /> {i.type}: {i.title} — {i.reason}</div>)}
          {!preview.items.length && <p className="muted">Nothing — only your message is sent.</p>}
          <pre className="pre">{preview.text.slice(0, 3000)}</pre><button onClick={() => setPreview(null)}>Close</button>
        </div></div>
      )}
    </div>
  );
}
