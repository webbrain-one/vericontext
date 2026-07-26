# Structure Claims

A structure claim asserts a filesystem fact rather than file content.

## Grammar

```
[[vctx-<kind>:<path>]]
```

Enforced by `STRUCTURE_REGEX` in `src/cite/claim.ts`.
<!-- [[vctx:src/cite/claim.ts#L11-L11@b024f0a6]] -->
`path` may not contain `]`, and may end with `/` for directory claims — the trailing slash is preserved through rendering so the
token reads as a directory to a human.

## Kinds

| Kind | Asserts | Use |
|---|---|---|
| `exists-dir` | Path exists and is a directory | **Yes** — the strongest claim available about a directory |
| `missing` | Path does not exist | **Yes** — the only way to assert absence |
| `exists-file` | Path exists and is a file | **No** — hash the file instead |
| `exists` | Path exists, either kind | **No** — hash the file, or use `exists-dir` |

Verification uses `lstat`, so a symlink is not followed: a symlinked directory does not
satisfy `exists-dir`. This is the same determinism rule that makes citations refuse
symlinks.

## Why `exists-file` Is Not Used

`exists-file` survives the file being emptied. A document saying "`src/cli.ts` is the CLI
entry point" alongside `[​[vctx-exists-file:src/cli.ts]]` keeps passing after `cli.ts` is
gutted — the prose is false and the gate is green, which is the failure this tool exists to
prevent. Existence is almost never what the prose is actually claiming about a file.

Both weak kinds remain in the parser, because removing them would fail every document that
already carries one, in every repository, on a version bump. Full reasoning in
[ADR-0007](../adr/0007-hash-whole-files-instead-of-exists-file.md).

## Directories Are Different

A directory has no content to hash, so `exists-dir` is not a weaker version of a better
claim — it is the best claim available. The same applies to `missing`: absence cannot be
hashed.

This asymmetry is why the vocabulary keeps two claim kinds rather than collapsing to
citations alone.

## Generating

```bash
vericontext claim --root . --path src/ --kind exists-dir --json
vericontext claim --root . --path tmp-output/ --kind missing --json
```

## Error Reasons

| Reason | Meaning |
|---|---|
| `not_dir` | `exists-dir` claimed, but the path is a file |
| `not_file` | `exists-file` claimed, but the path is a directory |
| `file_missing` | An existence claim was made and the path is absent |
| `path_escape` | The path resolved outside the root |

A `missing` claim inverts the sense: it fails when the path *is* present. Full list in
[error codes](error-codes.md).
