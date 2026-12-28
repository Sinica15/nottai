import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PosClient } from "@pos/api-client";

const KEY = "pos.queue.v1";
export type Pending =
  | { id: string; kind: "text"; text: string; createdAt: number }
  | { id: string; kind: "file"; uri: string; name: string; mime: string; text?: string; createdAt: number };

const load = async (): Promise<Pending[]> => JSON.parse((await AsyncStorage.getItem(KEY)) ?? "[]");
const save = (q: Pending[]) => AsyncStorage.setItem(KEY, JSON.stringify(q));
export const pendingCount = async () => (await load()).length;
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Offline-first: write to disk first, then try to send. Retries are idempotent (server dedups on externalId). */
type NewPending = { kind: "text"; text: string } | { kind: "file"; uri: string; name: string; mime: string; text?: string };
export async function enqueue(item: NewPending): Promise<Pending> {
  const full = { ...item, id: uid(), createdAt: Date.now() } as Pending;
  await save([...(await load()), full]);
  return full;
}

/** Sends queued items in order; stops at the first network failure. Returns how many were delivered. */
export async function flush(client: PosClient): Promise<number> {
  let sent = 0;
  for (const it of await load()) {
    try {
      const fields = { externalId: `mobile:${it.id}`, source: "mobile", originalDate: String(it.createdAt), text: it.kind === "text" ? it.text : it.text ?? "", tags: JSON.stringify(["mobile"]) };
      if (it.kind === "text") await client.importItem(fields);
      else await client.importItem(fields, { uri: it.uri, name: it.name, type: it.mime }, it.name);
      await save((await load()).filter((x) => x.id !== it.id)); sent++;
    } catch (e: any) {
      if (/^4\d\d/.test(String(e?.message))) { await save((await load()).filter((x) => x.id !== it.id)); continue; } // permanent client error: drop poison item
      break; // network / 5xx: keep and retry later
    }
  }
  return sent;
}
