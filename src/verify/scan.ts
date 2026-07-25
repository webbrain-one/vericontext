import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const SCAN_EXCLUDED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage"]);

export const VCTX_TOKEN_PREFIX = "[[vctx";

// True when any directory segment of a root-relative, forward-slash path is one of
// SCAN_EXCLUDED_DIRS -- e.g. "dist/a.md" and "pkg/dist/a.md" both match on "dist". The final
// segment (the file name itself) is never checked, matching how the walk only tests directory
// names, never file names, against this set.
function hasExcludedDirSegment(relativePath: string): boolean {
  const segments = relativePath.split("/");
  return segments.slice(0, -1).some((segment) => SCAN_EXCLUDED_DIRS.has(segment));
}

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
// SCAN_EXCLUDED_DIRS is also applied here, on top of whatever git already excludes: `--cached`
// lists tracked files anywhere in the tree, including ones committed under dist/, build/, or
// coverage/, and those must be excluded here too so the walk fallback remains a strict superset
// of this mode rather than silently surfacing fewer documents.
// Returns undefined (rather than an empty array) when git cannot answer the question at all,
// so the caller can fall back to a plain filesystem walk.
async function listGitCandidates(root: string): Promise<string[] | undefined> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.md"],
      { maxBuffer: 10 * 1024 * 1024 },
    );
    return stdout
      .split("\0")
      .filter((entry) => entry.length > 0)
      .filter((entry) => !hasExcludedDirSegment(entry));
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
  // fall back to the recursive walk. Both modes exclude SCAN_EXCLUDED_DIRS, and git mode
  // additionally excludes whatever .gitignore covers, so the walk is a strict superset of
  // git mode -- falling back can only ever surface more documents, never fewer.
  await walk(resolvedRoot, resolvedRoot, found);
  return found.sort();
}
