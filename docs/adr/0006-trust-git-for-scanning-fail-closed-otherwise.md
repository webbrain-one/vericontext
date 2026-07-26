# 0006. Trust Git For Scanning; Fail Closed On Everything Else

- Status: Accepted
- Date: 2026-07-25
- Version: v0.2.0
- Related: [0001 hash primitive](0001-content-hash-as-the-trust-primitive.md), [workspace scan](../02-verification/workspace-scan.md)

## Context

`verify workspace --all` has to answer "which documents in this repository should be
checked?" before it can check any of them. Getting that set wrong in the *quiet* direction
— skipping a document — produces a green run that proves nothing, which is worse than a
red one.

Before 0.2.0 the answer was triplicated across three shell scripts with three different
exclude lists, and one of them grepped for structure-claim tokens only, so documents whose
only tokens were code citations were skipped entirely. `npm run verify`, CI, and the repo's
own pre-commit hook all inherited that gap. The tool was not verifying its own
documentation and reported success.

The obvious fix — walk the filesystem and skip a hardcoded list of directories — is wrong
in a subtler way. It ignores `.gitignore`, so it descends into generated output, vendored
trees, and local scratch directories, and reports failures for documents nobody is
maintaining. Users respond to noisy failures by not running the gate.

## Decision

**Ask git when git can answer. Fall back to a filesystem walk when it cannot. Fail closed
in both.**

Coverage comes from `git ls-files --cached --others --exclude-standard -z -- "*.md"`, which
yields tracked and untracked-but-not-ignored documents in one call, honoring the project's
`.gitignore`, `.git/info/exclude`, and the user's global excludes. The scan stops at nested
repository boundaries: a directory containing a `.git` entry belongs to another repository.
The check is deliberately type-agnostic, because a submodule carries `.git` as a *file*,
not a directory.

When git cannot answer — not a work tree, `git` missing, any failure — the walk excludes
only `node_modules`, `.git`, `dist`, `build`, and `coverage`. The two modes are not
supersets of one another: git mode includes a tracked file under `dist/`, and the walk does
not.

**Everything ambiguous fails.** This was not the original behavior, and closing it was the
substantive work of the decision:

| Situation | Was | Is |
|---|---|---|
| Root does not exist | `ok: true` | `file_missing` |
| Root is a file, not a directory | `ok: true` | `not_dir` |
| Unreadable directory | `ok: true` | `unreadable` |
| Unreadable file | `ok: true` | `unreadable` |
| Untracked document under an unreadable directory | `ok: true` | `unreadable` |

Every one of those returned success while checking nothing. A verifier that reports `ok`
when it could not look is not a weaker verifier — it is a false one, and it is worse than
no verifier because it produces confidence.

The one deliberate exemption: an unreadable directory that git reports as ignored is
skipped rather than failed, checked in a batched `git check-ignore` call. Exit code 1
("nothing was ignored") is distinguished from a real failure, so a broken `git` invocation
cannot masquerade as "nothing to exempt".

Symlinks are skipped in both modes, for the determinism reason in
[0001](0001-content-hash-as-the-trust-primitive.md).

## Consequences

- **Coverage depends on the repository's own ignore rules**, which is what users expect but
  means `.gitignore` is now part of the verification contract. Ignoring a directory removes
  it from the gate.
- **A permission problem fails the build.** Correct, and occasionally inconvenient — the
  message names the path so it can be fixed or ignored deliberately.
- **The two modes must both be tested with mode-discriminating fixtures.** A test that
  passes under either mode proves nothing about which one ran; several early tests here
  passed for exactly that wrong reason.
- **Scanning lives in the CLI**, so the git hook, CI, `npm run verify`, and the plugin's
  `Stop` hook all get the same answer from the same code. The shell duplicates are deleted.
