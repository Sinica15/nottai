import { join } from "node:path";
import { createBackup, restoreBackup, verifyBackup } from "./backup";
import { openDb } from "./db";

const [cmd, arg] = process.argv.slice(2);
const dataDir = process.env.DATA_DIR ?? "./data";
const usage = () => { console.error("usage: backup <outDir> | verify <dir> | restore <dir>   (restore: stop the server first)"); process.exit(2); };
if (!cmd || !arg) usage();
if (cmd === "backup") {
  const { sqlite } = openDb(join(dataDir, "personal-os.db"));
  const m = await createBackup(sqlite, dataDir, arg!);
  console.log(`backup ok: ${Object.keys(m.files).length} files → ${arg}`);
} else if (cmd === "verify") {
  const m = verifyBackup(arg!); console.log(`ok: ${Object.keys(m.files).length} files, created ${new Date(m.createdAt).toISOString()}`);
} else if (cmd === "restore") {
  const r = restoreBackup(arg!, dataDir); console.log(`restored into ${dataDir}${r.movedAside ? `; previous data kept at ${r.movedAside}` : ""}`);
} else usage();
