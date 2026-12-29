import { useEffect, useState } from "react";
import { RichMarkdown } from "./RichMarkdown";
import { isAttachmentLink, openLink, resolveImageSrc } from "../lib/attachments";

function Img({ src, alt }: { src?: string; alt?: string }) {
  const [url, setUrl] = useState<string | null>(null), [err, setErr] = useState(false);
  useEffect(() => { if (src) resolveImageSrc(src).then(setUrl).catch(() => setErr(true)); }, [src]);
  if (err) return <span className="muted">⚠ image unavailable{alt ? `: ${alt}` : ""}</span>;
  return url ? <img src={url} alt={alt} className="md-img" /> : <span className="muted">loading image…</span>;
}

export function MarkdownView({ children }: { children: string }) {
  return (
    <RichMarkdown urlTransform={(u) => u} components={{
      img: ({ src, alt }) => <Img src={typeof src === "string" ? src : undefined} alt={alt} />,
      a: ({ href, children: c }) => <a href={href} onClick={(e) => { if (href && isAttachmentLink(href)) { e.preventDefault(); void openLink(href); } }} target="_blank" rel="noreferrer">{c}</a>,
    }}>{children}</RichMarkdown>
  );
}
