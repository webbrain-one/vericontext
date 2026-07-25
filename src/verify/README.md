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
<!-- [[vctx:src/verify/scan.ts#L1-L54@c80627d8]] -->

Provides workspace-level document discovery. It exports:

- **`SCAN_EXCLUDED_DIRS`** -- a `Set` of directory names to skip during traversal.
  <!-- [[vctx:src/verify/scan.ts#L4-L4@9dcfbf67]] -->
- **`VCTX_TOKEN_PREFIX`** -- the string `"[[vctx"` used to identify VCC tokens in text.
  <!-- [[vctx:src/verify/scan.ts#L6-L6@54664947]] -->
- **`findVctxDocuments(root: string)`** -- recursively scans the workspace and returns a sorted array of relative paths (with forward slashes) to all `.md` files containing VCC tokens.
  <!-- [[vctx:src/verify/scan.ts#L50-L54@987969be]] -->

Symlinks are skipped for determinism; excluded directories (`node_modules`, `.git`, `dist`, `build`, `coverage`, `.claude`, `.serena`, `.sisyphus`, `.superpowers`, `superpowers`) are never entered.

### workspace.ts

<!-- [[vctx-exists-file:src/verify/workspace.ts]] -->
<!-- [[vctx:src/verify/workspace.ts#L1-L125@44670115]] -->

The document-level verification engine. It exports three public functions:

#### `readVerifyText(input: VerifyInput)`

<!-- [[vctx:src/verify/workspace.ts#L16-L37@af980e6f]] -->

Resolves the document text that will be scanned for claims. The caller must provide
exactly one of `inPath` (a file path relative to the repository root) or `text`
(inline string). Providing both, or neither, returns an `invalid_input` error.

When `inPath` is used the function resolves the path under the repository root via
`resolveUnderRoot`, verifies the target is a regular file (rejecting missing paths
and non-files), reads it as UTF-8, and normalises line endings to `\n`.

#### `verifyWorkspace(input: VerifyInput)`

<!-- [[vctx:src/verify/workspace.ts#L39-L84@bf6e3670]] -->

The main entry point for batch verification. It operates in three phases:

1. **Document loading** -- calls `readVerifyText` to obtain the full document string.

2. **Citation verification** -- extracts all `[[vctx:...]]` tokens via
   `parseCitations` from `src/cite/`
   <!-- [[vctx-exists-dir:src/cite/]] -->
   and delegates each to `verifyCitation` from `src/cite/citation.ts`, which
   resolves the path, reads the file, hashes the line span, and compares the
   first 8 hex characters against the token's `hash8`.
   <!-- [[vctx:src/verify/workspace.ts#L49-L57@b79618ad]] -->

3. **Structure-claim verification** -- extracts all `[[vctx-<kind>:...]]` tokens
   via `parseStructureClaims` and delegates each to `verifyStructureKind`, which
   checks the filesystem for existence, file-ness, or directory-ness as appropriate.
   <!-- [[vctx:src/verify/workspace.ts#L59-L71@00c9efaf]] -->

After processing every token the function aggregates results into a
`VerifyWorkspaceResult`:

<!-- [[vctx:src/verify/workspace.ts#L73-L83@fb6b18d2]] -->

| Field        | Meaning                                        |
| ------------ | ---------------------------------------------- |
| `ok`         | `true` only when every claim passed             |
| `total`      | Number of claims found in the document          |
| `ok_count`   | Number of claims that verified successfully     |
| `fail_count` | Number of claims that failed                    |
| `results`    | Per-claim detail array (`claim`, `kind`, `ok`, optional `reason`) |

#### `verifyWorkspaceAll(root: string)`

<!-- [[vctx:src/verify/workspace.ts#L86-L124@68dac99a]] -->

Whole-workspace verification: discovers all `.md` files carrying VCC tokens via
`findVctxDocuments` from `src/verify/scan.ts`, then verifies each one in sequence by calling
`verifyWorkspace`. Aggregates per-document results into a `VerifyAllResult`.

Returns an object with these fields:

| Field | Meaning |
|-------|---------|
| `ok` | `true` only when every document's claims passed; `false` if any document has failures |
| `docs_total` | Number of documents found with vctx tokens |
| `docs_ok` | Number of documents that verified clean |
| `docs_failed` | Number of documents that did not verify clean (either due to failed claims or inability to read the document; see `reason` field in per-document results for the latter) |
| `docs` | Array of per-document result objects, each carrying `path`, `ok`, `total`, `ok_count`, `fail_count`, `results`, and optional `reason` (populated when the document could not be read at all) |

**Critical:** The `ok` field **must be serialized first** in the returned object. An end-of-turn agent hook (forthcoming) detects success by testing whether the JSON output *starts with* the string `{"ok":true`. A substring search for `"ok":true` would false-positive on a passing per-document object inside a failing run. This key ordering comes directly from the construction order of the return statement's object literal in `verifyWorkspaceAll`:
<!-- [[vctx:src/verify/workspace.ts#L118-L124@07c8a212]] -->
Both directions of that prefix contract are guarded by dedicated vitest cases. One builds a workspace containing a failing document and asserts the serialized JSON starts with `{"ok":false`:
<!-- [[vctx:tests/verify-scan.test.ts#L122-L130@2364da6b]] -->
the other builds an all-passing workspace and asserts it starts with `{"ok":true` — the direction the hook's success path actually depends on:
<!-- [[vctx:tests/verify-scan.test.ts#L132-L139@2ec52cfe]] -->
Reordering the literal's keys makes both assertions fail loudly, not silently — each test exists precisely to catch a regression in its half of the contract. The gate can only go silently dead for a given direction if that direction's guarding test is itself deleted, skipped, or weakened.

#### `VerifyInput` interface

<!-- [[vctx:src/verify/workspace.ts#L10-L14@9a910450]] -->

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

## Module boundaries

- **Token grammar and parsing** are owned by `src/cite/`.
  <!-- [[vctx-exists-dir:src/cite/]] -->
- **File canonicalization and SHA-256 hashing** are delegated to `src/core/`.
  <!-- [[vctx-exists-dir:src/core/]] -->
- This module owns only the document-level scan-and-aggregate logic. It does not
  define token formats, perform hashing itself, or handle CLI / MCP serialization.
