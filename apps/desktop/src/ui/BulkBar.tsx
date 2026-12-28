import type { ReactNode } from "react";
import { X } from "lucide-react";

/** Replaces the toolbar while something is selected: ✕, count, select-all, then the page's own actions. */
export function BulkBar({ count, total, onClear, onAll, children }: { count: number; total: number; onClear: () => void; onAll: () => void; children?: ReactNode }) {
  return (
    <div className="row wrap kbulk">
      <button className="ghost" title="Снять выделение (Esc)" onClick={onClear}><X /></button>
      <b>Выбрано: {count}</b>
      <button className="ghost" onClick={onAll}>Выбрать все ({total})</button>
      <div className="grow" />
      {children}
    </div>
  );
}
