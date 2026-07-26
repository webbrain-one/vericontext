# 0001. The Content Hash Is The Trust Primitive

- Status: Accepted
- Date: 2026-02-23
- Version: v0.1.0
- Related: [0006 scanning](0006-trust-git-for-scanning-fail-closed-otherwise.md), [0007 whole-file hashes](0007-hash-whole-files-instead-of-exists-file.md), [citation format](../01-format/citation.md)

## Context

Documentation that describes code goes stale silently. The document keeps rendering, the
prose keeps reading plausibly, and the only signal that it is now wrong is a reader who
happens to know better. Nothing in the normal development loop notices: not the compiler,
not the test suite, not code review, because the document and the code it describes are
edited at different times by different people for different reasons.

The failure is worse with LLM agents in the loop, for a specific reason. An agent reads
the repository's documentation as ground truth about the code. A stale document does not
merely fail to help — it actively teaches the agent something false, and the agent then
writes more code and more documentation on top of that false belief. Staleness compounds
instead of staying local.

Every mechanism that relies on the writer remembering to update the document has the same
defect: it fails exactly when a human or an agent is distracted, rushed, or unaware that
a given document referenced the code they just changed. Conventions, checklists, review
guidelines, and instructions to the agent are all this kind of mechanism.

## Decision

**Make the claim mechanically checkable, and check it.** A document that references code
embeds a token carrying the SHA-256 hash of the exact bytes it is describing:

```
[​[vctx:src/cli.ts#L30-L36@1625cd2a]]
```

Verification recomputes the hash from the current file and compares. If the referenced
lines changed at all, the hashes differ and verification fails. There is no heuristic,
no similarity threshold, and no judgment call — the claim is either still true or it is
not.

Three properties make the hash the right primitive rather than, say, a line range alone
or a git revision:

1. **It is content-addressed, not location-addressed.** A line range says "lines 30-36",
   which stays superficially valid when the content at those lines is replaced wholesale.
   The hash says "this specific text", which is the thing the prose actually claimed.
2. **It is local.** Verification needs only the working tree — no network, no git history,
   no build. This is what lets it run in a pre-commit hook, in CI, and inside an agent's
   turn with the same command and the same answer.
3. **It is deterministic across machines.** Files are decoded as strict UTF-8 and line
   endings are normalized to `\n` before hashing, so a Windows checkout and a Linux CI
   runner agree. Without this the tool would produce false failures that train users to
   ignore it, which is worse than not having it.

Determinism is load-bearing, not a nicety. A verifier that is occasionally wrong is a
verifier people learn to bypass, and a bypassed gate is indistinguishable from no gate.

## Consequences

- **Verification is fail-closed.** A document is `ok` only when every token in it passes.
  Any failure — hash mismatch, missing file, out-of-range span, unreadable path — fails
  the document. See [0006](0006-trust-git-for-scanning-fail-closed-otherwise.md) for how
  far this extends.
- **Citations must be generated, never typed.** A hand-written hash is either wrong (and
  fails immediately, which is merely annoying) or accidentally right in shape while
  pointing at the wrong thing. Every documented workflow generates tokens with the CLI.
- **Moving code breaks citations, and that is the point.** A citation that survives a
  refactor it should not have survived is a bug in the tool. The cost is real: renaming a
  function means regenerating the citations that pointed at it. That cost is the feature —
  it is the moment where someone is forced to look at whether the prose is still true.
- **The tool cannot judge whether the prose is *accurate*, only whether the code it points
  at is *unchanged*.** A citation pinned to correct code under a paragraph of nonsense
  passes. This is a deliberate scope boundary, recorded in
  [goals-nongoals](../00-foundation/goals-nongoals.md).
- **A malformed token is invisible.** Fail-closed applies to tokens the parser recognizes;
  a token with a typo degrades to ordinary prose and is checked by nothing. This gap is
  real and was hit in this repository's own documentation — see
  [roadmap](../roadmap.md#near-miss-detection).
