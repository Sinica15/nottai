import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { capabilities, transcribe, type ProcessorConfig } from "./processors";

describe("processors", () => {
  it("does not claim transcribe when whisper/model are missing", async () => {
    const caps = await capabilities({ whisperBin: "definitely-not-installed", whisperModel: "/nope", ffmpeg: "ffmpeg", language: "auto" });
    expect(caps.types).not.toContain("transcribe");
    expect(caps.problems.join()).toContain("definitely-not-installed missing");
  });
  it("transcribe pipeline: ffmpeg -> whisper-cli (STUB binary standing in for whisper.cpp) -> text", async () => {
    const d = mkdtempSync(join(tmpdir(), "stub-"));
    const stub = join(d, "whisper-stub");
    // Test stub only: mimics whisper-cli's `-of <prefix> -otxt` contract.
    writeFileSync(stub, `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = "-of" ] && OUT="$2"; shift; done\necho "привет мир" > "$OUT.txt"\n`);
    chmodSync(stub, 0o755);
    const model = join(d, "m.bin"); writeFileSync(model, "x");
    const wav = join(d, "in.wav");
    const { execFileSync } = await import("node:child_process");
    execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", wav], { stdio: "ignore" });
    const cfg: ProcessorConfig = { whisperBin: stub, whisperModel: model, ffmpeg: "ffmpeg", language: "auto" };
    expect(await transcribe(cfg, wav)).toBe("привет мир");
  });
});
