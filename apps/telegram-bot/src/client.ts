import type { InboxDraft } from "./mapping";

export function makeUploader(server: string, token: string) {
  const H = { authorization: `Bearer ${token}` };
  return {
    async check(ids: string[]): Promise<Set<string>> {
      const r = await fetch(server + "/api/import/check", { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ externalIds: ids }) });
      if (!r.ok) throw new Error(`check ${r.status}`);
      return new Set(((await r.json()) as { existing: string[] }).existing);
    },
    async send(d: InboxDraft, file?: { data: Blob; name: string }): Promise<"created" | "duplicate"> {
      const fd = new FormData();
      fd.append("externalId", d.externalId); fd.append("source", d.source); fd.append("text", d.text);
      fd.append("originalDate", String(d.originalDate)); fd.append("provenance", JSON.stringify(d.provenance)); fd.append("tags", JSON.stringify(d.tags));
      if (file) fd.append("file", file.data, file.name);
      const r = await fetch(server + "/api/import/item", { method: "POST", headers: H, body: fd });
      if (!r.ok) throw new Error(`import ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return ((await r.json()) as { status: "created" | "duplicate" }).status;
    },
    json: async (path: string, body: unknown) => {
      const r = await fetch(server + path, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${path} ${r.status}`); return r.json();
    },
  };
}
