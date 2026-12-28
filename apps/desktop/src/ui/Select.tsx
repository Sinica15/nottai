import { ChevronDown } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Muted palette: each tone is a soft tint over the page background, so it works in light and dark themes. */
export type Tone = "sky" | "mint" | "amber" | "rose" | "lilac" | "sand" | "slate";
export type Opt<V extends string | number | null = string> = { value: V; label: string; icon?: ReactNode; tone?: Tone; hint?: string };

/** A small coloured pill; also used on its own where a value is only displayed (e.g. a tile's status). */
export function Badge({ opt, label, compact = false }: { opt?: Opt<any>; label?: string; compact?: boolean }) {
  if (!opt) return null;
  return <span className={"pill" + (opt.tone ? " tone-" + opt.tone : "")} title={opt.hint}>{opt.icon && <i className="bicon">{opt.icon}</i>}{compact ? null : (label ?? opt.label)}</span>;
}

/**
 * Replacement for the native <select> for stable value sets (status, kind, priority, interest…).
 * Opens on hover (and on click / Enter for touch and keyboard), closes when the pointer leaves or on Esc.
 *  - `value` null/"" selects the option with that value (use one as the "none" entry).
 *  - `action` makes it a one-shot menu: the button always shows `placeholder` and picking does not stay selected.
 */
export function Select<V extends string | number | null>({ value, options, onChange, placeholder, title, action = false }: {
  value: V; options: Opt<V>[]; onChange: (v: V) => void; placeholder?: string; title?: string; action?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ left: number; top: number; minWidth: number; up: boolean } | null>(null);
  const root = useRef<HTMLSpanElement>(null), btn = useRef<HTMLButtonElement>(null), timer = useRef<number>(0);
  const current = action ? undefined : options.find((o) => o.value === value);
  const show = () => { window.clearTimeout(timer.current); setOpen(true); };
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 140); };
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < options.length * 32 + 20 && r.top > window.innerHeight - r.bottom;
    setBox({ left: Math.min(r.left, window.innerWidth - 190), top: up ? r.top : r.bottom, minWidth: r.width, up });
  }, [open, options.length]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);
  const choose = (v: V) => { setOpen(false); if (action || v !== value) onChange(v); };
  return (
    <span ref={root} className="sel" onMouseEnter={show} onMouseLeave={hide}>
      <button ref={btn} type="button" title={title} aria-haspopup="listbox" aria-expanded={open}
        className={"selbtn" + (current?.tone ? " tone-" + current.tone : "")}
        onClick={() => (open ? setOpen(false) : show())}>
        {current?.icon && <i className="bicon">{current.icon}</i>}
        <span className="sellabel">{current?.label ?? placeholder ?? ""}</span><ChevronDown className="selcaret" />
      </button>
      {open && box && (
        <div className="selmenu" role="listbox" style={{ left: box.left, top: box.top, minWidth: box.minWidth, transform: box.up ? "translateY(-100%)" : undefined }}>
          {options.map((o) => (
            <div key={String(o.value)} role="option" aria-selected={!action && o.value === value} tabIndex={0}
              className={"selopt" + (o.tone ? " tone-" + o.tone : "") + (!action && o.value === value ? " cur" : "")}
              title={o.hint} onClick={() => choose(o.value)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(o.value); } }}>
              <i className="bicon">{o.icon}</i><span>{o.label}</span>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
