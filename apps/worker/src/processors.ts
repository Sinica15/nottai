import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProcessorConfig { whisperBin: string; whisperModel: string; ffmpeg: string; language: string }

export const configFromEnv = (): ProcessorConfig => ({
  whisperBin: process.env.WHISPER_BIN ?? "whisper-cli",
  whisperModel: process.env.WHISPER_MODEL ?? `${process.env.HOME}/.cache/whisper/ggml-base.bin`,
  ffmpeg: process.env.FFMPEG_BIN ?? "ffmpeg",
  language: process.env.WHISPER_LANG ?? "auto",
});

const has = async (bin: string, args = ["-version"]) => { try { await run(bin, args); return true; } catch { return false; } };

/** Which job types this machine can actually do. Missing tools => job type is NOT claimed (data waits in the queue). */
export async function capabilities(cfg: ProcessorConfig) {
  const out: { types: string[]; problems: string[] } = { types: [], problems: [] };
  const ff = await has(cfg.ffmpeg);
  const wh = await has(cfg.whisperBin, ["--help"]);
  const model = existsSync(cfg.whisperModel);
  if (ff && wh && model) out.types.push("transcribe");
  else out.problems.push(`transcribe disabled: ${[!ff && "ffmpeg missing", !wh && `${cfg.whisperBin} missing`, !model && `model not found at ${cfg.whisperModel}`].filter(Boolean).join(", ")}`);
  if (process.platform === "darwin" && (await has("swift", ["--version"]))) out.types.push("ocr");
  else out.problems.push("ocr disabled: needs macOS with swift (Apple Vision)");
  return out;
}

export async function transcribe(cfg: ProcessorConfig, input: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "pos-wh-"));
  try {
    const wav = join(dir, "a.wav");
    await run(cfg.ffmpeg, ["-y", "-i", input, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", wav]);
    await run(cfg.whisperBin, ["-m", cfg.whisperModel, "-f", wav, "-l", cfg.language, "-nt", "-otxt", "-of", join(dir, "out")], { maxBuffer: 64 * 1024 * 1024 });
    return readFileSync(join(dir, "out.txt"), "utf8").trim();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export async function ocr(input: string): Promise<string> {
  const script = fileURLToPath(new URL("./ocr.swift", import.meta.url));
  const { stdout } = await run("swift", [script, input], { maxBuffer: 16 * 1024 * 1024, timeout: 120_000 });
  return stdout.trim();
}

export const writeTemp = (name: string, data: Buffer) => {
  const dir = mkdtempSync(join(tmpdir(), "pos-job-"));
  const p = join(dir, name.replace(/[^\w.\-]/g, "_") || "file");
  writeFileSync(p, data);
  return { path: p, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
};
