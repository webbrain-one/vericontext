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

// True when `dirPath` itself has a `.git` entry, i.e. `dirPath` is a repository root of its
// own (a submodule, a vendored checkout, anything with its own history) rather than an
// ordinary directory of the repository being scanned. Existence only, not type: a normal
// repository has `.git` as a directory, but a submodule's working tree has `.git` as a
// *file* holding a gitdir pointer, so testing `isDirectory()` would miss exactly the
// submodule case this exists to catch.
async function isNestedRepoRoot(dirPath: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(dirPath, ".git"));
    return true;
  } catch {
    return false;
  }
}

// Recursively descends `dir`, reporting (via `problems`) every directory it cannot even
// enumerate -- permission denied, or any other readdir failure -- as UnreadablePath. This is
// "tried and failed", not "chose not to check": every file that might be inside such a
// directory is invisible to us, so the caller must not read that silence as "nothing to
// check here". SCAN_EXCLUDED_DIRS and symlinked directories are still skipped without
// descending, exactly as before.
//
// `found` is optional so this same traversal serves two callers with different needs: the
// non-git fallback passes a real array and gets full document discovery (reads and checks
// every .md file's contents, same as always); git mode's readability sweep (see
// sweepUnreadableDirs below) passes `undefined` because it already has its own candidate
// list from git and only wants the directory-readability signal -- cheaply, without ever
// touching a single file's contents.
//
// The two modes also differ on repository boundaries, deliberately, because they have
// different notions of what "the project" is: git mode's sweep (found === undefined) stops
// at a nested repository root (isNestedRepoRoot) because git mode's own candidate listing
// never looks inside one either -- a submodule or vendored checkout is simply not part of
// this repository's document set, so its being unreadable is not this scan's problem. The
// non-git fallback has no enclosing repository to draw that line against; the whole tree
// *is* the project, so it keeps descending unconditionally, .git entries and all. Do not
// "fix" this into one shared rule -- the difference is intentional, not an oversight.
async function walk(
  root: string,
  dir: string,
  found: string[] | undefined,
  problems: UnreadablePath[],
): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    // "." stands in for the root itself, since path.relative(root, root) is "".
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
      if (found === undefined && (await isNestedRepoRoot(absolutePath))) {
        continue;
      }
      await walk(root, absolutePath, found, problems);
      continue;
    }

    if (found === undefined) {
      // Readability-sweep mode: only directory enumeration matters here, so never even
      // attempt to open a file's contents.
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

// git mode's counterpart to the fallback walk's own readdir-failure detection above -- reuses
// the exact same traversal (see the `found: undefined` branch in walk) rather than
// re-implementing directory-readability detection a second way. This exists because git's own
// candidate listing (listGitCandidates) has no way to report a directory it could not even
// look inside while discovering untracked files: it simply omits whatever might be there, and
// that silence must not be read as "nothing to check". This sweep answers "which directories
// could this scan not enumerate", nothing else -- selection of which documents to check
// remains entirely git's job, untouched by this.
async function sweepUnreadableDirs(root: string): Promise<UnreadablePath[]> {
  const problems: UnreadablePath[] = [];
  await walk(root, root, undefined, problems);
  return problems;
}

// `git check-ignore`'s own, documented exit-code contract: 0 means at least one given path
// is ignored, 1 means none of them are -- an entirely ordinary result (most unreadable
// directories are not gitignored), not a failure. Anything else (git missing, a bad
// invocation, a maxBuffer overrun, ...) means the command could not answer the question at
// all, a materially different situation that collapsing onto "1" would hide. Exported and
// pure specifically so this exact boundary is unit-testable without needing to force a real
// git failure.
export function classifyCheckIgnoreExit(code: unknown): "none-ignored" | "could-not-ask" {
  return code === 1 ? "none-ignored" : "could-not-ask";
}

// Classifies each of the given root-relative directory paths as ignored by git (a place git
// mode would never have looked, so its being unreadable is not this tool's problem) or not,
// using a single batched `git check-ignore` call rather than one invocation per path. `--stdin
// -z` on both sides of the pipe deliberately avoids any text parsing that could misread a
// path: paths go in NUL-delimited and the matched (ignored) ones come back NUL-delimited,
// so a directory name containing a newline -- or any other character -- can never be
// misread, the exact class of bug a previous version of this file had via line-based stderr
// parsing. `-C root` matches every other git invocation in this file, so there is no risk of
// resolving a path against the wrong base.
//
// Returns undefined for "could not ask" rather than an empty Set, so the caller can tell
// "confirmed nothing is ignored" apart from "no idea". This deliberately does *not* follow
// this file's earlier "report over silence" default: reporting a sweep-found path here
// requires having established that git mode really would have looked at it (in scope, not
// ignored), and "could not ask" establishes neither. A false failure -- blocking work over a
// directory this tool never actually confirmed was in scope -- is the direction this tool
// must not drift, more so than staying silent about one unconfirmed path in an already rare
// corner case (git having just answered `ls-files` successfully moments earlier).
async function findIgnoredPaths(root: string, candidatePaths: string[]): Promise<Set<string> | undefined> {
  if (candidatePaths.length === 0) {
    return new Set();
  }

  const promise = execFileAsync("git", ["-C", root, "check-ignore", "--stdin", "-z"], {
    maxBuffer: 10 * 1024 * 1024,
  }) as Promise<{ stdout: string; stderr: string }> & { child: import("node:child_process").ChildProcess };
  promise.child.stdin?.end(candidatePaths.join("\0") + "\0");

  try {
    const { stdout } = await promise;
    return new Set(stdout.split("\0").filter((entry) => entry.length > 0));
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return classifyCheckIgnoreExit(code) === "none-ignored" ? new Set() : undefined;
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

  const gitCandidates = await listGitCandidates(resolvedRoot);
  if (gitCandidates !== undefined) {
    await collectFromRelativePaths(resolvedRoot, gitCandidates, found, problems);

    // The untracked-document counterpart to the tracked-but-unreadable case
    // collectFromRelativePaths already handles above: git's own candidate listing has no
    // way to report a directory it could not even look inside while discovering untracked
    // files, so without this, a token-bearing .md file underneath one would simply never
    // be mentioned by git at all and vanish with no trace. The sweep only runs, and
    // check-ignore is only invoked, when there is something to check -- the normal,
    // all-readable path costs nothing beyond the sweep's own (unavoidable) tree walk.
    const sweepProblems = await sweepUnreadableDirs(resolvedRoot);
    if (sweepProblems.length > 0) {
      const ignored = await findIgnoredPaths(
        resolvedRoot,
        sweepProblems.map((problem) => problem.path),
      );
      // `ignored === undefined` means check-ignore could not answer at all -- not "nothing
      // is ignored". Reporting any of these here would mean failing over a path this tool
      // never actually confirmed was even in git mode's scope, i.e. a false failure with
      // nothing to do with the repository's documents; see findIgnoredPaths for why that
      // outweighs staying silent in this already-rare case.
      if (ignored !== undefined) {
        for (const problem of sweepProblems) {
          // A directory git itself would never have looked in (gitignored) failing to open
          // is not this tool's problem to report -- the same reasoning SCAN_EXCLUDED_DIRS
          // already gets for the candidate-file side of this function.
          if (!ignored.has(problem.path)) {
            problems.push(problem);
          }
        }
      }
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
