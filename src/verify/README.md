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
<!-- [[vctx:src/verify/scan.ts#L1-L138@22d3d070]] -->

Provides workspace-level document discovery. It exports:

- **`SCAN_EXCLUDED_DIRS`** -- a `Set` of directory names (`node_modules`, `.git`, `dist`, `build`, `coverage`) excluded from **both** discovery modes.
  <!-- [[vctx:src/verify/scan.ts#L8-L8@486d9776]] -->
- **`VCTX_TOKEN_PREFIX`** -- the string `"[[vctx"` used to identify VCC tokens in text.
  <!-- [[vctx:src/verify/scan.ts#L10-L10@54664947]] -->
- **`findVctxDocuments(root: string)`** -- returns a sorted array of relative paths (with forward slashes) to all `.md` files containing VCC tokens, choosing one of two discovery modes per call.
  <!-- [[vctx:src/verify/scan.ts#L122-L138@f15f0055]] -->

**Discovery has two modes:**

1. **Git mode.** `listGitCandidates` runs `git -C <root> ls-files --cached --others --exclude-standard -z -- "*.md"`, which lists every `.md` path git considers part of the project: tracked files plus untracked files that are not gitignored. This is why a brand-new, not-yet-committed document is still verified before it is ever staged, while anything a project's own `.gitignore` excludes -- build output, local scratch, agent-tooling planning notes, or whatever else a given repository chooses to ignore -- is excluded the same way git itself already excludes it. Output is NUL (`-z`) delimited and split on `\0`, so paths containing spaces or shell metacharacters survive intact; this does *not* cover non-UTF-8 filenames -- `execFile` hands back the subprocess output already decoded as a UTF-8 string, so invalid byte sequences become replacement characters, and the `lstat` that follows silently misses the real path. The candidate list is then filtered through `hasExcludedDirSegment`, which checks every directory segment of a path against `SCAN_EXCLUDED_DIRS` (so both `dist/a.md` and `pkg/dist/a.md` match on `dist`) -- so a file tracked under `dist/`, `build/`, or `coverage/` is excluded here exactly as the walk fallback would exclude it, on top of whatever `.gitignore` already excluded.
   <!-- [[vctx:src/verify/scan.ts#L12-L19@ee37ba8c]] -->
   <!-- [[vctx:src/verify/scan.ts#L74-L88@0e83f999]] -->
2. **Filesystem-walk fallback.** `findVctxDocuments` falls back to the recursive walk whenever `listGitCandidates` returns `undefined` -- `root` is not inside a git work tree, `git` is not installed, or the command failed for any other reason.
   <!-- [[vctx:src/verify/scan.ts#L122-L138@f15f0055]] -->
   The walk itself applies `SCAN_EXCLUDED_DIRS` directly during traversal, the same five directories git mode's candidate filter also excludes.
   <!-- [[vctx:src/verify/scan.ts#L21-L61@599e992a]] -->
   Because both modes exclude that same set, and git mode additionally excludes whatever `.gitignore` covers, the walk is a strict superset of git mode: falling back can only ever surface more documents, never fewer.

Both modes converge on the same finishing checks before a path is reported: symlinks are skipped for determinism (the walk's traversal checks `entry.isSymbolicLink()` inline; git mode re-`lstat`s each candidate itself, since `git ls-files` also lists tracked symlinks), a candidate is kept only if reading it turns up `VCTX_TOKEN_PREFIX`, and paths are normalized to forward slashes. A caller cannot tell which mode ran except by which files appear.
<!-- [[vctx:src/verify/scan.ts#L21-L61@599e992a]] -->
<!-- [[vctx:src/verify/scan.ts#L90-L120@15f845d9]] -->

### workspace.ts

<!-- [[vctx-exists-file:src/verify/workspace.ts]] -->
<!-- [[vctx:src/verify/workspace.ts#L1-L159@33162bc4]] -->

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

<!-- [[vctx:src/verify/workspace.ts#L108-L158@2f31914f]] -->

Whole-workspace verification. Before anything is scanned, `root` itself is checked with
`fs.stat`: a root that does not exist fails with `file_missing`; a root that exists but is
not a directory (a file passed by mistake, for instance) fails with `not_dir`. Both are
reported through the same object, with a top-level `reason` field alongside `ok: false` --
this is the caller's job to earn `ok: true`, not the scan's: `findVctxDocuments` (and the
git/walk scan underneath it) reasonably treats an unreadable or nonexistent root as "found
nothing" for its own narrower purpose, but that must not be read upward as "nothing to
check, so nothing failed." A `--root` that is merely a valid, empty directory is a
different, legitimate case -- `ok: true` with `docs_total: 0` -- and must not be conflated
with the root being unusable.

Only once that check passes does it discover all `.md` files carrying VCC tokens via
`findVctxDocuments` from `src/verify/scan.ts`, then verify each one in sequence by calling
`verifyWorkspace`. Aggregates per-document results into a `VerifyAllResult`.

Returns an object with these fields:

| Field | Meaning |
|-------|---------|
| `ok` | `true` only when the root itself was usable *and* every document's claims passed; `false` if the root could not be verified at all, or if any document has failures |
| `reason` | Present only when `ok` is `false` because the root itself could not be checked (`file_missing` or `not_dir`); absent otherwise, including when `ok` is `false` due to a document-level failure |
| `docs_total` | Number of documents found with vctx tokens (`0` when the root could not be checked at all) |
| `docs_ok` | Number of documents that verified clean |
| `docs_failed` | Number of documents that did not verify clean (either due to failed claims or inability to read the document; see `reason` field in per-document results for the latter) |
| `docs` | Array of per-document result objects, each carrying `path`, `ok`, `total`, `ok_count`, `fail_count`, `results`, and optional `reason` (populated when the document could not be read at all) |

**Critical:** The `ok` field **must be serialized first** in the returned object, in every branch -- both the early root-check failure and the normal aggregate return. An end-of-turn agent hook detects success by testing whether the JSON output *starts with* the string `{"ok":true`, and failure by `{"ok":false`. A substring search for `"ok":true` would false-positive on a passing per-document object inside a failing run. This key ordering comes directly from the construction order of each return statement's object literal in `verifyWorkspaceAll`:
<!-- [[vctx:src/verify/workspace.ts#L152-L158@07c8a212]] -->
Both directions of that prefix contract are guarded by dedicated vitest cases. One builds a workspace containing a failing document and asserts the serialized JSON starts with `{"ok":false`:
<!-- [[vctx:tests/verify-scan.test.ts#L127-L135@2364da6b]] -->
the other builds an all-passing workspace and asserts it starts with `{"ok":true` — the direction the hook's success path actually depends on:
<!-- [[vctx:tests/verify-scan.test.ts#L137-L144@2ec52cfe]] -->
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

## Module boundaries

- **Token grammar and parsing** are owned by `src/cite/`.
  <!-- [[vctx-exists-dir:src/cite/]] -->
- **File canonicalization and SHA-256 hashing** are delegated to `src/core/`.
  <!-- [[vctx-exists-dir:src/core/]] -->
- This module owns only the document-level scan-and-aggregate logic. It does not
  define token formats, perform hashing itself, or handle CLI / MCP serialization.
