import fs from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

async function readJson(rel: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(path.resolve(rel), "utf8")) as Record<string, unknown>;
}

async function listFilesRecursive(root: string, dir: string = root): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(root, full)));
    } else if (entry.isFile()) {
      files.push(path.relative(root, full));
    }
  }
  return files.sort();
}

describe("version consistency", () => {
  it("agrees across package.json, both plugin manifests, and hooks/VERSION", async () => {
    const pkg = await readJson("package.json");
    const cc = await readJson("plugins/vericontext/.claude-plugin/plugin.json");
    const codex = await readJson("plugins/vericontext/.codex-plugin/plugin.json");
    const pinned = (await fs.readFile("plugins/vericontext/hooks/VERSION", "utf8")).trim();

    expect(cc.version).toBe(pkg.version);
    expect(codex.version).toBe(pkg.version);
    expect(pinned).toBe(pkg.version);
  });

  it("agrees with package-lock.json", async () => {
    // package-lock.json was found stale at 0.1.2 while package.json said 0.1.4 —
    // two releases of silent drift. `npm version` keeps them together; a hand-edit
    // of package.json does not.
    const pkg = await readJson("package.json");
    const lock = await readJson("package-lock.json");
    const rootEntry = (lock.packages as Record<string, { version?: string }>)[""];

    expect(lock.version).toBe(pkg.version);
    expect(rootEntry?.version).toBe(pkg.version);
  });
});

describe("marketplace manifest consistency", () => {
  it("declares the same plugin entry in both harness paths", async () => {
    const cc = await readJson(".claude-plugin/marketplace.json");
    const codex = await readJson(".agents/plugins/marketplace.json");
    expect(codex).toEqual(cc);
  });

  it("points at a plugin directory that actually carries both manifests", async () => {
    const cc = await readJson(".claude-plugin/marketplace.json");
    const entry = (cc.plugins as { name: string; source: string }[])[0];
    expect(entry?.name).toBe("vericontext");
    await expect(fs.stat(path.resolve(entry!.source, ".claude-plugin/plugin.json"))).resolves.toBeTruthy();
    await expect(fs.stat(path.resolve(entry!.source, ".codex-plugin/plugin.json"))).resolves.toBeTruthy();
  });
});

describe("plugin does not register an MCP server", () => {
  it("declares no mcpServers key and ships no mcp config files", async () => {
    const cc = await readJson("plugins/vericontext/.claude-plugin/plugin.json");
    const codex = await readJson("plugins/vericontext/.codex-plugin/plugin.json");
    expect(cc.mcpServers).toBeUndefined();
    expect(codex.mcpServers).toBeUndefined();
    for (const f of ["plugins/vericontext/.mcp.json", "plugins/vericontext/.codex-mcp.json"]) {
      await expect(fs.stat(path.resolve(f))).rejects.toThrow();
    }
  });
});

describe("generated skill copy", () => {
  it("matches the source of truth byte for byte", async () => {
    const src = path.resolve("skills/vericontext/SKILL.md");
    const copy = path.resolve("plugins/vericontext/skills/vericontext/SKILL.md");
    expect(await fs.readFile(copy, "utf8")).toBe(await fs.readFile(src, "utf8"));
  });

  it("mirrors the entire source tree — same files, identical content, nothing extra", async () => {
    // A single-file check (SKILL.md above) would still pass with the rest of
    // the payload missing, stale, or padded with a stray file: `sync` copies
    // the whole directory, so the test has to compare the whole directory,
    // not just the one file every other assertion happens to touch.
    const srcRoot = path.resolve("skills/vericontext");
    const copyRoot = path.resolve("plugins/vericontext/skills/vericontext");

    const srcFiles = await listFilesRecursive(srcRoot);
    const copyFiles = await listFilesRecursive(copyRoot);

    // Same file list in both directions: catches a file added to the source
    // and never synced, a file deleted from the copy, and a stray file
    // present only in the copy — all three are a mismatch here.
    expect(copyFiles).toEqual(srcFiles);

    for (const rel of srcFiles) {
      const srcContent = await fs.readFile(path.join(srcRoot, rel), "utf8");
      const copyContent = await fs.readFile(path.join(copyRoot, rel), "utf8");
      expect(copyContent).toBe(srcContent);
    }
  });
});
