# src/verify/

<!-- [[vctx-exists-dir:src/verify/]] -->

The `verify/` module is the document-level verification engine. It takes a document
(either from a file path or inline text), extracts all embedded VCC citation and
structure-claim tokens, re-validates each one against the current workspace state,
and returns an aggregate pass/fail summary.

## Files

This module contains two source files that work together:

### scan.ts

<!-- [[vctx-exists-file:src/verify/scan.ts]] -->
<!-- [[vctx:src/verify/scan.ts#L1-L332@940bf00c]] -->

Provides workspace-level document discovery. It exports:

- **`SCAN_EXCLUDED_DIRS`** -- a `Set` of directory names (`node_modules`, `.git`, `dist`, `build`, `coverage`) excluded from **both** discovery modes.
  <!-- [[vctx:src/verify/scan.ts#L10-L10@486d9776]] -->
- **`VCTX_TOKEN_PREFIX`** -- the string `"[[vctx"` used to identify VCC tokens in text.
  <!-- [[vctx:src/verify/scan.ts#L12-L12@54664947]] -->
- **`UnreadablePath`** and **`ScanResult`** -- a path this scan was asked to check (a directory it descended into, or a file git's index says is tracked) but could not actually read, as opposed to one it chose not to read (a symlink, a non-`.md` file); `ScanResult` pairs the found document paths with the list of these.
  <!-- [[vctx:src/verify/scan.ts#L14-L21@5b4f2dab]] -->
  <!-- [[vctx:src/verify/scan.ts#L23-L26@92b8350e]] -->
- **`classifyCheckIgnoreExit(code)`** -- `git check-ignore`'s own exit-code contract, pulled out as a small pure function so the boundary between "nothing is ignored" (exit `1`, ordinary) and "the command could not answer at all" (anything else) is unit-testable without needing to force a real git failure.
- **`scanVctxDocuments(root: string)`** -- the real discovery function: returns a `ScanResult`, choosing one of two discovery modes per call and reporting every unreadable path it hits along the way. `verifyWorkspaceAll` calls this, not `findVctxDocuments`, specifically so an unreadable subtree becomes a real failure instead of vanishing into "nothing to check".
- **`findVctxDocuments(root: string)`** -- a thin wrapper kept for callers that only want the sorted array of relative paths (with forward slashes) and have no way to act on scan-level failures; it discards the `unreadable` list `scanVctxDocuments` produces.
  <!-- [[vctx:src/verify/scan.ts#L275-L332@7b2daabf]] -->

**Discovery has two modes:**

1. **Git mode.** `listGitCandidates` runs `git -C <root> ls-files --cached --others --exclude-standard -z -- "*.md"`, which lists every `.md` path git considers part of the project: tracked files plus untracked files that are not gitignored. This is why a brand-new, not-yet-committed document is still verified before it is ever staged, while anything a project's own `.gitignore` excludes -- build output, local scratch, agent-tooling planning notes, or whatever else a given repository chooses to ignore -- is excluded the same way git itself already excludes it. Output is NUL (`-z`) delimited and split on `\0`, so paths containing spaces or shell metacharacters survive intact; this does *not* cover non-UTF-8 filenames -- `execFile` hands back the subprocess output already decoded as a UTF-8 string, so invalid byte sequences become replacement characters, and the `lstat` that follows silently misses the real path. The candidate list is then filtered through `hasExcludedDirSegment`, which checks every directory segment of a path against `SCAN_EXCLUDED_DIRS` (so both `dist/a.md` and `pkg/dist/a.md` match on `dist`) -- so a file tracked under `dist/`, `build/`, or `coverage/` is excluded here exactly as the walk fallback would exclude it, on top of whatever `.gitignore` already excluded.
   <!-- [[vctx:src/verify/scan.ts#L28-L35@ee37ba8c]] -->
   <!-- [[vctx:src/verify/scan.ts#L209-L223@0e83f999]] -->
   A path git lists that `lstat` or `readFile` then fails on -- removed from the working tree since it was staged, or permission denied -- is reported as unreadable rather than silently dropped from the result; a tracked symlink is still skipped silently, the same deliberate-skip reasoning the walk uses below.

   git's candidate listing has no way to report a directory it could not even look inside
   while discovering untracked files -- it simply omits whatever might be there. An earlier
   version of this file parsed git's own diagnostic text for this (a stderr warning, a
   quoted path) and that approach was abandoned after three separate defects surfaced in
   quick succession: an apostrophe in a directory name truncated the extracted path; the
   diagnostic text and `ls-files`' own stdout use different path bases when scanning a
   subdirectory of a larger repository, so a monorepo `--root packages/foo` resolved the
   warning against the wrong base entirely; and a plain substring match could fire on an
   unrelated warning containing the same words. A newline inside a directory name would
   have broken line-based parsing outright, with no fix available. Rather than harden a
   third leak in the same seam, the parse was deleted.

   In its place, `sweepUnreadableDirs` reuses the fallback walk's own `readdir`-failure
   detection (see below) to independently discover which directories under `root` cannot be
   enumerated at all -- parsing nothing, so none of the three defects above have anywhere to
   recur. This only runs, and costs anything, when git mode is active; it does not replace
   or duplicate git's own candidate selection, which is unchanged.
   <!-- [[vctx:src/verify/scan.ts#L144-L148@fc1a2ccc]] -->
   The sweep stops at a repository boundary while doing this: a directory containing its own
   `.git` entry (`isNestedRepoRoot` -- an existence check, not a type check, since a
   submodule's working tree has `.git` as a *file* holding a gitdir pointer, not a directory)
   is another repository's root -- a submodule, a vendored checkout -- and git mode's own
   candidate listing never looks inside one either, so its being unreadable is not this
   scan's problem. Measured directly: a nested repository whose own subdirectory is
   `chmod 000` is invisible to the outer repository's `ls-files` and *not* reported ignored
   by `check-ignore` (it is simply out of scope, not gitignored), so without this the sweep
   would wrongly fail the outer repository's verification over a directory it never actually
   owns. The non-git fallback has no enclosing repository to draw this line against and
   keeps descending through `.git` entries unconditionally -- see its own note below.
   <!-- [[vctx:src/verify/scan.ts#L43-L50@c9fd2b0b]] -->
   Because the sweep still knows nothing about `.gitignore`, a directory it flags (once past
   the boundary check above) might still be one git mode would never have looked in anyway
   (agent-tooling directories such as `.codex/`, `.claude/`, or `.omo/` are commonly
   gitignored and commonly have odd permissions) -- reporting that as a failure would be
   exactly the false-failure drift this tool must not have. `findIgnoredPaths` asks git
   directly (`git check-ignore --stdin -z`, batched into one call, never invoked when the
   sweep found nothing) rather than guessing or hardcoding any directory name. It returns
   `undefined`, not an empty set, when `check-ignore` cannot answer at all (distinguished
   from its ordinary "nothing is ignored" answer, exit `1`, via `classifyCheckIgnoreExit`) --
   and an `undefined` result means none of that batch is reported. Confirming a directory is
   both in scope and not ignored is required before failing over it; being unable to confirm
   either is treated as "do not fail", not "fail to be safe", since a false failure over a
   path this tool never actually confirmed was even its business is the direction this tool
   must not drift toward.
   <!-- [[vctx:src/verify/scan.ts#L179-L196@b8db7cb1]] -->
2. **Filesystem-walk fallback.** `findVctxDocuments` falls back to the recursive walk whenever `listGitCandidates` returns `undefined` -- `root` is not inside a git work tree, `git` is not installed, or the command failed for any other reason.
   <!-- [[vctx:src/verify/scan.ts#L275-L332@7b2daabf]] -->
   The walk itself applies `SCAN_EXCLUDED_DIRS` directly during traversal, the same five directories git mode's candidate filter also excludes.
   <!-- [[vctx:src/verify/scan.ts#L74-L134@035f151d]] -->
   Because both modes exclude that same set, and git mode additionally excludes whatever `.gitignore` covers, the walk is a strict superset of git mode: falling back can only ever surface more documents, never fewer. A directory the walk cannot `readdir` at all -- including the very first call, when `root` itself is unreadable -- and a `.md` file the walk can see but cannot `readFile` are both reported as unreadable for the same reason git mode's are: something this scan was told to check and could not, not something it chose to skip. The walk also serves git mode's readability sweep above, in a second mode that skips file contents entirely and only reports directory-level failures -- and, unlike that sweep, applies no repository-boundary rule at all: there is no enclosing repository here, the whole tree *is* the project, so it keeps descending through `.git` entries unconditionally. The two modes differ here deliberately, not by oversight, because they have different notions of what "the project" is.

Both modes converge on the same finishing checks before a path is reported: symlinks are skipped for determinism (the walk's traversal checks `entry.isSymbolicLink()` inline; git mode re-`lstat`s each candidate itself, since `git ls-files` also lists tracked symlinks), a candidate is kept only if reading it turns up `VCTX_TOKEN_PREFIX`, and paths are normalized to forward slashes. A caller cannot tell which mode ran except by which files appear -- and, now, cannot tell which mode reported an unreadable path except by inspecting the entries `verifyWorkspaceAll` folds into `docs`, either.
<!-- [[vctx:src/verify/scan.ts#L74-L134@035f151d]] -->
<!-- [[vctx:src/verify/scan.ts#L225-L269@526250ec]] -->

### workspace.ts

<!-- [[vctx-exists-file:src/verify/workspace.ts]] -->
<!-- [[vctx:src/verify/workspace.ts#L1-L179@8f5640a2]] -->

The document-level verification engine. It exports three public functions:

#### `readVerifyText(input: VerifyInput)`

<!-- [[vctx:src/verify/workspace.ts#L18-L39@af980e6f]] -->

Resolves the document text that will be scanned for claims. The caller must provide
exactly one of `inPath` (a file path relative to the repository root) or `text`
(inline string). Providing both, or neither, returns an `invalid_input` error.

When `inPath` is used the function resolves the path under the repository root via
`resolveUnderRoot`, verifies the target is a regular file (rejecting missing paths
and non-files), reads it as UTF-8, and normalises line endings to `\n`.

#### `verifyWorkspace(input: VerifyInput)`

<!-- [[vctx:src/verify/workspace.ts#L41-L86@bf6e3670]] -->

The main entry point for batch verification. It operates in three phases:

1. **Document loading** -- calls `readVerifyText` to obtain the full document string.

2. **Citation verification** -- extracts all `[[vctx:...]]` tokens via
   `parseCitations` from `src/cite/`
   <!-- [[vctx-exists-dir:src/cite/]] -->
   and delegates each to `verifyCitation` from `src/cite/citation.ts`, which
   resolves the path, reads the file, hashes the line span, and compares the
   first 8 hex characters against the token's `hash8`.
   <!-- [[vctx:src/verify/workspace.ts#L51-L59@b79618ad]] -->

3. **Structure-claim verification** -- extracts all `[[vctx-<kind>:...]]` tokens
   via `parseStructureClaims` and delegates each to `verifyStructureKind`, which
   checks the filesystem for existence, file-ness, or directory-ness as appropriate.
   <!-- [[vctx:src/verify/workspace.ts#L61-L73@00c9efaf]] -->

After processing every token the function aggregates results into a
`VerifyWorkspaceResult`:

<!-- [[vctx:src/verify/workspace.ts#L75-L85@fb6b18d2]] -->

| Field        | Meaning                                        |
| ------------ | ---------------------------------------------- |
| `ok`         | `true` only when every claim passed             |
| `total`      | Number of claims found in the document          |
| `ok_count`   | Number of claims that verified successfully     |
| `fail_count` | Number of claims that failed                    |
| `results`    | Per-claim detail array (`claim`, `kind`, `ok`, optional `reason`) |

#### `verifyWorkspaceAll(root: string)`

<!-- [[vctx:src/verify/workspace.ts#L98-L179@d0e4d8c1]] -->

Whole-workspace verification, in two layers -- this citation covers both, since the second
sentence below is about the helper the first sentence names, `statRoot`, not about
`verifyWorkspaceAll`'s own body alone. Before anything is scanned, `root` itself is checked
with `fs.stat`: a root that does not exist fails with `file_missing`; a root that exists but
is not a directory (a file passed by mistake, for instance) fails with `not_dir`. Both are
reported through the same object, with a top-level `reason` field alongside `ok: false` --
this is the caller's job to earn `ok: true`, not the scan's.

That first check only establishes that `root` *exists and is a directory* -- it does not,
and on POSIX cannot cheaply, establish that `root` is *readable*: `stat` only needs search
permission on the parent path components, not read permission on `root` itself. The harder
half -- can this, and everything under it, actually be enumerated -- is `scanVctxDocuments`'s
job (see `scan.ts` above): every `readdir`, `lstat`, or `readFile` it cannot complete,
including on `root` itself, is reported as an `UnreadablePath` rather than silently treated
as "nothing here." `verifyWorkspaceAll` folds each of those into `docs` as an ordinary
per-document failure (`ok: false`, `reason: "unreadable"`) using the same
`VerifyAllDocResult` shape a document that failed to read uses -- not a separate mechanism.
"Cannot check" must count against `ok` exactly the way a failed claim does, or a normal-looking
repository with one unreadable subtree would report all-clear while silently skipping
everything inside it. A `--root` that is merely a valid, readable, empty directory is a
different, legitimate case -- `ok: true` with `docs_total: 0` -- and must not be conflated
with any of the above.

Only once the root-existence check passes does it discover all `.md` files carrying VCC
tokens via `scanVctxDocuments` from `src/verify/scan.ts`, then verify each discovered path in
sequence by calling `verifyWorkspace`. Aggregates per-document results, plus the unreadable
paths just described, into a `VerifyAllResult`.

Returns an object with these fields:

| Field | Meaning |
|-------|---------|
| `ok` | `true` only when the root itself was usable, every path this scan touched was readable, *and* every document's claims passed; `false` if the root could not be verified at all, if any path could not be read, or if any document has failures |
| `reason` | Present only when `ok` is `false` because the root itself could not be checked (`file_missing` or `not_dir`); absent otherwise, including when `ok` is `false` due to a document-level or unreadable-path failure |
| `docs_total` | Number of entries in `docs` -- documents found with vctx tokens plus any unreadable paths reported (`0` when the root itself could not be checked at all) |
| `docs_ok` | Number of documents that verified clean |
| `docs_failed` | Number of documents that did not verify clean (failed claims, inability to read the document, or an unreadable path the scan could not check at all; see `reason` field in per-document results) |
| `docs` | Array of per-document result objects, each carrying `path`, `ok`, `total`, `ok_count`, `fail_count`, `results`, and optional `reason` (populated when the document -- or, for an unreadable path, the path itself -- could not be read at all) |

**Critical:** The `ok` field **must be serialized first** in the returned object, in every branch -- both the early root-check failure and the normal aggregate return. An end-of-turn agent hook detects success by testing whether the JSON output *starts with* the string `{"ok":true`, and failure by `{"ok":false`. A substring search for `"ok":true` would false-positive on a passing per-document object inside a failing run. This key ordering comes directly from the construction order of each return statement's object literal in `verifyWorkspaceAll` -- the early root-check failure:
<!-- [[vctx:src/verify/workspace.ts#L113-L122@e94b24df]] -->
and the normal aggregate return:
<!-- [[vctx:src/verify/workspace.ts#L172-L178@07c8a212]] -->
Both directions of that prefix contract are guarded by dedicated vitest cases. One builds a workspace containing a failing document and asserts the serialized JSON starts with `{"ok":false`:
<!-- [[vctx:tests/verify-scan.test.ts#L132-L140@2364da6b]] -->
the other builds an all-passing workspace and asserts it starts with `{"ok":true` — the direction the hook's success path actually depends on:
<!-- [[vctx:tests/verify-scan.test.ts#L142-L149@2ec52cfe]] -->
Reordering the literal's keys makes both assertions fail loudly, not silently — each test exists precisely to catch a regression in its half of the contract. The gate can only go silently dead for a given direction if that direction's guarding test is itself deleted, skipped, or weakened.

#### `VerifyInput` interface

<!-- [[vctx:src/verify/workspace.ts#L12-L16@9a910450]] -->

```ts
interface VerifyInput {
  root: string;      // absolute path to the repository root
  inPath?: string;   // file path relative to root (mutually exclusive with text)
  text?: string;     // inline document text (mutually exclusive with inPath)
}
```

## Fail-closed design

- Ambiguous input (both or neither of `inPath`/`text`) returns `invalid_input`.
- Any single hash mismatch marks that claim as failed with `hash_mismatch`.
- A path that escapes the root is rejected with `path_escape`.
- If any claim fails, the overall result has `ok: false`.
- `verifyWorkspaceAll` never defaults to `ok: true` on a root it could not check: a
  nonexistent `--root` fails with `file_missing`, and a `--root` that exists but is not a
  directory fails with `not_dir` -- both before any document is scanned. A valid,
  readable root with zero matching documents remains `ok: true`; that is a clean result,
  not a failure to be confused with the two above.
- A path this tool was told to check and could not read -- an unreadable directory
  anywhere in the tree (including the root itself, once past the `file_missing`/`not_dir`
  check above), a `.md` file the walk can see but cannot read, a path git's index lists
  that no longer exists or cannot be read on disk, or (in git mode) a directory a separate
  readability sweep finds it cannot enumerate at all, which would otherwise let an
  *untracked* document underneath it disappear with no trace, since git never lists it in
  the first place -- is reported as `reason: "unreadable"` and fails the run, the same as a
  document with a broken claim. Skipping a symlink is a deliberate choice, not a failed
  read, and stays silent either way.
- An unreadable directory the sweep finds is only a failure if git mode would actually have
  looked there: the sweep does not descend past a nested repository's own root (a
  submodule, a vendored checkout -- anything with its own `.git` entry) at all, since git
  mode's own candidate listing never looks inside one either, and `git check-ignore` is
  asked directly (batched, never guessed or hardcoded) before any remaining unreadable
  directory is reported, so an unreadable `.gitignore`d directory -- agent-tooling
  directories like `.codex/` or `.claude/` commonly are -- never becomes a false failure
  either. The non-git fallback applies neither rule: it has no enclosing repository to draw
  a boundary against, so it keeps descending unconditionally.
- If `check-ignore` cannot answer at all (distinct from its ordinary exit-`1` "nothing is
  ignored" answer, which is not an error), nothing from that batch is reported: failing over
  a path this tool never actually confirmed was in scope and not ignored would itself be a
  false failure, the direction this tool must not drift toward.

## Module boundaries

- **Token grammar and parsing** are owned by `src/cite/`.
  <!-- [[vctx-exists-dir:src/cite/]] -->
- **File canonicalization and SHA-256 hashing** are delegated to `src/core/`.
  <!-- [[vctx-exists-dir:src/core/]] -->
- This module owns only the document-level scan-and-aggregate logic. It does not
  define token formats, perform hashing itself, or handle CLI / MCP serialization.
