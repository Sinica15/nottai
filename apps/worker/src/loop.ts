import { ocr, transcribe, writeTemp, type ProcessorConfig } from "./processors";

export interface WorkerEnv { server: string; token: string; workerId: string; cfg: ProcessorConfig }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Claim one job, process it with heartbeat, report result. Returns false when no job was available. */
export async function workOnce(env: WorkerEnv, types: string[]): Promise<boolean> {
  const H = { authorization: `Bearer ${env.token}`, "content-type": "application/json" };
  const post = (p: string, b: unknown = {}) => fetch(env.server + p, { method: "POST", headers: H, body: JSON.stringify(b) });
  const res = await post("/worker/jobs/claim", { workerId: env.workerId, types });
  if (!res.ok) throw new Error(`claim ${res.status}`);
  const { job } = (await res.json()) as { job: { id: string; type: string; attachmentId: string | null } | null };
  if (!job) return false;
  const hb = setInterval(() => void post(`/worker/jobs/${job.id}/heartbeat`).catch(() => {}), 20_000);
  let tmp: ReturnType<typeof writeTemp> | null = null;
  try {
    await post(`/worker/jobs/${job.id}/heartbeat`);
    if (!job.attachmentId) throw new Error("job has no attachment");
    const att = await fetch(`${env.server}/worker/attachments/${job.attachmentId}`, { headers: { authorization: `Bearer ${env.token}` } });
    if (!att.ok) throw new Error(`download ${att.status}`);
    tmp = writeTemp(decodeURIComponent(att.headers.get("x-filename") ?? "file"), Buffer.from(await att.arrayBuffer()));
    const result = job.type === "transcribe" ? await transcribe(env.cfg, tmp.path) : job.type === "ocr" ? await ocr(tmp.path) : (() => { throw new Error(`unsupported job type ${job.type}`); })();
    await post(`/worker/jobs/${job.id}/complete`, { result });
    console.log(`[worker] ${job.type} ${job.id.slice(0, 8)} done (${result.length} chars)`);
  } catch (e: any) {
    console.error(`[worker] ${job.type} ${job.id.slice(0, 8)} failed:`, e?.message);
    await post(`/worker/jobs/${job.id}/fail`, { error: String(e?.message ?? e).slice(0, 500) });
  } finally { clearInterval(hb); tmp?.cleanup(); }
  return true;
}

export async function loop(env: WorkerEnv, types: string[]) {
  for (;;) {
    try { if (!(await workOnce(env, types))) await sleep(3000); }
    catch (e: any) { console.error("[worker] server unreachable:", e?.cause?.code ?? e?.message); await sleep(5000); }
  }
}
