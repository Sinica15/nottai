// Project folders hold throw-away material (cloned repositories, downloads) next to the conclusions drawn from it.
// Everything except `notes/` is deleted once it has not changed for the configured number of days.
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const KEEP = "notes";
/** Repositories and downloads age one by one, not as the folder that holds them. */
const CONTAINERS = new Set(["repos", "downloads"]);

const list = (dir: string) => { try { return readdirSync(dir); } catch { return []; } };
// lstat everywhere: the agent can write symlinks, and the server (root) must never follow one out of the folder.
const stat = (p: string) => { try { return lstatSync(p); } catch { return null; } };
const isDir = (p: string) => !!stat(p)?.isDirectory();

/** Time of the latest change anywhere inside (a fresh clone or download counts as new). */
function changedAt(path: string): number {
  const s = stat(path); if (!s) return 0;
  return s.isDirectory() ? list(path).reduce((latest, name) => Math.max(latest, changedAt(join(path, name))), s.mtimeMs) : s.mtimeMs;
}

/** `root` is the shared volume; only the folders the app created under `root/projects` are touched. Returns what was removed. */
export function cleanProjectFolders(root: string, maxAgeMs: number, busy: Set<string> = new Set(), now = Date.now()): string[] {
  const projects = join(root, "projects"), removed: string[] = [];
  if (!isDir(projects)) return removed;
  for (const id of list(projects)) {
    const project = join(projects, id);
    if (!isDir(project) || busy.has(project)) continue;
    const entries = list(project).filter((n) => n !== KEEP).flatMap((n) => {
      const p = join(project, n);
      return CONTAINERS.has(n) && isDir(p) ? list(p).map((child) => join(p, child)) : [p];
    });
    for (const p of entries) {
      if (now - changedAt(p) < maxAgeMs) continue;
      try { rmSync(p, { recursive: true, force: true }); removed.push(p); } catch { /* next pass */ }
    }
  }
  return removed;
}
