import { useState } from "react";

/** Multi-select over an ordered list: toggle, Shift-range, select all, clear. Acts only on what is in `order`. */
export function useSelection<T extends { id: string }>(order: T[]) {
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const picked = order.filter((x) => chosen.has(x.id)); // never act on something the filters hide
  const select = (id: string, range = false) => {
    setChosen((s) => {
      const next = new Set(s);
      const a = range && anchor ? order.findIndex((x) => x.id === anchor) : -1;
      const b = order.findIndex((x) => x.id === id);
      if (a >= 0) order.slice(Math.min(a, b), Math.max(a, b) + 1).forEach((x) => next.add(x.id));
      else if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setAnchor(id);
  };
  return {
    picked, has: (id: string) => chosen.has(id), select,
    clear: () => setChosen(new Set()),
    all: () => setChosen(new Set(order.map((x) => x.id))),
  };
}
