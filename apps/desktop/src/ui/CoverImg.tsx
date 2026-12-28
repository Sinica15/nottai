import { useEffect, useState } from "react";
import { resolveImageSrc } from "../lib/attachments";

/** An attachment shown as an image (the API needs a bearer header, so the bytes are fetched and turned into an object URL). */
export function CoverImg({ id, className, alt = "" }: { id: string; className?: string; alt?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let live = true; setSrc(null); resolveImageSrc(`pos-att:${id}`).then((u) => live && setSrc(u)).catch(() => {}); return () => { live = false; }; }, [id]);
  return src ? <img className={className} src={src} alt={alt} draggable={false} /> : <div className={className} />;
}
