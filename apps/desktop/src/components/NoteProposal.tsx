import { NoteEditOp } from "@pos/contracts";
import { Check, FilePenLine, Undo2, X } from "lucide-react";
import { useState } from "react";
import { useStore } from "../store";

const BLOCK = /```note\n([\s\S]*?)(```|$)/g;
export const withoutNoteEdits = (s: string) => s.replace(BLOCK, "\n");

export interface Proposal { noteId: string; ops: NoteEditOp[] }
/** Finished ```note blocks of an answer; lines that are not valid operations make the whole block unusable. */
export function noteProposals(content: string): Proposal[] {
  return [...content.matchAll(BLOCK)].flatMap((m) => {
    if (m[2] !== "```") return [];
    try {
      const [head, ...lines] = m[1]!.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
      const noteId = (head as { note?: unknown }).note, ops = lines.map((l) => NoteEditOp.parse(l));
      return typeof noteId === "string" && ops.length ? [{ noteId, ops }] : [];
    } catch { return []; }
  });
}

/** null when a fragment to replace is not there exactly once, e.g. the note was edited since. */
export function applyEdits(body: string, ops: NoteEditOp[]): string | null {
  let out = body.replace(/\r\n?/g, "\n");
  for (const op of ops) {
    if (op.op === "rewrite") out = op.text;
    else if (op.op === "append") out = [out.trimEnd(), op.text].filter(Boolean).join("\n\n");
    else {
      const parts = out.split(op.find);
      if (parts.length !== 2) return null;
      out = parts.join(op.text);
    }
  }
  return out;
}

export function NoteProposal({ proposal, id }: { proposal: Proposal; id: string }) {
  const openNote = useStore((s) => s.openNote);
  const key = "pos.noteedit." + id;
  const [decision, setDecision] = useState(() => localStorage.getItem(key));
  const [before, setBefore] = useState<string | null>(null), [stale, setStale] = useState(false);
  const decide = (d: string | null) => { if (d) localStorage.setItem(key, d); else localStorage.removeItem(key); setDecision(d); };
  const here = openNote?.id === proposal.noteId ? openNote : null;
  const accept = () => {
    const old = here!.body(), next = applyEdits(old, proposal.ops);
    if (next === null) return setStale(true);
    here!.set(next); setBefore(old); decide("accepted");
  };
  return (
    <div className="proposal">
      <div className="phead"><FilePenLine /> Правка заметки</div>
      <div className="pdiff">
        {proposal.ops.map((op, i) => <div key={i}>
          {op.op === "replace" && <pre className="del">{op.find}</pre>}
          {op.op === "rewrite" && <div className="muted">Заметка целиком:</div>}
          {op.text && <pre className="ins">{op.text}</pre>}
        </div>)}
      </div>
      <div className="pfoot">
        {decision === "accepted" ? <><span className="muted"><Check /> Принято</span>{here && before !== null && <button onClick={() => { here.set(before); setBefore(null); setStale(false); decide(null); }}><Undo2 /> Отменить</button>}</>
          : decision === "rejected" ? <><span className="muted"><X /> Отклонено</span><button onClick={() => decide(null)}>Вернуть</button></>
          : here ? <><button className="yes" onClick={accept}><Check /> Принять</button><button onClick={() => decide("rejected")}><X /> Отклонить</button></>
          : <span className="muted">Открой эту заметку, чтобы принять правку</span>}
        {stale && <span className="muted">Заметка уже изменилась: этот фрагмент в ней не найден.</span>}
      </div>
    </div>
  );
}
