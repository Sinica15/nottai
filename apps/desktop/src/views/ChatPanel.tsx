import type { AgentId, ContextPreview } from "@pos/contracts";
import { useEffect, useRef, useState } from "react";
import { NoteProposal, noteProposals, withoutNoteEdits } from "../components/NoteProposal";
import { RichMarkdown } from "../components/RichMarkdown";
import { api } from "../api";
import { ChatPicker } from "./ChatPicker";
import { currentProject, QUOTE_TYPE, useStore } from "../store";
import { ArrowUp, FilePlus2, Check, CircleCheck, CircleX, Copy, Globe, Plus, ShieldQuestion, SlidersHorizontal, Square, StickyNote, X } from "lucide-react";

/** "claudexor:<harness>" = the engine on the user's own subscription. */
export const AGENTS = [{ id: "claudexor:claude", label: "Claude (подписка)" }, { id: "claudexor:codex", label: "Codex (подписка)" }, { id: "claude-code", label: "Claude Code (runner)" }, { id: "mock", label: "Mock (not an AI)" }];
export const parseAgent = (v: string) => { const [agent, harness] = v.split(":") as [AgentId, string | undefined]; return { agent, harness }; };

/** Board operations are applied on the board, not read in the chat: the answer keeps its words, the count goes under it. */
const OPS = /```canvas\n([\s\S]*?)(```|$)/g;
const words = (s: string) => withoutNoteEdits(s.replace(OPS, "\n"));
const opCount = (s: string) => [...s.matchAll(OPS)].reduce((n, m) => n + m[1]!.split("\n").filter((l) => /"op"\s*:\s*"(node|ref)"/.test(l)).length, 0);

export function ChatPanel() {
  const s = useStore();
  const [choice, setChoice] = useState(() => localStorage.getItem("pos.agent") ?? "claudexor:claude");
  const { agent, harness } = parseAgent(choice);
  const setAgent = (v: string) => { setChoice(v); localStorage.setItem("pos.agent", v); };
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<string | null>(null), [options, setOptions] = useState(false);
  const [preview, setPreview] = useState<ContextPreview | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!s.focusMessageId) bottom.current?.scrollIntoView({ block: "end" }); }, [s.messages.length, s.messages.at(-1)?.content.length]);
  useEffect(() => {
    if (!s.focusMessageId) return;
    const el = document.getElementById("msg-" + s.focusMessageId);
    if (el) { el.scrollIntoView({ block: "center" }); el.classList.add("flash"); setTimeout(() => { el.classList.remove("flash"); s.set({ focusMessageId: null }); }, 1800); }
  }, [s.focusMessageId, s.messages.length]);

  const [pop, setPop] = useState<{ left: number; top: number } | null>(null);
  const project = currentProject(s);
  const online = s.runners.filter((r) => r.online);
  const agentReady = agent === "claudexor" || online.some((r) => r.agents.includes(agent));
  const busy = !!s.activeRunId;
  const submit = () => { const t = text.trim(); if (!t || busy) return; setText(""); void s.send(t, agent, harness); };

  /** The message an element of the list belongs to. */
  const messageAt = (node: Node | null) => {
    for (; node; node = node.parentNode) if (node instanceof HTMLElement && node.dataset.mid) return s.messages.find((m) => m.id === (node as HTMLElement).dataset.mid);
    return undefined;
  };
  const onMouseUp = () => {
    const sel = window.getSelection(), str = sel?.toString().trim() ?? "";
    const m = sel && !sel.isCollapsed && str ? messageAt(sel.anchorNode) : undefined;
    if (m?.role !== "assistant") { if (s.quote) s.set({ quote: null }); return; }
    const box = sel!.getRangeAt(0).getBoundingClientRect();
    setPop({ left: Math.min(Math.max(box.left + box.width / 2, 80), window.innerWidth - 80), top: Math.max(box.top - 38, 8) });
    const start = Math.max(0, m.content.indexOf(str));
    setHint(null);
    s.set({ quote: { messageId: m.id, conversationId: m.conversationId, start, end: start + str.length, text: str } });
  };
  /** Dragged text remembers the message it came from, so the sticker can lead back to it. */
  const onDragStart = (e: React.DragEvent) => {
    const m = messageAt(e.target as Node);
    if (m) e.dataTransfer.setData(QUOTE_TYPE, JSON.stringify({ conversationId: m.conversationId, messageId: m.id }));
  };
  const studio = !!s.studioDocId;
  const toNote = () => {
    if (!s.quote || !s.openNote) return;
    s.openNote.add(s.quote.text); window.getSelection()?.removeAllRanges(); s.set({ quote: null });
  };
  /** Chat → canvas: the selected passage becomes a card that remembers which message it came from. */
  const toBoard = async () => {
    if (!s.quote || !s.studioDocId) return;
    await api.post(`/api/studio/${s.studioDocId}/operations`, { ops: [{ op: "node", text: s.quote.text.slice(0, 2000), kind: "interpretation", source: { conversationId: s.quote.conversationId, messageId: s.quote.messageId } }] });
    s.set({ quote: null }); setHint("Добавлено на доску.");
  };
  const showPreview = async () => setPreview(await api.post<ContextPreview>("/api/context/preview", { refs: s.contextRefs, mode: s.contextMode, workspaceId: null }));

  return (
    <div className="chatpanel">
      <div className="chead">
        <ChatPicker />
        <button className="icon" title="Новый чат" onClick={() => s.newChat()}><Plus /></button>
        <button className="icon" title="Скрыть чат" onClick={() => s.set({ chatOpen: false })}><X /></button>
      </div>
      {s.approvals.map((a) => (
        <div key={a.id} className="approval">
          <b><ShieldQuestion className="inl" /> {a.toolName}</b> wants to run<pre>{JSON.stringify(a.input, null, 2).slice(0, 500)}</pre>
          <button onClick={() => s.decide(a.id, "approved")}>Approve</button> <button className="ghost" onClick={() => s.decide(a.id, "denied")}>Deny</button>
        </div>
      ))}
      <>
        <div className="messages" onScroll={() => pop && setPop(null)} onMouseUp={onMouseUp} onDragStart={onDragStart}>
          <div className="thread">
            {!s.messages.length && !s.activeId && <div className="blank muted">{project ? "Новый чат этого проекта" : "Новый чат"}</div>}
            {s.messages.map((m) => {
              const ops = m.role === "assistant" ? opCount(m.content) : 0, running = m.toolCalls.some((t) => t.status === "running");
              return (
                <div key={m.id} id={"msg-" + m.id} className={"msg " + m.role} data-mid={m.id}>
                  {m.toolCalls.length > 0 && <details className="steps">
                    <summary><Globe className={running ? "pulse" : ""} /> {running ? m.toolCalls.at(-1)!.name : `Что делал: ${m.toolCalls.length}`}</summary>
                    {m.toolCalls.map((t) => <div key={t.id} className={t.isError ? "err" : ""} title={t.output ?? ""}>{t.name}</div>)}
                  </details>}
                  <div className="body">{m.role === "assistant" ? <RichMarkdown>{words(m.content)}</RichMarkdown> : <div className="pre">{m.content}</div>}</div>
                  {m.role === "assistant" && noteProposals(m.content).map((p, i) => <NoteProposal key={i} id={`${m.id}.${i}`} proposal={p} />)}
                  {m.status === "streaming" && !running && <div className="typing"><b /><b /><b /></div>}
                  {m.status === "cancelled" && <div className="muted">Остановлено</div>}
                  {m.role === "assistant" && m.status !== "streaming" && <div className="after">
                    {ops > 0 && <span className="chip"><StickyNote /> на доске: {ops}</span>}
                    <button className="icon quiet" title="Копировать ответ" onClick={() => { void navigator.clipboard.writeText(words(m.content).trim()); setCopied(m.id); setTimeout(() => setCopied(null), 1500); }}>{copied === m.id ? <Check /> : <Copy />}</button>
                  </div>}
                </div>
              );
            })}
            <div ref={bottom} />
          </div>
        </div>
        {s.quote && pop && (studio || s.openNote) && <div className="selpop" style={pop} onMouseDown={(e) => e.preventDefault()}>
          {studio ? <button onClick={() => void toBoard()}><StickyNote /> На доску</button> : <button onClick={toNote}><FilePlus2 /> В заметку</button>}
        </div>}
        {hint && <div className="warn">{hint}</div>}
        {s.error && <div className="error">{s.error}</div>}
        {!agentReady && <div className="warn">Нет запущенного runner для «{agent}» (см. README).</div>}
        <div className="composer">
          {(options || s.contextRefs.length > 0) && <div className="copts">
            <span>Контекст: {s.contextRefs.length || "нет"}</span>
            <select value={s.contextMode} onChange={(e) => s.set({ contextMode: e.target.value as any })}><option value="selected">только выбранное</option><option value="workspace">проект</option><option value="related">связанные заметки</option><option value="global">поиск по всему</option></select>
            <button className="mini" onClick={showPreview}>что увидит AI</button>{s.contextRefs.length > 0 && <button className="mini" onClick={() => s.set({ contextRefs: [] })}>убрать</button>}
          </div>}
          {s.openNote && <div className="seen muted">{s.openNote.sensitive ? "Заметка чувствительная — AI её не видит" : `AI видит открытую заметку «${s.openNote.title}»`}</div>}
          <textarea rows={2} value={text} placeholder={studio ? "Спроси или попроси найти — выдели кусок ответа и перетащи на доску" : "Напиши сообщение…"} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }} />
          <div className="cbar">
            <button className="icon" title="Контекст" onClick={() => setOptions(!options)}><SlidersHorizontal /></button>
            {studio && <select value={s.studioMode} title="Что AI можно делать с доской" onChange={(e) => s.set({ studioMode: e.target.value as typeof s.studioMode })}>
              <option value="discuss">Только обсуждать</option><option value="suggest">Предлагать на доску</option><option value="edit">Писать на доску</option></select>}
            {studio && s.studioSelection.length > 0 && <span className="muted">выделено: {s.studioSelection.length}</span>}
            <div className="grow" />
            <select value={choice} onChange={(e) => setAgent(e.target.value)}>{AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select>
            {busy ? <button className="send" title="Остановить" onClick={() => s.cancel()}><Square /></button> : <button className="send" title="Отправить" disabled={!text.trim()} onClick={submit}><ArrowUp /></button>}
          </div>
        </div>
      </>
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
