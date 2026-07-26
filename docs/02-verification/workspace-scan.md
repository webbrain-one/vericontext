# Workspace Scan

`verify workspace --all` has to decide which documents to check before it can check any of
them. Getting that set wrong in the quiet direction — silently skipping a document — yields
a green run that proves nothing, which is worse than a red one. This chapter fixes how the
set is produced.

Implemented by `findVctxDocuments` in `src/verify/scan.ts`.

## Two Modes

**Git mode** runs when `git` can answer:

```
git ls-files --cached --others --exclude-standard -z -- "*.md"
```

One call yields tracked files plus untracked-but-not-ignored files, honoring the project's
`.gitignore`, `.git/info/exclude`, and the user's global excludes. NUL-delimited output, so
paths containing spaces or newlines survive.

**Walk mode** runs when git cannot: not a work tree, `git` missing, or any failure of the
above. It walks the filesystem and excludes a fixed set — `node_modules`, `.git`, `dist`,
`build`, `coverage` — matched against *directory* segments only, never the file name. So
`dist/a.md` and `pkg/dist/a.md` are both excluded, and a file literally named `dist.md` is
not.
<!-- [[vctx:src/verify/scan.ts#L10-L10@486d9776]] -->

**Neither mode is a superset of the other.** Git mode includes a tracked file under `dist/`;
walk mode excludes it. Walk mode includes an ignored file; git mode excludes it. Tests that
pass under either mode therefore prove nothing about which one ran — several early tests here
passed for exactly that reason, and the fixtures now discriminate deliberately.

## Repository Boundaries

The walk stops at nested repository roots. A directory is one if it contains a `.git` entry.

The check is **existence only, not type**. A normal repository has `.git` as a directory, but
a submodule's working tree has `.git` as a *file* holding a gitdir pointer — so testing
`isDirectory()` would miss precisely the submodule case the check exists to catch.
<!-- [[vctx:src/verify/scan.ts#L42-L49@3f1ad353]] -->

## Selection

A file is a candidate if its name ends in `.md`. It becomes a document to verify if its
content contains the prefix `[[vctx`. The prefix test is a cheap filter, not a parse: it
avoids opening the verifier on thousands of unrelated Markdown files, and any file that
passes it is parsed properly afterwards.

Symlinks are skipped in both modes, matching the refusal in
[canonical text](canonical-text.md).

## Fail-Closed Rules

The distinction that governs everything here: **a path the scan chose not to read must stay
silent; a path it tried to read and could not must not.** `UnreadablePath` exists to carry
exactly that difference.

Closing this was the substantive work of 0.2.0. Every row below previously returned
`ok: true`:

| Situation | Result |
|---|---|
| Root does not exist | `file_missing` |
| Root is a file, not a directory | `not_dir` |
| Directory cannot be read | `unreadable` |
| File cannot be read | `unreadable` |
| Untracked document under an unreadable directory | `unreadable` |

A verifier that reports success when it could not look is not a weaker verifier. It is a
false one, and it is worse than nothing because it manufactures confidence.

**One deliberate exemption.** An unreadable directory that git reports as ignored is skipped
rather than failed — a user's ignored local scratch directory should not break the build.
This is resolved with a batched `git check-ignore` call, and the exit code is classified
rather than treated as boolean: exit 1 means "none of these are ignored", which is different
from a real failure. Collapsing the two would let a broken `git` invocation masquerade as
"nothing to exempt", quietly reopening the hole.

## Output Shape

Each document gets its own result, and the run's `ok` is true only when every document
passed:

```json
{"ok":true,"docs_total":17,"docs_ok":17,"docs_failed":0,"docs":[...]}
```

`ok` is the **first key**. The plugin's hook decides success by testing for the `{"ok":true`
prefix rather than parsing the document, so key order is a contract. A change that reorders
it silently breaks end-of-turn enforcement on both harnesses.

## One Implementation, Four Callers

Scanning lives in the CLI, so `npm run verify`, CI, the git hook, and the plugin's `Stop`
hook all get the same answer from the same code.

Before 0.2.0 it was triplicated across three shell scripts with three different exclude
lists, and one of them grepped only for structure-claim tokens — so documents whose only
tokens were code citations were skipped entirely. The tool was not verifying its own
documentation and reported success. Two of those scripts are deleted and the third is now a
single CLI call. See
[ADR-0006](../adr/0006-trust-git-for-scanning-fail-closed-otherwise.md).
