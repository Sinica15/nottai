import { client } from "../api";

const cache = new Map<string, Promise<string>>();
/** `pos-att:<id>` → object URL (the API needs a bearer header, so <img src> cannot point at it directly). Other URLs pass through. */
export function resolveImageSrc(src: string): Promise<string> {
  const m = src.match(/^pos-att:([\w-]+)$/);
  if (!m) return Promise.resolve(src);
  const id = m[1]!;
  let p = cache.get(id);
  if (!p) { p = client.fetchBlob(`/api/attachments/${id}`).then((b) => URL.createObjectURL(b)); p.catch(() => cache.delete(id)); cache.set(id, p); }
  return p;
}
export const isAttachmentLink = (href: string) => href.startsWith("pos-att:");
export async function uploadImages(files: File[]): Promise<string> {
  const parts: string[] = [];
  for (const f of files) {
    const a = await client.uploadAttachment(f, f.name || "pasted-image.png");
    parts.push(`![${a.filename.replace(/[\[\]]/g, "")}](pos-att:${a.id})`);
  }
  return parts.join("\n\n");
}
/** Opens a file link: attachments are downloaded through the authenticated client. */
export async function openLink(href: string) {
  if (isAttachmentLink(href)) { window.open(await resolveImageSrc(href), "_blank"); return; }
  window.open(href, "_blank", "noopener");
}
