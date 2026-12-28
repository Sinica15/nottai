import { hostname } from "node:os";
import { capabilities, configFromEnv } from "./processors";
import { loop } from "./loop";

const token = process.env.RUNNER_TOKEN ?? "";
if (!token || token.startsWith("change-me")) { console.error("Set RUNNER_TOKEN (see .env.example)."); process.exit(1); }
const cfg = configFromEnv();
const caps = await capabilities(cfg);
for (const p of caps.problems) console.warn("[worker]", p);
if (!caps.types.length) { console.error("[worker] nothing this machine can process. See README (local processing)."); process.exit(1); }
console.log("[worker] handling:", caps.types.join(", "));
await loop({ server: process.env.SERVER_URL ?? "http://localhost:8787", token, workerId: `${hostname()}-worker`, cfg }, caps.types);
