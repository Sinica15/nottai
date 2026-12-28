import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";

export interface FileStorage {
  put(stream: Readable): Promise<{ path: string; sha256: string; size: number }>;
  open(path: string): Readable;
  exists(path: string): boolean;
}

/** Content-addressed local storage: files/<aa>/<sha256>. Identical content is stored once. */
export class LocalFileStorage implements FileStorage {
  private root: string;
  constructor(root: string) { this.root = resolve(root); mkdirSync(join(this.root, "tmp"), { recursive: true }); }

  async put(stream: Readable) {
    const tmp = join(this.root, "tmp", randomUUID());
    const hash = createHash("sha256");
    let size = 0;
    stream.on("data", (c: Buffer) => { hash.update(c); size += c.length; });
    await pipeline(stream, createWriteStream(tmp));
    const sha256 = hash.digest("hex");
    const rel = join(sha256.slice(0, 2), sha256);
    const dest = this.safe(rel);
    mkdirSync(join(this.root, sha256.slice(0, 2)), { recursive: true });
    if (existsSync(dest)) rmSync(tmp); else renameSync(tmp, dest);
    return { path: rel, sha256, size: size || statSync(dest).size };
  }
  open(path: string) { return createReadStream(this.safe(path)); }
  exists(path: string) { return existsSync(this.safe(path)); }
  /** Path-traversal guard: resolved path must stay inside root. */
  private safe(rel: string) {
    const full = resolve(this.root, rel);
    if (!full.startsWith(this.root + sep)) throw new Error("path escapes storage root");
    return full;
  }
}
