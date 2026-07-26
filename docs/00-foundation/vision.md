# Vision

## The Problem

Documentation that describes code goes stale silently, and nothing in a normal development
loop notices. The document still renders. The prose still reads plausibly. The compiler,
the test suite, and code review all pass, because the document and the code it describes
are edited at different times, by different people, for different reasons.

This has always been a nuisance. With LLM agents in the loop it becomes a defect that
compounds. An agent reads the repository's documentation as ground truth about the code —
that is what documentation is *for*, and an agent has no colleague to ask. A stale document
does not merely fail to help; it teaches the agent something false, and the agent writes
more code and more documentation on top of that false belief. The error propagates instead
of staying local.

Every conventional remedy has the same structure: it depends on the writer remembering.
Style guides, review checklists, "update the docs" in the definition of done, and
instructions in the agent's prompt all fail in exactly the case that matters — when someone
does not realize a document referenced the code they just changed.

## The Approach

Make the claim mechanically checkable, then check it on a schedule nobody has to remember.

A document that references code embeds the SHA-256 hash of the exact bytes it describes.
Verification recomputes the hash and compares. If the referenced lines changed at all, the
claim fails. No heuristics, no similarity thresholds, no judgment.

That is the whole idea. The rest of the system exists to make the check happen without
anyone choosing to run it: an agent skill that says when to write citations, plugin hooks
that fire on document edits and at the end of every turn, a git hook that gates commits,
and a CI step. See [enforcement layers](../03-enforcement/layers.md).

## Who It Is For

Repositories where agents read and write the documentation. Concretely, a project where
`AGENTS.md`, `CLAUDE.md`, module READMEs, or architecture notes are part of how work gets
done — and where the cost of an agent believing a stale document is higher than the cost of
regenerating a hash after a refactor.

It is a poor fit for prose that does not reference code, for documentation kept in a
separate system from the code it describes, and for repositories where nobody would fix a
failing check.

## What It Is Not

vericontext verifies that the code a document points at is *unchanged*. It cannot verify
that the prose is *correct*. A citation pinned to the right lines, under a paragraph of
nonsense, passes.

This is a deliberate boundary, not a gap awaiting a feature. Judging whether prose
accurately describes code requires a model, and a model's judgment is neither deterministic
nor auditable — which would forfeit the one property that makes the gate trustworthy enough
to block a commit. The tool answers a narrow question exactly, and leaves the broad question
to review.

See [goals and non-goals](goals-nongoals.md) for the full boundary.
