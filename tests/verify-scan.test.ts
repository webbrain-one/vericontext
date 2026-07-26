import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { classifyCheckIgnoreExit, findVctxDocuments } from "../src/verify/scan.js";

function git(dir: string, args: string[]): void {
  execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
}

// chmod-based unreadability has no effect when running as root (root bypasses POSIX
// permission checks entirely), so those tests would pass vacuously in a root-run CI
// container. Skip rather than false-negative silently.
const isRoot = process.getuid?.() === 0;

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vcc-scan-test-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function write(dir: string, rel: string, body: string): Promise<void> {
  const abs = path.join(dir, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, body, "utf8");
}

describe("findVctxDocuments", () => {
  it("finds documents containing a citation token", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "a.md", "text <!-- [[vctx:src/x.ts#L1-L2@abcd1234]] -->\n");
      expect(await findVctxDocuments(dir)).toEqual(["a.md"]);
    });
  });

  it("finds documents containing only a structure claim", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "b.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      expect(await findVctxDocuments(dir)).toEqual(["b.md"]);
    });
  });

  it("skips markdown without any vctx token", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "plain.md", "nothing here\n");
      expect(await findVctxDocuments(dir)).toEqual([]);
    });
  });

  it("skips non-markdown files even when they carry a token", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "notes.txt", "[[vctx-exists-dir:src/]]\n");
      expect(await findVctxDocuments(dir)).toEqual([]);
    });
  });

  it("excludes node_modules, .git, dist, build, and coverage", async () => {
    await withTempDir(async (dir) => {
      for (const d of ["node_modules", ".git", "dist", "build", "coverage"]) {
        await write(dir, `${d}/x.md`, "[[vctx-exists-dir:src/]]\n");
      }
      await write(dir, "keep.md", "[[vctx-exists-dir:src/]]\n");
      expect(await findVctxDocuments(dir)).toEqual(["keep.md"]);
    });
  });

  it("recurses into nested directories and returns sorted forward-slash paths", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "z/deep/c.md", "[[vctx-exists-dir:src/]]\n");
      await write(dir, "a/b.md", "[[vctx-exists-dir:src/]]\n");
      expect(await findVctxDocuments(dir)).toEqual(["a/b.md", "z/deep/c.md"]);
    });
  });

  it("skips symlinked entries", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "real.md", "[[vctx-exists-dir:src/]]\n");
      await fs.symlink(path.join(dir, "real.md"), path.join(dir, "link.md"));
      expect(await findVctxDocuments(dir)).toEqual(["real.md"]);
    });
  });

  it("returns an empty list for a missing root", async () => {
    expect(await findVctxDocuments("/nonexistent-vcc-scan-root")).toEqual([]);
  });
});

import { verifyWorkspaceAll } from "../src/verify/workspace.js";

describe("verifyWorkspaceAll", () => {
  it("reports ok with zero documents when none carry tokens", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "plain.md", "nothing\n");
      const result = await verifyWorkspaceAll(dir);
      expect(result.ok).toBe(true);
      expect(result.docs_total).toBe(0);
      expect(result.docs_failed).toBe(0);
    });
  });

  it("passes when every claim in every document holds", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "src/keep.ts", "x\n");
      await write(dir, "doc.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      const result = await verifyWorkspaceAll(dir);
      expect(result.ok).toBe(true);
      expect(result.docs_total).toBe(1);
      expect(result.docs[0]?.path).toBe("doc.md");
    });
  });

  it("fails the whole run when one document has a broken claim", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "src/keep.ts", "x\n");
      await write(dir, "good.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      await write(dir, "bad.md", "<!-- [[vctx-exists-dir:nope/]] -->\n");
      const result = await verifyWorkspaceAll(dir);
      expect(result.ok).toBe(false);
      expect(result.docs_total).toBe(2);
      expect(result.docs_ok).toBe(1);
      expect(result.docs_failed).toBe(1);
      expect(result.docs.find((d) => d.path === "bad.md")?.ok).toBe(false);
    });
  });

  it("serializes ok as the first key so a prefix match is reliable", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "src/keep.ts", "x\n");
      await write(dir, "good.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      await write(dir, "bad.md", "<!-- [[vctx-exists-dir:nope/]] -->\n");
      const json = JSON.stringify(await verifyWorkspaceAll(dir));
      expect(json.startsWith('{"ok":false')).toBe(true);
    });
  });

  it("serializes ok as true first when every document passes", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "src/keep.ts", "x\n");
      await write(dir, "good.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      const json = JSON.stringify(await verifyWorkspaceAll(dir));
      expect(json.startsWith('{"ok":true')).toBe(true);
    });
  });

  it("fails with file_missing for a root that does not exist", async () => {
    const result = await verifyWorkspaceAll("/definitely/not/a/real/vcc-root-xyz");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("file_missing");
    expect(result.docs_total).toBe(0);
  });

  it("fails with not_dir when root is a file rather than a directory", async () => {
    await withTempDir(async (dir) => {
      const filePath = path.join(dir, "not-a-directory.md");
      await fs.writeFile(filePath, "hello\n", "utf8");
      const result = await verifyWorkspaceAll(filePath);
      expect(result.ok).toBe(false);
      expect(result.reason).toBe("not_dir");
      expect(result.docs_total).toBe(0);
    });
  });

  it("still reports ok:true for a real, empty directory with nothing to check", async () => {
    // A valid root with zero vctx documents is a legitimate clean result,
    // not a failure - must not be conflated with "cannot check".
    await withTempDir(async (dir) => {
      const result = await verifyWorkspaceAll(dir);
      expect(result.ok).toBe(true);
      expect(result.reason).toBeUndefined();
      expect(result.docs_total).toBe(0);
    });
  });

  it("serializes a file_missing failure with ok first, then reason", async () => {
    const json = JSON.stringify(await verifyWorkspaceAll("/definitely/not/a/real/vcc-root-xyz"));
    expect(json.startsWith('{"ok":false,"reason":"file_missing"')).toBe(true);
  });

  // "Cannot check" vs "nothing to check": a root that exists and is a directory (so it
  // passes statRoot) but cannot actually be enumerated must still fail, not report the
  // silence from an unreadable subtree as a clean run.
  it.skipIf(isRoot)("fails when the root itself exists but cannot be read", async () => {
    await withTempDir(async (dir) => {
      await fs.chmod(dir, 0o000);
      try {
        const result = await verifyWorkspaceAll(dir);
        expect(result.ok).toBe(false);
        expect(result.docs.find((d) => d.path === ".")?.reason).toBe("unreadable");
      } finally {
        await fs.chmod(dir, 0o700);
      }
    });
  });

  it.skipIf(isRoot)(
    "fails when a subdirectory inside a readable root cannot be read, rather than reporting a clean run",
    async () => {
      await withTempDir(async (dir) => {
        await write(dir, "good.md", "<!-- [[vctx-exists-dir:.]] -->\n");
        await fs.mkdir(path.join(dir, "secret"));
        await fs.chmod(path.join(dir, "secret"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "secret")?.reason).toBe("unreadable");
        } finally {
          await fs.chmod(path.join(dir, "secret"), 0o700);
        }
      });
    },
  );

  it.skipIf(isRoot)(
    "fails when a specific .md file the walk can see cannot be read (not just an unenumerable directory)",
    async () => {
      await withTempDir(async (dir) => {
        await write(dir, "secret.md", "<!-- [[vctx-exists-dir:.]] -->\n");
        await fs.chmod(path.join(dir, "secret.md"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "secret.md")?.reason).toBe("unreadable");
        } finally {
          await fs.chmod(path.join(dir, "secret.md"), 0o700);
        }
      });
    },
  );

  it("fails when a document git listed is no longer readable on disk", async () => {
    await withTempDir(async (dir) => {
      git(dir, ["init", "-q"]);
      await write(dir, "tracked.md", "<!-- [[vctx-exists-dir:.]] -->\n");
      git(dir, ["add", "tracked.md"]);
      // Staged into git's index (ls-files --cached lists it without needing a commit, the
      // same convention the git-mode tests below already rely on), then removed from the
      // working tree so lstat fails on the path git still lists as tracked.
      await fs.rm(path.join(dir, "tracked.md"));
      const result = await verifyWorkspaceAll(dir);
      expect(result.ok).toBe(false);
      expect(result.docs.find((d) => d.path === "tracked.md")?.reason).toBe("unreadable");
    });
  });

  it("stays ok:true when the only entry present is a symlink", async () => {
    // Skipping a symlink is a deliberate choice, not a failed read, and must stay silent -
    // it must not be reported as "unreadable" the way a real permission or I/O failure is.
    await withTempDir(async (dir) => {
      await write(dir, "real.md", "<!-- [[vctx-exists-dir:.]] -->\n");
      await fs.symlink(path.join(dir, "real.md"), path.join(dir, "link.md"));
      await fs.rm(path.join(dir, "real.md"));
      const result = await verifyWorkspaceAll(dir);
      expect(result.ok).toBe(true);
      expect(result.docs_total).toBe(0);
    });
  });

  // git's own candidate listing has no way to report a directory it could not even look
  // inside while discovering untracked files - it just omits whatever might be there, and
  // that silence is indistinguishable from "there was nothing there" unless something else
  // checks. A separate readability sweep (reusing the fallback walk's own readdir-failure
  // detection) closes that gap; git check-ignore then confirms this directory isn't one git
  // mode would have skipped anyway. This is a real fixture (real git repo, real chmod 000
  // directory, a real untracked token-bearing document inside it), asserting
  // verifyWorkspaceAll's actual output, not any parser: nothing here depends on a git
  // diagnostic's wording surviving unchanged.
  it.skipIf(isRoot)(
    "fails when an untracked document sits inside a directory git could not open while scanning for untracked files",
    async () => {
      await withTempDir(async (dir) => {
        git(dir, ["init", "-q"]);
        await write(dir, "src/keep.ts", "x\n");
        await write(dir, "tracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        git(dir, ["add", "tracked.md", "src/keep.ts"]);
        await write(dir, "hidden/untracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        await fs.chmod(path.join(dir, "hidden"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "hidden")?.reason).toBe("unreadable");
        } finally {
          await fs.chmod(path.join(dir, "hidden"), 0o700);
        }
      });
    },
  );

  // The one direction this tool must not drift: a directory git mode would never have
  // looked in anyway (gitignored) failing to open must not become a false failure. Agent
  // tooling directories (.codex/, .claude/, .omo/, ...) are commonly gitignored and
  // commonly have odd permissions, so this is not a contrived case.
  it.skipIf(isRoot)("does not fail when an unreadable directory is gitignored", async () => {
    await withTempDir(async (dir) => {
      git(dir, ["init", "-q"]);
      await write(dir, "src/keep.ts", "x\n");
      await write(dir, ".gitignore", "hidden/\n");
      await write(dir, "tracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      git(dir, ["add", "tracked.md", "src/keep.ts", ".gitignore"]);
      await write(dir, "hidden/untracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
      await fs.chmod(path.join(dir, "hidden"), 0o000);
      try {
        const result = await verifyWorkspaceAll(dir);
        expect(result.ok).toBe(true);
        expect(result.docs.find((d) => d.path === "hidden")).toBeUndefined();
      } finally {
        await fs.chmod(path.join(dir, "hidden"), 0o700);
      }
    });
  });

  // The case the old stderr-parsing mechanism got wrong: git's own warning text was always
  // repo-root-relative regardless of `-C`, while its stdout (and this sweep) are relative to
  // whatever root was actually scanned. Scanning a subdirectory of a larger repo -
  // `--root packages/foo` in a monorepo - must name the unreadable directory relative to
  // that scan root, not the repository's top-level root.
  it.skipIf(isRoot)(
    "names a path relative to the scan root, not the repository root, when scanning a subdirectory",
    async () => {
      await withTempDir(async (dir) => {
        git(dir, ["init", "-q"]);
        await write(dir, "packages/foo/src/keep.ts", "x\n");
        await write(dir, "packages/foo/tracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        git(dir, ["add", "packages/foo/tracked.md", "packages/foo/src/keep.ts"]);
        await write(dir, "packages/foo/locked/untracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        const scanRoot = path.join(dir, "packages", "foo");
        await fs.chmod(path.join(scanRoot, "locked"), 0o000);
        try {
          const result = await verifyWorkspaceAll(scanRoot);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "locked")?.reason).toBe("unreadable");
          expect(result.docs.some((d) => d.path.includes("packages"))).toBe(false);
        } finally {
          await fs.chmod(path.join(scanRoot, "locked"), 0o700);
        }
      });
    },
  );

  it.skipIf(isRoot)(
    "reports both the tracked file and the directory when a tracked document's directory becomes unreadable",
    async () => {
      // git's index still lists a tracked path regardless of the working tree's current
      // permissions, so collectFromRelativePaths' own lstat failure names the file; git's
      // separate --others directory walk also warns about the same directory it cannot
      // open. Both are real, independent signals (a known-affected file vs. an
      // unenumerable directory that might hide more), so both are expected to appear -
      // not a bug to deduplicate away.
      await withTempDir(async (dir) => {
        git(dir, ["init", "-q"]);
        await write(dir, "hidden/tracked.md", "<!-- [[vctx-exists-dir:.]] -->\n");
        git(dir, ["add", "hidden/tracked.md"]);
        await fs.chmod(path.join(dir, "hidden"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "hidden/tracked.md")?.reason).toBe("unreadable");
          expect(result.docs.find((d) => d.path === "hidden")?.reason).toBe("unreadable");
          expect(result.docs_total).toBe(2);
          expect(result.docs_failed).toBe(2);
        } finally {
          await fs.chmod(path.join(dir, "hidden"), 0o700);
        }
      });
    },
  );

  // The predicate for "should the sweep report this" is not "is it gitignored" but "would
  // git mode have looked there at all" - and git mode never looks inside a nested
  // repository (a submodule, a vendored checkout, anything with its own .git). Measured
  // directly before writing this test: `git ls-files` on the outer repo lists nothing from
  // inside `inner/`, and `git check-ignore` reports `inner/locked` as NOT ignored (exit 1) -
  // so without the boundary rule this would still (wrongly) be reported.
  it.skipIf(isRoot)(
    "does not fail when an unreadable directory is inside a nested repository",
    async () => {
      await withTempDir(async (dir) => {
        git(dir, ["init", "-q"]);
        await write(dir, "src/keep.ts", "x\n");
        await write(dir, "top.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        git(dir, ["add", "top.md", "src/keep.ts"]);
        await write(dir, "inner/locked/untracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        git(path.join(dir, "inner"), ["init", "-q"]);
        await fs.chmod(path.join(dir, "inner", "locked"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(true);
          expect(result.docs.some((d) => d.path.includes("inner"))).toBe(false);
        } finally {
          await fs.chmod(path.join(dir, "inner", "locked"), 0o700);
        }
      });
    },
  );

  // Direct contrast with the nested-repository case above, using the same shape of fixture:
  // an unreadable directory that is NOT inside any nested repository must still fail. The
  // boundary rule must be scoped to actual repository boundaries, not swallow unreadable
  // directories generally.
  it.skipIf(isRoot)(
    "still fails when an unreadable directory in the outer repository is not part of a nested repository",
    async () => {
      await withTempDir(async (dir) => {
        git(dir, ["init", "-q"]);
        await write(dir, "src/keep.ts", "x\n");
        await write(dir, "top.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        git(dir, ["add", "top.md", "src/keep.ts"]);
        await write(dir, "locked/untracked.md", "<!-- [[vctx-exists-dir:src/]] -->\n");
        await fs.chmod(path.join(dir, "locked"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "locked")?.reason).toBe("unreadable");
        } finally {
          await fs.chmod(path.join(dir, "locked"), 0o700);
        }
      });
    },
  );

  // The non-git fallback has no enclosing repository, so it has no boundary to respect: a
  // .git entry is just an ordinary (excluded-by-name only via SCAN_EXCLUDED_DIRS' own ".git"
  // entry, which matters for a *directory* named ".git", not a file) part of the tree, and
  // an unreadable directory underneath one must still be found and reported, unlike git
  // mode's sweep above.
  it.skipIf(isRoot)(
    "the non-git fallback still reports an unreadable directory even inside a nested .git-bearing directory",
    async () => {
      await withTempDir(async (dir) => {
        // No `git(dir, ["init", "-q"])` here - deliberately outside a git work tree, so
        // scanVctxDocuments falls back to the walk.
        await write(dir, "top.md", "<!-- [[vctx-exists-dir:sub/]] -->\n");
        await write(dir, "sub/locked/placeholder.md", "x\n");
        // A `.git` file (not a directory) makes `sub` look like a submodule's working tree
        // without actually being tracked by any repository - proving the fallback applies
        // no boundary logic at all, not just that it never happens to trigger one.
        await fs.writeFile(path.join(dir, "sub", ".git"), "gitdir: ../elsewhere\n", "utf8");
        await fs.chmod(path.join(dir, "sub", "locked"), 0o000);
        try {
          const result = await verifyWorkspaceAll(dir);
          expect(result.ok).toBe(false);
          expect(result.docs.find((d) => d.path === "sub/locked")?.reason).toBe("unreadable");
        } finally {
          await fs.chmod(path.join(dir, "sub", "locked"), 0o700);
        }
      });
    },
  );
});

describe("classifyCheckIgnoreExit", () => {
  it("treats exit code 1 as the ordinary 'nothing is ignored' result, not a failure", () => {
    expect(classifyCheckIgnoreExit(1)).toBe("none-ignored");
  });

  it("treats any other exit code, or a non-numeric error code, as 'could not ask'", () => {
    expect(classifyCheckIgnoreExit(0)).toBe("could-not-ask");
    expect(classifyCheckIgnoreExit(128)).toBe("could-not-ask");
    expect(classifyCheckIgnoreExit("ENOENT")).toBe("could-not-ask");
    expect(classifyCheckIgnoreExit(undefined)).toBe("could-not-ask");
  });
});

describe("findVctxDocuments in a git work tree", () => {
  it("returns the tracked document but not one inside a gitignored directory", async () => {
    await withTempDir(async (dir) => {
      git(dir, ["init", "-q"]);
      await write(dir, ".gitignore", "scratch/\n");
      await write(dir, "scratch/ignored.md", "[[vctx-exists-dir:src/]]\n");
      await write(dir, "tracked.md", "[[vctx-exists-dir:src/]]\n");
      git(dir, ["add", "tracked.md"]);
      expect(await findVctxDocuments(dir)).toEqual(["tracked.md"]);
    });
  });

  it("returns an untracked-but-not-ignored document and excludes an untracked-but-ignored one", async () => {
    await withTempDir(async (dir) => {
      git(dir, ["init", "-q"]);
      await write(dir, ".gitignore", "ignored.md\n");
      await write(dir, "ignored.md", "[[vctx-exists-dir:src/]]\n");
      await write(dir, "untracked.md", "[[vctx-exists-dir:src/]]\n");
      expect(await findVctxDocuments(dir)).toEqual(["untracked.md"]);
    });
  });

  it("excludes a tracked document under dist/ and a gitignored document elsewhere, while returning an unrelated tracked document", async () => {
    await withTempDir(async (dir) => {
      git(dir, ["init", "-q"]);
      await write(dir, ".gitignore", "scratch/\n");
      await write(dir, "dist/x.md", "[[vctx-exists-dir:src/]]\n");
      await write(dir, "scratch/notes.md", "[[vctx-exists-dir:src/]]\n");
      await write(dir, "tracked.md", "[[vctx-exists-dir:src/]]\n");
      git(dir, ["add", "dist/x.md", "tracked.md"]);
      // dist/x.md is absent because of the SCAN_EXCLUDED_DIRS segment filter (it is tracked,
      // so only git mode's own filtering keeps it out). scratch/notes.md is absent because git
      // mode never surfaces it in the first place (untracked and gitignored) -- the walk
      // fallback does not consult .gitignore at all, so if git mode were disabled and this
      // fell back to the walk, scratch/notes.md would leak into the result and this assertion
      // would fail. tracked.md is asserted present so the test cannot pass by returning nothing.
      expect(await findVctxDocuments(dir)).toEqual(["tracked.md"]);
    });
  });
});

describe("findVctxDocuments outside a git work tree", () => {
  it("falls back to the recursive walk and still finds the document", async () => {
    await withTempDir(async (dir) => {
      await write(dir, "doc.md", "[[vctx-exists-dir:src/]]\n");
      expect(await findVctxDocuments(dir)).toEqual(["doc.md"]);
    });
  });
});
