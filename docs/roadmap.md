# Roadmap

Where the project has been and what is genuinely undecided. Settled decisions live in
[adr/](adr/); this page holds direction and open questions.

Migrated from issue #5, which tracked M1 as a spec.

## M1 — Skill To Plugin ✅ Shipped in 0.2.0

**The situation.** The agent skill was the common denominator when Claude Code had plugins and
Codex did not. Codex has plugins now, so the common denominator moved up.

What the skill-only form cost:

- Setup was manual — hand-editing config and `cp`-ing git hooks into place.
- Enforcement was uneven. The `hooks:` block in `SKILL.md` frontmatter is read by Claude Code
  and inert everywhere else; Codex got guidance text only.
- The one mechanical gate was opt-in, easy to miss, and its documented install command was
  silently ineffective in any repository setting `core.hooksPath` — including this one.
- Scan logic was triplicated across three shell scripts with three exclude lists and no test
  coverage.

**What shipped.** One payload under `plugins/vericontext/`, reachable from each harness's own
official marketplace path. `verify workspace --all` as a single implementation with test
coverage. Three hooks per harness, mapped onto one script. Fail-closed scanning. Tests 69 → 138.

See [packaging](04-distribution/packaging.md) and
[enforcement layers](03-enforcement/layers.md).

**Two things the spec got wrong**, both found during implementation and worth recording because
the spec read plausibly:

- It specified `hooks: "./hooks/hooks.json"` in the Claude Code plugin manifest. Declaring that
  key makes Claude Code refuse the plugin outright
  ([ADR-0004](adr/0004-both-marketplace-manifests-cc-omits-hooks.md)).
- It specified `--all` with no fail-closed requirements at all, which left a chain of paths that
  returned success while verifying nothing
  ([ADR-0006](adr/0006-trust-git-for-scanning-fail-closed-otherwise.md)).

**Follow-on releases.** 0.2.1 restored MCP setup guidance that 0.2.0 had removed without giving
rules-file agents any replacement. 0.3.0 replaced it properly — an explicit CLI workflow for
those agents — and removed the MCP server.

## M2 — Harnesses Beyond Claude Code And Codex

**Status: open.** Tracked in issue #3.

Antigravity installs the skill; Cursor, Windsurf and OpenCode take a rules file. None get hooks,
so enforcement for all four is advisory unless the user installs the git hook. The question is
whether any of them warrant first-class support — a plugin manifest and measured hook semantics —
or whether the rules-file recipe plus the git hook is the right permanent answer.

What a decision needs:

1. Whether each harness has a plugin mechanism at all, and where its marketplace manifest lives.
2. Measured answers to the same three questions that mattered for Codex: does a nonzero
   end-of-turn hook exit reach the model, are hooks trust-gated, and what does the edit payload
   contain. Assumptions here have been wrong twice.
3. Whether the added surface is worth its maintenance, given that the git hook already provides
   the strongest gate for every one of these agents.

The measurement checklist is in [harness matrix](03-enforcement/harness-matrix.md#adding-a-harness).

## M3 — The MCP Server ✅ Decided; removed in 0.3.0

Tracked in issue #4, resolved by
[ADR-0002](adr/0002-cli-is-the-interface-mcp-is-not.md).

The server bought discoverability for rules-file agents and could never buy enforcement, because
hooks cannot call MCP tools. Its original rationale was internally contradictory from the first
commit and was never measured. Removed, guarded by a test, reversible only on evidence.

## Near-Miss Detection

**Status: open.** Not yet filed as a decision, because the fix is not obvious.

A citation-shaped string that is not a valid token degrades silently to prose. Five such tokens
shipped in this repository's own documentation — brackets omitted, hashes correct — and
`npm run verify` passed the entire time, because there was nothing there to fail. AGENTS.md was
checking 22 tokens where it should have checked 25.

This is a real gap in a fail-closed tool: **fail-closed currently applies only to tokens the
parser recognizes.** The same failure mode covers a zero-width-space escape copied out of a
distributed document into a repository document, where it looks like a live citation and asserts
nothing ([ADR-0005](adr/0005-no-live-citations-in-distributed-documents.md)).

What a fix has to get right:

- Flag strings that are nearly tokens without flagging deliberate escaped examples, which are
  *also* nearly tokens and are correct.
- Not fire on prose that legitimately discusses the syntax — this documentation does so
  constantly.
- Decide whether a near-miss is a failure or a warning. A failure is more useful and risks
  breaking documents that were previously passing.

## `exists-file` Migration

**Status: open, low priority.**

[ADR-0007](adr/0007-hash-whole-files-instead-of-exists-file.md) prohibits `exists-file` in favor
of whole-file hashes, and the shipped skill states it in five places. This repository does not yet
comply: 16 claims remain across 7 documents, predating the rule.

Several are outright redundant — the same document already whole-file-hashes the same path, so
replacing them costs nothing. Those should go first. The remainder trade existence claims for
higher-churn content claims, which is the right trade but produces regeneration work, so it lands
deliberately rather than inside a release.

Nothing enforces the rule mechanically; a document using `exists-file` verifies cleanly because
the claim is true, just weaker than it should be. That gap between guidance and gate is why the
repository drifted from it.

## Not Planned

- Automatic git hook installation. Templates and instructions ship; writing into `.git/hooks`
  unasked is how a tool gets uninstalled.
- Automatic citation repair. Regenerating a hash without reading the prose around it defeats the
  purpose.
- Semantic verification of whether prose is correct. See
  [goals and non-goals](00-foundation/goals-nongoals.md).
