import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listWorkspaceFiles, materialize } from "./lib";

describe("workspace fs", () => {
  it("lists inside the directory and refuses traversal", () => {
    const d = mkdtempSync(join(tmpdir(), "ws-")); writeFileSync(join(d, "a.txt"), "x");
    expect(listWorkspaceFiles(d)).toEqual(["a.txt"]);
    expect(() => listWorkspaceFiles(d, "..")).toThrow();
  });
  it("materialize writes selected context only and never overwrites", async () => {
    const calls: string[] = [];
    const api: any = {
      get: async (p: string) => (p.startsWith("/api/workspaces") ? { title: "Robot", description: "d", tasks: [{ title: "T", status: "done" }], decisions: [] } : { title: "N1", body: "BODY" }),
      patch: async (p: string, b: any) => { calls.push(p + JSON.stringify(b)); },
    };
    const d = join(mkdtempSync(join(tmpdir(), "m-")), "proj");
    const r = await materialize(api, "w1", d, { noteIds: ["n1"] });
    expect(r.written).toContain("docs/context.md");
    expect(readFileSync(join(d, "docs/context.md"), "utf8")).toContain("BODY");
    expect(existsSync(join(d, "CLAUDE.md"))).toBe(true);
    writeFileSync(join(d, "README.md"), "mine");
    const r2 = await materialize(api, "w1", d);
    expect(r2.written).not.toContain("README.md");
    expect(readFileSync(join(d, "README.md"), "utf8")).toBe("mine");
    expect(calls[0]).toContain("directoryPath");
  });
});
