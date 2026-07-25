import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const SCAN_EXCLUDED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage"]);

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

// Asks git for every `.md` path it considers part of the project: tracked files plus
// untracked files that are not gitignored. This is what makes a brand-new, not-yet-committed
// document get verified before it is ever added, while gitignored scratch (agent-tooling
// planning notes, local scan output, etc.) is excluded exactly the way the repository itself
// already declares via `.gitignore` -- with no directory names hardcoded in this tool.
// Returns undefined (rather than an empty array) when git cannot answer the question at all,
// so the caller can fall back to a plain filesystem walk.
async function listGitCandidates(root: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.md"],
      { maxBuffer: 10 * 1024 * 1024 },
    );
    return stdout.split("\0").filter((entry) => entry.length > 0);
  } catch {
    return undefined;
  }
}

async function collectFromRelativePaths(root: string, relativePaths: string[], found: string[]): Promise<void> {
  for (const relativePath of relativePaths) {
    const absolutePath = path.join(root, relativePath);

    let stat;
    try {
      stat = await fs.lstat(absolutePath);
    } catch {
      continue;
    }

    // git ls-files also lists tracked symlinks; skip them for the same determinism reason
    // the recursive walk does.
    if (stat.isSymbolicLink() || !stat.isFile()) {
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

    found.push(relativePath.split(path.sep).join("/"));
  }
}

export async function findVctxDocuments(root: string): Promise<string[]> {
  const resolvedRoot = path.resolve(root);
  const found: string[] = [];

  const gitCandidates = await listGitCandidates(resolvedRoot);
  if (gitCandidates !== undefined) {
    await collectFromRelativePaths(resolvedRoot, gitCandidates, found);
    return found.sort();
  }

  // Not a git work tree, git isn't installed, or the command failed for any other reason:
  // fall back to the recursive walk. Falling back scans more than git mode would, which is
  // the safe direction -- it can never hide a document that git mode would have surfaced.
  await walk(resolvedRoot, resolvedRoot, found);
  return found.sort();
}
