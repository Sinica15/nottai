import { useEffect, useRef } from "react";

/**
 * Saves edits as they happen: `draft` is what the user sees, `saved` is what the server has.
 * Changed fields are sent after `delay` ms of quiet, and anything still pending is flushed when the
 * component unmounts (✕, backdrop click, Esc, switching section) — closing must never lose typing.
 */
export function useAutosave<T extends object>(draft: T | null, saved: T | undefined, save: (changes: Partial<T>) => unknown, delay = 600) {
  const diff: Partial<T> = {};
  if (draft && saved) for (const k of Object.keys(draft) as (keyof T)[]) if (draft[k] !== saved[k]) diff[k] = draft[k];
  const pending = Object.keys(diff).length ? diff : null;
  const latest = useRef(pending), saver = useRef(save);
  latest.current = pending; saver.current = save;
  const key = JSON.stringify(pending);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => void saver.current(pending!), delay);
    return () => clearTimeout(t);
  }, [key, delay]);
  useEffect(() => () => { if (latest.current) void saver.current(latest.current); }, []);
}
