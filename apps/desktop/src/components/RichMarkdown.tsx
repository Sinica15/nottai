import { GripVertical } from "lucide-react";
import { useEffect, useRef, type ComponentProps } from "react";
import Markdown from "react-markdown";
import { QUOTE_TYPE } from "../store";
import { chartDom, splitBlocks, tableDom } from "./blocks";

function Drawn({ type, src }: { type: "table" | "chart"; src: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => { host.current!.replaceChildren(type === "table" ? tableDom(src) : chartDom(src)); }, [type, src]);
  return (
    <div className="block">
      {/* dragging the handle carries the markdown of the whole block, so it lands in a note as a table or chart again */}
      <span className="grip" draggable title="Перетащить в заметку или на доску" onDragStart={(e) => {
        e.stopPropagation(); e.dataTransfer.setData("text/plain", src); e.dataTransfer.setData(QUOTE_TYPE, "{}");
        e.dataTransfer.setDragImage(host.current!, 0, 0);
      }}><GripVertical /></span>
      <div ref={host} />
    </div>
  );
}

/** Markdown with tables and ```chart blocks. */
export function RichMarkdown({ children, ...props }: ComponentProps<typeof Markdown> & { children: string }) {
  return <>{splitBlocks(children).map((b, i) => b.type === "md" ? <Markdown key={i} {...props}>{b.src}</Markdown> : <Drawn key={i} type={b.type} src={b.src} />)}</>;
}
