# Error Codes

Every failure is reported as a `reason` from a closed union, `ErrorReason` in
`src/types.ts`. Domain functions return `{ ok: false, reason }` rather than throwing, so the
reason is part of the contract and not a message string that can be reworded freely.
<!-- [[vctx:src/types.ts#L1-L16@0a4e9d5a]] -->

## Content Failures

| Reason | Cause | Fix |
|---|---|---|
| `hash_mismatch` | The cited lines exist but their content changed | Re-read the prose, then regenerate with `vericontext cite` |
| `range_invalid` | `start < 1`, `end < start`, or `end` past the last line | Regenerate with the correct span |

`hash_mismatch` is the ordinary, expected failure — the one the tool exists to produce. It
means someone edited code that a document described. The fix is never "regenerate the hash"
alone; it is to check whether the sentence above the token is still true, and *then*
regenerate.

## File Access Failures

| Reason | Cause | Fix |
|---|---|---|
| `file_missing` | The path does not exist, or vanished between `lstat` and `readFile` | Fix the path, or remove the claim if the file is gone for good |
| `not_a_file` | The path exists but is not a regular file | Cite a file; use `exists-dir` for directories |
| `unreadable` | The path or a parent directory could not be read | Fix permissions, or ignore the path deliberately |
| `symlink_skipped` | The path is a symlink | Cite the real path — symlinks are refused for determinism |
| `binary_file` | A NUL byte appears in the first 8 KiB | Do not cite binaries; their content is not line-addressable |
| `invalid_utf8` | The bytes are not valid UTF-8 | Fix the encoding, or do not cite the file |

`file_missing` covering both the absent case and the vanished-mid-read case is deliberate:
the guard exists because a file can disappear between the stat and the read, and reporting
that as anything other than a failure would be a fail-open hole.

`unreadable` was added in 0.2.0 to close exactly such a hole — unreadable paths previously
produced `ok: true`. See
[ADR-0006](../adr/0006-trust-git-for-scanning-fail-closed-otherwise.md).

## Structure Claim Failures

| Reason | Cause | Fix |
|---|---|---|
| `not_dir` | `exists-dir` claimed, path is a file | Remove the dir claim and hash the file |
| `not_file` | `exists-file` claimed, path is a directory | Use `exists-dir` |
| `exists` | `missing` claimed, but the path is present | Remove the claim, or delete the path |
| `missing` | An existence claim was made, path is absent | Fix the path or drop the claim |

`exists` and `missing` appear as *reasons* as well as claim kinds. A `missing` claim that
fails reports `exists`, and vice versa — the reason names what was found, not what was
claimed.

## Path And Input Failures

| Reason | Cause | Fix |
|---|---|---|
| `path_escape` | The path resolved outside the root via `../` | Use a path relative to the root |
| `invalid_path` | The path is absolute, empty, or `.` | Use a relative path naming a file or directory |
| `invalid_input` | The command's arguments are inconsistent | Supply exactly one of the mutually exclusive options |

The two path reasons are distinct on purpose. An absolute path is rejected outright as
`invalid_path` — it is the wrong *kind* of input, whatever it points at. `path_escape` means
the input was a legitimate relative path that resolved outside the root once normalized.

Both are a security boundary, not a convenience check: without them a document could assert
facts about files outside the repository it lives in. See
[goals](../00-foundation/goals-nongoals.md) G5.

`invalid_input` covers, for example, passing both `--in-path` and `--text` to
`verify workspace`, or neither. The rule is exactly-one, never both and never neither.

## Aggregate Results

`verify workspace` reports per-token results plus counts, and `ok` is true only when
`fail_count` is zero. Under `--all`, each document gets its own result and the run's `ok` is
true only when every document passed.

`ok` is serialized as the **first key** of the JSON object. The plugin's hook detects success
by testing for the `{"ok":true` prefix rather than parsing the whole document, so key order
is a contract, not a formatting detail.
