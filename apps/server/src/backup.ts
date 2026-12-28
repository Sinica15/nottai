import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import Database from "better-sqlite3";

/**
 * Consistent backup: SQLite online backup API (safe while the server is writing) + a copy of the
 * content-addressed files dir + a manifest with sha256 of every file. Restore verifies the manifest first.
 */
export interface Manifest { version: 1; createdAt: number; files: Record<string, string> }

const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const walk = (dir: string): string[] => !existsSync(dir) ? [] : readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]);

export async function createBackup(sqlite: Database.Database, dataDir: string, outDir: string): Promise<Manifest> {
  if (existsSync(outDir) && readdirSync(outDir).length) throw new Error(`backup target ${outDir} is not empty`);
  mkdirSync(outDir, { recursive: true });
  await sqlite.backup(join(outDir, "personal-os.db"));
  const filesSrc = join(dataDir, "files");
  if (existsSync(filesSrc)) cpSync(filesSrc, join(outDir, "files"), { recursive: true });
  const files: Record<string, string> = {};
  for (const f of walk(outDir)) files[relative(outDir, f)] = sha(f);
  const m: Manifest = { version: 1, createdAt: Date.now(), files };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(m, null, 2));
  return m;
}

export function verifyBackup(dir: string): Manifest {
  const mp = join(dir, "manifest.json");
  if (!existsSync(mp)) throw new Error("manifest.json missing — not a backup");
  const m = JSON.parse(readFileSync(mp, "utf8")) as Manifest;
  for (const [rel, h] of Object.entries(m.files)) {
    const p = join(dir, rel);
    if (!existsSync(p) || !statSync(p).isFile() || sha(p) !== h) throw new Error(`backup corrupt: ${rel}`);
  }
  const extra = walk(dir).map((f) => relative(dir, f)).filter((r) => r !== "manifest.json" && !(r in m.files));
  if (extra.length) throw new Error(`backup has unlisted files: ${extra[0]}`);
  return m;
}

/** Restore into an empty/non-existent dataDir (the running server must be stopped). Existing data is moved aside, never deleted. */
export function restoreBackup(dir: string, dataDir: string): { movedAside: string | null } {
  verifyBackup(dir);
  let movedAside: string | null = null;
  if (existsSync(dataDir) && readdirSync(dataDir).length) {
    movedAside = `${dataDir}.before-restore-${Date.now()}`;
    renameSync(dataDir, movedAside);
  }
  mkdirSync(dataDir, { recursive: true });
  cpSync(join(dir, "personal-os.db"), join(dataDir, "personal-os.db"));
  if (existsSync(join(dir, "files"))) cpSync(join(dir, "files"), join(dataDir, "files"), { recursive: true });
  return { movedAside };
}
