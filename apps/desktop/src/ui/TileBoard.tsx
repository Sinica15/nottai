import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type TileGroup<T> = { label: string; items: T[] };

/**
 * Google-Keep style board: groups of tiles laid out in masonry columns, newest first as given.
 * Each tile goes into the currently shortest column, so reading order stays roughly left to right.
 * `weight` is a cheap height estimate (any unit) — heights are not measured, so images must have a fixed box.
 */
export function TileBoard<T extends { id: string }>({ groups, weight, render, selecting = false, resetKey, empty = "Ничего нет.", minWidth = 230 }: {
  groups: TileGroup<T>[]; weight: (item: T) => number; render: (item: T) => ReactNode;
  selecting?: boolean; resetKey?: string; empty?: string; minWidth?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(3);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setCols(Math.max(1, Math.floor(el.clientWidth / minWidth)));
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [minWidth]);
  useLayoutEffect(() => { box.current!.scrollTop = 0; }, [resetKey]);
  return (
    <div className={"kscroll" + (selecting ? " selecting" : "")} ref={box}>
      {groups.map((g) => (
        <section key={g.label}>
          {g.label && <div className="nday">{g.label}</div>}
          <div className="kcols">{columns(g.items, cols, weight).map((col, i) => <div key={i} className="kcol">{col.map((it) => render(it))}</div>)}</div>
        </section>
      ))}
      {!groups.length && <p className="muted">{empty}</p>}
    </div>
  );
}

export function columns<T>(items: T[], cols: number, weight: (item: T) => number): T[][] {
  const out: T[][] = Array.from({ length: cols }, () => []);
  const height = new Array<number>(cols).fill(0);
  for (const it of items) {
    const i = height.indexOf(Math.min(...height));
    out[i]!.push(it);
    height[i]! += weight(it);
  }
  return out;
}
