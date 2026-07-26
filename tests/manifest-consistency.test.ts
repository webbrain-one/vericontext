import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

async function readJson(rel: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(path.resolve(rel), "utf8")) as Record<string, unknown>;
}

interface FileEntry {
  content: string;
  // Git (and the payload's install instructions) only care about the
  // user-executable bit; comparing full mode would be noise across
  // platforms and umasks.
  executable: boolean;
}

const USER_EXEC_BIT = 0o100;

function isUserExecutable(mode: number): boolean {
  return (mode & USER_EXEC_BIT) !== 0;
}

// Walks a source-of-truth tree exactly the way `fs.cp(..., { dereference:
// true })` sees it: `fs.stat` follows symlinks, so a symlinked file or
// directory is resolved to the real content/mode it points at — the same
// resolution `sync-plugin-skill.ts` performs on copy. A prior version of
// this walk used `Dirent.isFile()`/`isDirectory()`, which are both false for
// a symlink, so a source symlink was silently skipped rather than resolved —
// exactly the input this walk must not go blind on.
async function walkDereferenced(root: string, dir: string = root): Promise<Map<string, FileEntry>> {
  const dirents = await fs.readdir(dir, { withFileTypes: true });
  const out = new Map<string, FileEntry>();
  for (const dirent of dirents) {
    const full = path.join(dir, dirent.name);
    const rel = path.relative(root, full);
    const stat = await fs.stat(full); // follows symlinks — this IS the dereference
    if (stat.isDirectory()) {
      for (const [k, v] of await walkDereferenced(root, full)) out.set(k, v);
    } else if (stat.isFile()) {
      out.set(rel, { content: await fs.readFile(full, "utf8"), executable: isUserExecutable(stat.mode) });
    }
  }
  return out;
}

// Walks a generated copy literally: a symlink is reported by path, never
// traversed or dereferenced. `sync` must never produce one in the payload —
// a symlinked directory inside a plugin payload is the specific defect
// measured to make Codex silently drop the skill — so the mere presence of
// a symlink here is the failure, independent of what it points at.
async function walkLiteral(
  root: string,
  dir: string = root,
): Promise<{ files: Map<string, FileEntry>; symlinks: string[] }> {
  const dirents = await fs.readdir(dir, { withFileTypes: true });
  const files = new Map<string, FileEntry>();
  const symlinks: string[] = [];
  for (const dirent of dirents) {
    const full = path.join(dir, dirent.name);
    const rel = path.relative(root, full);
    if (dirent.isSymbolicLink()) {
      symlinks.push(rel);
      continue;
    }
    if (dirent.isDirectory()) {
      const sub = await walkLiteral(root, full);
      for (const [k, v] of sub.files) files.set(k, v);
      symlinks.push(...sub.symlinks);
    } else if (dirent.isFile()) {
      const stat = await fs.stat(full);
      files.set(rel, { content: await fs.readFile(full, "utf8"), executable: isUserExecutable(stat.mode) });
    }
  }
  return { files, symlinks };
}

// Shared by the real payload check below and by the fixture-driven tests
// that prove each failure mode actually fires.
async function expectSkillCopyMatches(srcRoot: string, copyRoot: string): Promise<void> {
  const src = await walkDereferenced(srcRoot);
  const copy = await walkLiteral(copyRoot);

  // Any symlink in the copy fails outright, regardless of target or name.
  expect(copy.symlinks).toEqual([]);

  // Same file set in both directions: catches a (dereferenced) source entry
  // missing from the copy, and a stray entry present only in the copy.
  expect([...copy.files.keys()].sort()).toEqual([...src.keys()].sort());

  for (const [rel, srcEntry] of src) {
    const copyEntry = copy.files.get(rel);
    expect(copyEntry?.content).toBe(srcEntry.content);
    expect(copyEntry?.executable).toBe(srcEntry.executable);
  }
}

async function withTempTrees(fn: (src: string, copy: string) => Promise<void>): Promise<void> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "vcc-skill-sync-test-"));
  const src = path.join(base, "src");
  const copy = path.join(base, "copy");
  await fs.mkdir(src, { recursive: true });
  try {
    await fn(src, copy);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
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

  it("mirrors the entire source tree — files, content, executable bit; no symlinks in the copy", async () => {
    // A single-file check (SKILL.md above) would still pass with the rest of
    // the payload missing, stale, padded with a stray file, a stray symlink,
    // or a hook that quietly lost its executable bit: `sync` copies the
    // whole directory and dereferences symlinks, so the test has to compare
    // the whole directory the same way, not just the one file every other
    // assertion happens to touch.
    await expectSkillCopyMatches(
      path.resolve("skills/vericontext"),
      path.resolve("plugins/vericontext/skills/vericontext"),
    );
  });
});

// skills/vericontext has no symlinks today, so the two symlink-handling
// paths in expectSkillCopyMatches above are otherwise unexercised by the
// real payload. These run the same comparator against disposable temp
// trees instead of mutating the real payload — each fixture is torn down
// in withTempTrees's `finally`, so nothing is left behind.
describe("skill copy comparison — symlink and executable-bit handling", () => {
  it("resolves a dereferenced source symlink to the copy's ordinary content (correct sync passes)", async () => {
    await withTempTrees(async (src, copy) => {
      await fs.writeFile(path.join(src, "target.md"), "hello\n", "utf8");
      await fs.symlink(path.join(src, "target.md"), path.join(src, "link.md"));
      // Mirrors what scripts/sync-plugin-skill.ts actually does.
      await fs.cp(src, copy, { recursive: true, dereference: true });

      await expect(expectSkillCopyMatches(src, copy)).resolves.toBeUndefined();
    });
  });

  it("fails when a dereferenced source symlink's content never reaches the copy", async () => {
    await withTempTrees(async (src, copy) => {
      await fs.writeFile(path.join(src, "target.md"), "hello\n", "utf8");
      await fs.symlink(path.join(src, "target.md"), path.join(src, "link.md"));
      // A sync that silently skipped the symlink instead of dereferencing
      // it: the copy carries the plain file but never resolves link.md.
      await fs.mkdir(copy, { recursive: true });
      await fs.copyFile(path.join(src, "target.md"), path.join(copy, "target.md"));

      await expect(expectSkillCopyMatches(src, copy)).rejects.toThrow();
    });
  });

  it("fails outright when the copy itself contains a symlink", async () => {
    await withTempTrees(async (src, copy) => {
      await fs.writeFile(path.join(src, "a.md"), "hi\n", "utf8");
      await fs.mkdir(copy, { recursive: true });
      await fs.writeFile(path.join(copy, "a.md"), "hi\n", "utf8");
      // Exactly the state that makes Codex silently drop a plugin skill:
      // a symlink present in the payload, regardless of what it targets.
      await fs.symlink(path.join(copy, "a.md"), path.join(copy, "stray-link.md"));

      await expect(expectSkillCopyMatches(src, copy)).rejects.toThrow();
    });
  });

  it("fails when a copied file loses its source's executable bit", async () => {
    await withTempTrees(async (src, copy) => {
      const srcFile = path.join(src, "hook.sh");
      await fs.writeFile(srcFile, "#!/bin/sh\necho hi\n", "utf8");
      await fs.chmod(srcFile, 0o755);

      await fs.mkdir(copy, { recursive: true });
      const copyFile = path.join(copy, "hook.sh");
      await fs.copyFile(srcFile, copyFile);
      await fs.chmod(copyFile, 0o644); // content matches; executable bit does not

      await expect(expectSkillCopyMatches(src, copy)).rejects.toThrow();
    });
  });
});
