import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

async function readJson(rel: string): Promise<Record<string, unknown>> {
  return JSON.parse(await fs.readFile(path.resolve(rel), "utf8")) as Record<string, unknown>;
}

type Entry =
  | {
      kind: "file";
      content: string;
      // Git (and the payload's install instructions) only care about the
      // user-executable bit; comparing full mode would be noise across
      // platforms and umasks.
      executable: boolean;
    }
  | { kind: "directory" };

const USER_EXEC_BIT = 0o100;

function isUserExecutable(mode: number): boolean {
  return (mode & USER_EXEC_BIT) !== 0;
}

type RawKind = "file" | "directory" | "symlink";

// Classifies a single directory entry on its own terms, independent of
// whichever of readdir's Dirent flags or an lstat happens to answer first.
// Two things a naive `dirent.isX()` chain gets wrong, both closed here:
//   - Dirent's type flags can all be false when the underlying filesystem
//     doesn't populate d_type (Node reports UV_DIRENT_UNKNOWN — documented
//     for network filesystems and some older local ones). Falling back to
//     `lstat`, which resolves the type directly from the inode, means a
//     symlink is still detected as a symlink even when Dirent didn't say so.
//   - `isFile`/`isDirectory`/`isSymbolicLink` are not exhaustive: FIFOs,
//     sockets, character/block devices, and a still-unrecognized kind after
//     the lstat fallback are all possible. Silently falling through for any
//     of them would make the comparison quietly cover less than it claims
//     to, so the final branch fails loudly instead, naming the path and
//     making the omission a visible, actionable error rather than a gap
//     nothing reports.
async function classifyRaw(dirent: Dirent, full: string): Promise<RawKind> {
  if (dirent.isSymbolicLink()) return "symlink";
  if (dirent.isDirectory()) return "directory";
  if (dirent.isFile()) return "file";

  const lst = await fs.lstat(full);
  if (lst.isSymbolicLink()) return "symlink";
  if (lst.isDirectory()) return "directory";
  if (lst.isFile()) return "file";

  throw new Error(`unsupported entry kind at ${full}`);
}

// Walks a source-of-truth tree exactly the way `fs.cp(..., { dereference:
// true })` sees it: a symlinked file or directory is resolved to the real
// content/mode it points at — the same resolution `sync-plugin-skill.ts`
// performs on copy. Directories are recorded as entries in their own right,
// not merely recursed into: a symlink to an *empty* directory would
// otherwise contribute nothing to the comparison at all, so omitting its
// dereferenced counterpart from the copy would pass unnoticed.
async function walkDereferenced(root: string, dir: string = root): Promise<Map<string, Entry>> {
  const dirents = await fs.readdir(dir, { withFileTypes: true });
  const out = new Map<string, Entry>();
  for (const dirent of dirents) {
    const full = path.join(dir, dirent.name);
    const rel = path.relative(root, full);
    const kind = await classifyRaw(dirent, full);

    if (kind === "symlink") {
      const target = await fs.stat(full); // follows the symlink — the dereference
      if (target.isDirectory()) {
        out.set(rel, { kind: "directory" });
        for (const [k, v] of await walkDereferenced(root, full)) out.set(k, v);
      } else if (target.isFile()) {
        out.set(rel, { kind: "file", content: await fs.readFile(full, "utf8"), executable: isUserExecutable(target.mode) });
      } else {
        throw new Error(`unsupported entry kind at ${full} (symlink target is neither a file nor a directory)`);
      }
      continue;
    }

    if (kind === "directory") {
      out.set(rel, { kind: "directory" });
      for (const [k, v] of await walkDereferenced(root, full)) out.set(k, v);
      continue;
    }

    // kind === "file"
    const stat = await fs.stat(full);
    out.set(rel, { kind: "file", content: await fs.readFile(full, "utf8"), executable: isUserExecutable(stat.mode) });
  }
  return out;
}

// Walks a generated copy literally: a symlink is reported by path, never
// traversed or dereferenced. `sync` must never produce one in the payload —
// a symlinked directory inside a plugin payload is the specific defect
// measured to make Codex silently drop the skill — so the mere presence of
// a symlink here is the failure, independent of what it points at. Uses the
// same classifyRaw as the source side, so a filesystem that reports unknown
// entry types is treated identically on both sides instead of the two
// disagreeing about what an identical tree contains.
async function walkLiteral(
  root: string,
  dir: string = root,
): Promise<{ entries: Map<string, Entry>; symlinks: string[] }> {
  const dirents = await fs.readdir(dir, { withFileTypes: true });
  const entries = new Map<string, Entry>();
  const symlinks: string[] = [];
  for (const dirent of dirents) {
    const full = path.join(dir, dirent.name);
    const rel = path.relative(root, full);
    const kind = await classifyRaw(dirent, full);

    if (kind === "symlink") {
      symlinks.push(rel);
      continue;
    }

    if (kind === "directory") {
      entries.set(rel, { kind: "directory" });
      const sub = await walkLiteral(root, full);
      for (const [k, v] of sub.entries) entries.set(k, v);
      symlinks.push(...sub.symlinks);
      continue;
    }

    // kind === "file"
    const stat = await fs.stat(full);
    entries.set(rel, { kind: "file", content: await fs.readFile(full, "utf8"), executable: isUserExecutable(stat.mode) });
  }
  return { entries, symlinks };
}

// Shared by the real payload check below and by the fixture-driven tests
// that prove each failure mode actually fires.
async function expectSkillCopyMatches(srcRoot: string, copyRoot: string): Promise<void> {
  const src = await walkDereferenced(srcRoot);
  const copy = await walkLiteral(copyRoot);

  // Any symlink in the copy fails outright, regardless of target or name.
  expect(copy.symlinks).toEqual([]);

  // Same entry set in both directions — files AND directories — catches a
  // (dereferenced) source entry missing from the copy, and a stray entry
  // present only in the copy.
  expect([...copy.entries.keys()].sort()).toEqual([...src.keys()].sort());

  for (const [rel, srcEntry] of src) {
    const copyEntry = copy.entries.get(rel);
    expect(copyEntry?.kind).toBe(srcEntry.kind);
    if (srcEntry.kind === "file" && copyEntry?.kind === "file") {
      expect(copyEntry.content).toBe(srcEntry.content);
      expect(copyEntry.executable).toBe(srcEntry.executable);
    }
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

// The two plugin manifests look like they should agree, and they deliberately do not.
// Claude Code auto-discovers hooks/hooks.json by convention -- a manifest.hooks entry
// pointing at that same path collides with the auto-load and made a real `claude plugin
// install` against this exact payload fail outright ("Duplicate hooks file detected"),
// confirmed on the real Claude Code CLI, not just reasoned about. Codex has no such
// auto-discovery for either hooks or skills, so its manifest must declare both explicitly --
// an undeclared skills/ directory is silently dropped, the same failure mode as a symlinked
// one. A future contributor "tidying" these two manifests into agreement would silently
// reintroduce the install-blocking bug; this test is what makes that edit fail instead.
describe("plugin manifest hook/skill declaration is intentionally asymmetric", () => {
  it("Claude Code manifest has no `hooks` key -- declaring one collides with Claude Code's own hooks/hooks.json auto-discovery and breaks install", async () => {
    const cc = await readJson("plugins/vericontext/.claude-plugin/plugin.json");
    expect(cc.hooks).toBeUndefined();
  });

  it("Codex manifest declares both `hooks` and `skills` -- Codex has no auto-discovery convention for either, unlike Claude Code", async () => {
    const codex = await readJson("plugins/vericontext/.codex-plugin/plugin.json");
    expect(codex.hooks).toBe("./hooks/codex-hooks.json");
    expect(codex.skills).toBe("./skills/");
  });
});

// MCP was removed in 0.3.0 (docs/adr/0002-cli-is-the-interface-mcp-is-not.md). It could
// only ever be advisory — hooks cannot call MCP tools — so it duplicated the shell CLI's
// reach without adding enforcement, in a tool whose whole claim is that advice does not
// hold. This guards the removal from being quietly undone: re-adding a server means
// re-opening that ADR, not just re-adding a file.
describe("no MCP surface anywhere", () => {
  it("neither plugin manifest registers a server and no mcp config ships", async () => {
    const cc = await readJson("plugins/vericontext/.claude-plugin/plugin.json");
    const codex = await readJson("plugins/vericontext/.codex-plugin/plugin.json");
    expect(cc.mcpServers).toBeUndefined();
    expect(codex.mcpServers).toBeUndefined();
    for (const f of ["plugins/vericontext/.mcp.json", "plugins/vericontext/.codex-mcp.json"]) {
      await expect(fs.stat(path.resolve(f))).rejects.toThrow();
    }
  });

  it("the CLI exposes no mcp subcommand and the package carries no MCP dependency", async () => {
    const pkg = await readJson("package.json");
    const deps = [
      ...Object.keys((pkg.dependencies ?? {}) as Record<string, string>),
      ...Object.keys((pkg.devDependencies ?? {}) as Record<string, string>),
    ];
    expect(deps).not.toContain("@modelcontextprotocol/sdk");
    expect(deps).not.toContain("zod");
    expect(pkg.keywords).not.toContain("mcp");

    // Assert against the built CLI rather than the source: the shipped artifact is what
    // a user's `npx vericontext mcp` would reach, and a stale dist is exactly the drift
    // worth catching.
    const help = await fs.readFile(path.resolve("dist/cli.js"), "utf8");
    expect(help).not.toContain("Run MCP server over stdio");
    await expect(fs.stat(path.resolve("src/mcp"))).rejects.toThrow();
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

  it("fails when a source symlink to an empty directory has no dereferenced counterpart in the copy", async () => {
    // Recursing into an empty directory contributes zero entries on its
    // own, so without recording the directory itself, omitting its
    // dereferenced counterpart from the copy would leave nothing to
    // compare and the omission would pass unnoticed.
    await withTempTrees(async (src, copy) => {
      const emptyDir = path.join(src, "emptydir");
      await fs.mkdir(emptyDir, { recursive: true });
      await fs.symlink(emptyDir, path.join(src, "linkdir"));

      // A sync that copied the literal (empty) directory but dropped the
      // symlinked one entirely.
      await fs.mkdir(path.join(copy, "emptydir"), { recursive: true });

      await expect(expectSkillCopyMatches(src, copy)).rejects.toThrow();
    });
  });

  it("detects a copy-side symlink via the lstat fallback when Dirent's type flags are unset", async () => {
    // On a filesystem that doesn't populate d_type (Node surfaces this as
    // UV_DIRENT_UNKNOWN — documented for some network filesystems), a
    // Dirent's isFile()/isDirectory()/isSymbolicLink() are all false even
    // for a real symlink. This filesystem's real Dirents already report
    // symlinks correctly, so a hand-built stand-in exercises the fallback
    // that a blind Dirent would otherwise require: classifyRaw must still
    // resolve the true kind via `lstat` on the path itself.
    await withTempTrees(async (_src, copy) => {
      await fs.mkdir(copy, { recursive: true });
      await fs.writeFile(path.join(copy, "a.md"), "hi\n", "utf8");
      const linkPath = path.join(copy, "stray-link.md");
      await fs.symlink(path.join(copy, "a.md"), linkPath);

      const blindDirent = {
        name: "stray-link.md",
        isFile: () => false,
        isDirectory: () => false,
        isSymbolicLink: () => false,
        isBlockDevice: () => false,
        isCharacterDevice: () => false,
        isFIFO: () => false,
        isSocket: () => false,
      } as unknown as Dirent;

      await expect(classifyRaw(blindDirent, linkPath)).resolves.toBe("symlink");
    });
  });

  it("fails loudly, naming the path, on an unsupported entry kind (a FIFO)", async () => {
    // FIFOs, sockets, and device files fall through all of isFile/
    // isDirectory/isSymbolicLink on both the Dirent and the lstat fallback.
    // The comparison must refuse to silently skip them.
    await withTempTrees(async (src, copy) => {
      await fs.writeFile(path.join(src, "a.md"), "hi\n", "utf8");
      await fs.mkdir(copy, { recursive: true });
      await fs.writeFile(path.join(copy, "a.md"), "hi\n", "utf8");

      const fifoPath = path.join(copy, "weird.fifo");
      await execFileAsync("mkfifo", [fifoPath]);
      try {
        await expect(expectSkillCopyMatches(src, copy)).rejects.toThrow(
          /unsupported entry kind at .*weird\.fifo/,
        );
      } finally {
        // A FIFO is unlinked like any other directory entry — no process
        // ever opens it for read or write, so nothing blocks on the two
        // ends of the pipe connecting. withTempTrees's own cleanup would
        // remove it too, but this keeps the fixture's lifetime explicit and
        // scoped to this test regardless.
        await fs.rm(fifoPath, { force: true });
      }
    });
  });
});
