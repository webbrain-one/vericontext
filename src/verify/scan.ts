import fs from "node:fs/promises";
import path from "node:path";

export const SCAN_EXCLUDED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".claude", ".serena", ".sisyphus", ".superpowers", "superpowers"]);

export const VCTX_TOKEN_PREFIX = "[[vctx";

async function walk(root: string, dir: string, found: string[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const absolutePath = path.join(dir, entry.name);

    if (entry.isSymbolicLink()) {
      continue;
    }

    if (entry.isDirectory()) {
      if (SCAN_EXCLUDED_DIRS.has(entry.name)) {
        continue;
      }
      await walk(root, absolutePath, found);
      continue;
    }

    if (!entry.isFile() || !entry.name.endsWith(".md")) {
      continue;
    }

    let text: string;
    try {
      text = await fs.readFile(absolutePath, "utf8");
    } catch {
      continue;
    }

    if (!text.includes(VCTX_TOKEN_PREFIX)) {
      continue;
    }

    found.push(path.relative(root, absolutePath).split(path.sep).join("/"));
  }
}

export async function findVctxDocuments(root: string): Promise<string[]> {
  const found: string[] = [];
  await walk(path.resolve(root), path.resolve(root), found);
  return found.sort();
}
