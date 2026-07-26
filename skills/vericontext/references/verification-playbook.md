# VeriContext Verification Playbook

## Running Verification

### Verifying a Single Document
```bash
vericontext verify workspace --root . --in-path README.md --json
```

### Response Structure
```json
{
  "ok": true|false,
  "total": <number>,
  "ok_count": <number>,
  "fail_count": <number>,
  "results": [
    {
      "claim": "<full claim string>",
      "ok": true|false,
      "reason": "<error code if failed>"
    }
  ]
}
```

## Fix Procedures by Failure Type

### 1. `hash_mismatch` — File content changed

```
Cause: the content of the lines the citation points to has changed.
Fix:
  1. Check the file's current content.
  2. Check whether the code you're referencing is still in the same place.
     - Same place: rerun vericontext cite to replace it with the new hash.
     - Different place: find the correct line range and re-cite.
     - Code was deleted: remove or rewrite the reference in the document.
  3. Replace the citation token in the document with the new one.
```

### 2. `file_missing` — File does not exist

```
Cause: the file was deleted or renamed.
Fix:
  1. Check whether the file was moved or renamed.
     - Moved: regenerate the citation for the new path.
     - Deleted: remove the reference from the document.
  2. Also fix the file's whole-file hash (vericontext cite L1 to last line) if one exists.
```

### 3. `range_invalid` — Line range out of bounds

```
Cause: the file has shrunk, so the specified end_line exceeds the file's length.
Fix:
  1. Check the file's current line count.
  2. Find the current line range of the code you're referencing.
  3. Re-cite with the correct range.
```

### 4. `missing` / `not_file` / `not_dir` — structure claim failure

```
Cause: the file/directory is in a different state than expected.
Fix:
  1. Check the actual state (file, directory, or missing).
  2. Fix the claim's kind to match the actual state, or fix the document content.
```

## Re-verify After Fixing

After making fixes, always run verification again:
```bash
vericontext verify workspace --root . --in-path <fixed-document.md> --json
```

Repeat until `ok: true`. Do not commit before verification passes.
