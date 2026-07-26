import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import type { ErrorReason } from "../types.js";

const execFileAsync = promisify(execFile);

export const SCAN_EXCLUDED_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage"]);

export const VCTX_TOKEN_PREFIX = "[[vctx";

// A path this scan was asked to look at (a directory it descended into, or a file git's
// index says is tracked) but could not actually read -- as opposed to a path it chose not
// to read (a symlink, a non-.md file). That distinction is the whole point of this type:
// "chose not to check" must stay silent; "tried and failed" must not.
export interface UnreadablePath {
  path: string;
  reason: ErrorReason;
}

export interface ScanResult {
  paths: string[];
  unreadable: UnreadablePath[];
}

// True when any directory segment of a root-relative, forward-slash path is one of
// SCAN_EXCLUDED_DIRS -- e.g. "dist/a.md" and "pkg/dist/a.md" both match on "dist". The final
// segment (the file name itself) is never checked, matching how the walk only tests directory
// names, never file names, against this set.
function hasExcludedDirSegment(relativePath: string): boolean {
  const segments = relativePath.split("/");
  return segments.slice(0, -1).some((segment) => SCAN_EXCLUDED_DIRS.has(segment));
}

// Same idea as hasExcludedDirSegment, but for a path that is itself a directory (every
// segment counts, unlike a file path's last segment, which is a filename and never checked).
function isOrContainsExcludedDir(relativeDirPath: string): boolean {
  return relativeDirPath.split("/").some((segment) => SCAN_EXCLUDED_DIRS.has(segment));
}

async function walk(root: string, dir: string, found: string[], problems: UnreadablePath[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    // Cannot enumerate this directory at all (permission denied, or -- for the very first
    // call, where dir === root -- an unreadable root). This is "tried and failed", not
    // "chose not to check": every file that might be inside is invisible to us, so the
    // caller must not read that silence as "nothing to check here". "." stands in for the
    // root itself, since path.relative(root, root) is "".
    problems.push({ path: path.relative(root, dir) || ".", reason: "unreadable" });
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
      await walk(root, absolutePath, found, problems);
      continue;
    }

    if (!entry.isFile() || !entry.name.endsWith(".md")) {
      continue;
    }

    let text: string;
    try {
      text = await fs.readFile(absolutePath, "utf8");
    } catch {
      // readdir could see this file's directory entry, so this is a real, present .md file
      // we were unable to read (e.g. its own permissions deny it) -- not a file we chose to
      // skip. Same "tried and failed" reasoning as the readdir catch above.
      problems.push({ path: path.relative(root, absolutePath).split(path.sep).join("/"), reason: "unreadable" });
      continue;
    }

    if (!text.includes(VCTX_TOKEN_PREFIX)) {
      continue;
    }

    found.push(path.relative(root, absolutePath).split(path.sep).join("/"));
  }
}

// git prints this to stderr -- not stdout -- for a directory it could not open while
// walking the working tree for `--others` (untracked file discovery); it is a warning, not
// a fatal error, so `ls-files` still exits 0 and simply omits whatever untracked documents
// might be inside. Left unparsed, that omission is indistinguishable from "nothing there",
// which is exactly the gap this whole file exists to close. Quoted, with a trailing slash
// git always adds for a directory. Matched with a plain string check on `LC_ALL=C` output
// rather than trusting locale-dependent wording to stay put.
const GIT_UNREADABLE_DIR_PREFIX = "could not open directory '";

// Every "could not open directory '<path>':" warning in stderr, path extracted and
// normalized the same way every other path in this file is: root-relative (git already
// reports it that way for a `-C root` invocation), forward slashes, no trailing slash (git
// always adds one for a directory; every other entry in `unreadable`/`found` omits it, so
// this strips it too rather than being the one inconsistent shape). Excluded-dir segments
// are dropped for the same reason candidate files are: a directory this tool would never
// have scanned anyway (node_modules, dist, ...) failing to open is not this tool's problem.
function parseUnreadableDirs(stderr: string): string[] {
  const dirs: string[] = [];
  for (const line of stderr.split("\n")) {
    const start = line.indexOf(GIT_UNREADABLE_DIR_PREFIX);
    if (start === -1) {
      continue;
    }
    const afterQuote = line.slice(start + GIT_UNREADABLE_DIR_PREFIX.length);
    const end = afterQuote.indexOf("'");
    if (end === -1) {
      continue;
    }
    const normalized = afterQuote
      .slice(0, end)
      .replace(/\/+$/, "")
      .split(path.sep)
      .join("/");
    if (normalized.length > 0 && !isOrContainsExcludedDir(normalized)) {
      dirs.push(normalized);
    }
  }
  return dirs;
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
async function listGitCandidates(
  root: string,
): Promise<{ candidates: string[]; unreadableDirs: string[] } | undefined> {
  try {
    const { stdout, stderr } = await execFileAsync(
      "git",
      ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", "*.md"],
      // Spread process.env rather than replacing it -- an env object that doesn't include
      // PATH breaks git resolution entirely, the same bug this task already found once.
      // LC_ALL=C pins the warning below to English so parsing it doesn't depend on the
      // invoking user's locale.
      { maxBuffer: 10 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } },
    );
    const candidates = stdout
      .split("\0")
      .filter((entry) => entry.length > 0)
      .filter((entry) => !hasExcludedDirSegment(entry));
    return { candidates, unreadableDirs: parseUnreadableDirs(stderr) };
  } catch {
    return undefined;
  }
}

async function collectFromRelativePaths(
  root: string,
  relativePaths: string[],
  found: string[],
  problems: UnreadablePath[],
): Promise<void> {
  for (const relativePath of relativePaths) {
    const absolutePath = path.join(root, relativePath);
    const normalizedRelativePath = relativePath.split(path.sep).join("/");

    let stat;
    try {
      stat = await fs.lstat(absolutePath);
    } catch {
      // git's index says this path is tracked, but the working tree disagrees (removed,
      // permission denied, or some other stat failure) -- a path we were told to check and
      // could not, not one we chose to skip.
      problems.push({ path: normalizedRelativePath, reason: "unreadable" });
      continue;
    }

    // git ls-files also lists tracked symlinks; skip them for the same determinism reason
    // the recursive walk does. This is a deliberate skip, not a failed read, so it stays silent.
    if (stat.isSymbolicLink() || !stat.isFile()) {
      continue;
    }

    let text: string;
    try {
      text = await fs.readFile(absolutePath, "utf8");
    } catch {
      // The path exists and is a regular file (the lstat above already confirmed that), but
      // reading its contents failed -- e.g. its permissions deny it. Tried and failed, not
      // chosen to skip.
      problems.push({ path: normalizedRelativePath, reason: "unreadable" });
      continue;
    }

    if (!text.includes(VCTX_TOKEN_PREFIX)) {
      continue;
    }

    found.push(normalizedRelativePath);
  }
}

// Does the same discovery findVctxDocuments does, but also reports every path along the way
// that this scan was asked to read and could not (see UnreadablePath). verifyWorkspaceAll
// uses this, not findVctxDocuments, so it can turn "cannot check" into a real failure instead
// of a silent, indistinguishable "nothing to check".
export async function scanVctxDocuments(root: string): Promise<ScanResult> {
  const resolvedRoot = path.resolve(root);
  const found: string[] = [];
  const problems: UnreadablePath[] = [];

  const gitResult = await listGitCandidates(resolvedRoot);
  if (gitResult !== undefined) {
    await collectFromRelativePaths(resolvedRoot, gitResult.candidates, found, problems);
    // git's own warning for a directory it could not open while looking for untracked
    // files (see parseUnreadableDirs) - the untracked-document counterpart to the
    // tracked-but-unreadable case collectFromRelativePaths already handles above. Without
    // this, an untracked, token-bearing .md file under an unreadable directory is simply
    // never mentioned by git at all and would otherwise vanish with no trace.
    for (const dir of gitResult.unreadableDirs) {
      problems.push({ path: dir, reason: "unreadable" });
    }
    return { paths: found.sort(), unreadable: problems };
  }

  // Not a git work tree, git isn't installed, or the command failed for any other reason:
  // fall back to the recursive walk. Both modes exclude SCAN_EXCLUDED_DIRS, and git mode
  // additionally excludes whatever .gitignore covers, so the walk is a strict superset of
  // git mode -- falling back can only ever surface more documents, never fewer.
  await walk(resolvedRoot, resolvedRoot, found, problems);
  return { paths: found.sort(), unreadable: problems };
}

// Kept as a thin wrapper for callers that only need the list of discovered documents and
// have no way to act on scan-level failures (or, like the existing test suite, pin the
// exact "empty list for a missing root" contract this preserves unchanged). Discards
// `unreadable` -- anything that needs to distinguish "cannot check" from "nothing to check"
// (verifyWorkspaceAll) must call scanVctxDocuments instead.
export async function findVctxDocuments(root: string): Promise<string[]> {
  return (await scanVctxDocuments(root)).paths;
}
