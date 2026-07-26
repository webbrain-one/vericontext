# 0007. Hash Whole Files Instead Of Claiming They Exist

- Status: Accepted
- Date: 2026-07-26
- Version: rule predates this record; formalized in v0.3.0
- Related: [0001 hash primitive](0001-content-hash-as-the-trust-primitive.md), [structure claims](../01-format/structure-claims.md)

## Context

The token vocabulary has two shapes: a citation, which hashes content, and a structure
claim, which asserts something about the filesystem. The parser accepts four claim kinds —
`exists`, `exists-file`, `exists-dir`, `missing`.

`exists-file` is weak in a way that matters for this tool specifically. It survives the
file being emptied. A document that says

> `src/cli.ts` is the CLI entry point

alongside `[​[vctx-exists-file:src/cli.ts]]` keeps passing after `cli.ts` is gutted to a
stub, or rewritten to do something else entirely. The prose is now false and the gate is
green — the precise failure mode described in
[0001](0001-content-hash-as-the-trust-primitive.md). Existence is almost never the claim
the prose is actually making about a file; the file's *content* is.

Directories are different. A directory has no content to hash, and `exists-dir` is the
strongest claim available about one. `missing` is likewise the only way to assert absence.

## Decision

**When a document mentions a file, hash the whole file.** Generate
`[[vctx:<path>#L1-L<last>@<hash8>]]` with `vericontext cite`, regardless of whether the
mention describes the file's role, shows its code, or merely notes that it is there.
Do not write `exists-file`, and do not write the bare `exists` kind.

`exists-dir` and `missing` remain the correct tools for directories and for absence.

The rule is stated absolutely in `SKILL.md` rather than as a judgment call, and that is
deliberate. The audience is an agent deciding what to write, mid-task. "Hash the file" is a
rule it can follow without weighing whether this particular sentence is about role or about
existence — and erring toward the stronger claim is the right direction to err in. A
judgment call here would be resolved inconsistently and would quietly drift toward the
weaker option, because the weaker option produces less churn.

`exists-file` and `exists` stay in the parser. Removing them would fail every document that
already carries one, in every repository, at upgrade time — a fail-closed tool breaking
working documents on a version bump is not an acceptable trade for vocabulary tidiness.

## Consequences

- **Whole-file citations churn more.** Any edit to a cited file invalidates every whole-file
  citation pointing at it, including edits irrelevant to the prose. This is the cost of the
  claim being real, and it is the same cost [0001](0001-content-hash-as-the-trust-primitive.md)
  already accepts.
- **This repository does not yet obey its own rule.** 16 `exists-file` claims remain across
  7 documents (`src/AGENTS.md`, `src/README.md`, `src/{core,cite,verify}/README.md`,
  `tests/AGENTS.md`, `tests/README.md`), predating the rule. Several are outright redundant —
  the same document already whole-file-hashes the same path. Migration is tracked in the
  [roadmap](../roadmap.md#exists-file-migration) rather than bundled into a release, so the
  churn lands deliberately.
- **Nothing enforces the rule mechanically.** A document using `exists-file` verifies
  cleanly, because the claim is genuinely true — it is just weaker than it should be. This
  is guidance, not a gate, and the gap between them is why the repository drifted from it.
