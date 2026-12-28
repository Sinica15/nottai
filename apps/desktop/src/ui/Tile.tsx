import type { ReactNode } from "react";
import { Check } from "lucide-react";

/**
 * A Keep-style card with a round check on its corner. While anything is selected
 * (`selecting`), a plain click selects instead of opening; ⌘/Shift-click always selects.
 */
export function Tile({ selected, selecting, onOpen, onSelect, children }: {
  selected: boolean; selecting: boolean; onOpen: () => void; onSelect: (range: boolean) => void; children: ReactNode;
}) {
  return (
    <div className={"kcard" + (selected ? " sel" : "")} tabIndex={0}
      onClick={(e) => (selecting || e.metaKey || e.shiftKey ? onSelect(e.shiftKey) : onOpen())}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}>
      <button className="kcheck" aria-label={selected ? "Снять выделение" : "Выделить"} aria-pressed={selected}
        onClick={(e) => { e.stopPropagation(); onSelect(e.shiftKey); }}><Check /></button>
      {children}
    </div>
  );
}

/** Small pill; clickable when `onClick` is given and never fires while the board is in selection mode. */
export function Chip({ children, onClick, on = false, selecting = false, title }: { children: ReactNode; onClick?: () => void; on?: boolean; selecting?: boolean; title?: string }) {
  return <span title={title} className={"tag" + (onClick ? " click" : "") + (on ? " on" : "")}
    onClick={onClick ? (e) => { if (selecting) return; e.stopPropagation(); onClick(); } : undefined}>{children}</span>;
}

/** Footer line of a tile: chips on the left, small grey meta on the right. */
export function TileFoot({ children, meta }: { children?: ReactNode; meta?: ReactNode }) {
  return <div className="kfoot">{children}<span className="kdate">{meta}</span></div>;
}
