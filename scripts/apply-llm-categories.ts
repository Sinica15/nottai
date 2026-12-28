// Applies LLM-reviewed category/type/tags (decisions made by Claude in-session; no external API) to inbox items.
// usage: pnpm tsx apply-llm-categories.ts <el_ids.json> <decisions.txt...> [--apply]   line format: idx|category|type|tag,tag
import { readFileSync } from "node:fs";
import { PosClient } from "@pos/api-client";
const args = process.argv.slice(2); const apply = args.includes("--apply");
const [idsFile, ...decFiles] = args.filter((a) => a !== "--apply");
const ids: string[] = JSON.parse(readFileSync(idsFile, "utf8"));
const pos = new PosClient({ baseUrl: process.env.SERVER_URL ?? "http://localhost:8787", token: process.env.API_TOKEN ?? "" });
const items = new Map((await pos.request<any[]>("GET", "/api/inbox?status=new")).map((i) => [i.id, i]));
let n = 0, sens = 0;
for (const f of decFiles) for (const line of readFileSync(f, "utf8").split("\n")) {
  const [idx, cat, type, tagStr] = line.split("|"); const id = ids[Number(idx)]; const it = id && items.get(id);
  if (!it || !cat) continue;
  const tags = (tagStr ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  const keep = (it.tags as string[]).filter((t) => !t.startsWith("кат: ") && !t.startsWith("тип: "));
  const next = [...new Set([...keep, `кат: ${cat}`, ...(type ? [`тип: ${type}`] : []), ...tags])];
  if (cat === "секреты") sens++;
  if (apply) await pos.request("PUT", "/api/tags", { entityType: "inbox", entityId: id, tags: next });
  n++;
}
console.log(apply ? "updated" : "DRY RUN", n, "items; secrets flagged:", sens);
