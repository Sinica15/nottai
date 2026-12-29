import { existsSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cleanProjectFolders } from "./research-cleanup";

const DAY = 86_400_000;
const put = (path: string) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, "x"); };

describe("project folder cleanup", () => {
  it("removes old downloads, keeps notes, fresh clones, busy projects and anything behind a symlink", () => {
    const root = mkdtempSync(join(tmpdir(), "ws-")), outside = mkdtempSync(join(tmpdir(), "out-")), p = join(root, "projects", "a");
    put(join(outside, "precious")); put(join(p, "notes", "summary.md")); put(join(p, "repos", "old", "README")); put(join(p, "dump.bin")); put(join(root, "mine", "file"));
    symlinkSync(outside, join(p, "repos", "link"));
    mkdirSync(join(root, "projects", "evil")); symlinkSync(outside, join(root, "projects", "evil", "repos"));
    symlinkSync(outside, join(root, "projects", "linked"));
    const later = Date.now() + 4 * DAY;
    put(join(p, "repos", "new", "README"));
    utimesSync(join(p, "repos", "new", "README"), new Date(later), new Date(later));

    expect(cleanProjectFolders(root, 3 * DAY, new Set([p]), later)).not.toContain(join(p, "dump.bin"));
    cleanProjectFolders(root, 3 * DAY, new Set(), later);

    expect(existsSync(join(p, "repos", "old"))).toBe(false);
    expect(existsSync(join(p, "dump.bin"))).toBe(false);
    for (const kept of [join(p, "notes", "summary.md"), join(p, "repos", "new", "README"), join(outside, "precious"), join(root, "mine", "file")]) expect(existsSync(kept)).toBe(true);
  });
});
