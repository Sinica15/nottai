// Decrypts the "TGX1" export viewer format (AES-256-CTR + HMAC-SHA256), mirroring the viewer's own JS.
import { createDecipheriv, createHmac, pbkdf2Sync, timingSafeEqual } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
export function openExport(dir, password) {
  const html = readFileSync(join(dir, "Telegram Export.html"), "utf8");
  const config = JSON.parse(html.match(/<script type="application\/json" id="tgx-config">([\s\S]*?)<\/script>/)[1]);
  const master = pbkdf2Sync(password.normalize("NFC"), Buffer.from(config.kdf.salt, "base64"), config.kdf.iterations, 32, "sha256");
  const expand = (label) => createHmac("sha256", master).update(Buffer.concat([Buffer.from(label), Buffer.from([1])])).digest();
  const enc = expand("TGX1 encryption key"), mac = expand("TGX1 authentication key");
  const exportId = Buffer.from(config.export, "hex");
  const check = createHmac("sha256", mac).update(Buffer.concat([Buffer.from("TGX1 password check"), exportId])).digest();
  if (!timingSafeEqual(check, Buffer.from(config.kdf.check, "hex"))) throw new Error("wrong password");
  const chunk = (id, n, isLast) => {
    const f = join(dir, "data", id.slice(0, 2), `${id}.${n}.js`);
    const m = readFileSync(f, "utf8").match(/"([A-Za-z0-9+/=]+)"\s*\)?\s*;?\s*$/);
    const bytes = Buffer.from(m[1], "base64"), tagStart = bytes.length - 32;
    const n4 = Buffer.alloc(4); n4.writeUInt32BE(n);
    const signed = Buffer.concat([Buffer.from("TGX1"), exportId, Buffer.from(id, "hex"), n4, Buffer.from([isLast ? 1 : 0]), bytes.subarray(0, tagStart)]);
    const tag = createHmac("sha256", mac).update(signed).digest();
    if (!timingSafeEqual(tag, bytes.subarray(tagStart))) throw new Error(`auth failed ${id}.${n}`);
    const d = createDecipheriv("aes-256-ctr", enc, bytes.subarray(0, 16));
    return Buffer.concat([d.update(bytes.subarray(16, tagStart)), d.final()]);
  };
  const readFile = (file) => Buffer.concat(Array.from({ length: file.chunks }, (_, n) => chunk(file.id, n, n === file.chunks - 1)));
  const index = JSON.parse(readFile({ id: config.index.id, chunks: config.index.chunks }).toString("utf8"));
  const files = index.files.map((r) => ({ path: r[0], id: r[1], size: r[2], chunks: r[3] }));
  return { config, index, files, readFile, exists: (f) => existsSync(join(dir, "data", f.id.slice(0, 2), `${f.id}.0.js`)) };
}
