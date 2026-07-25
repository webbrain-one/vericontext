import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { findVctxDocuments } from "../src/verify/scan.js";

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
