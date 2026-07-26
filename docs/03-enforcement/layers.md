# Enforcement Layers

A hash that nobody recomputes is a comment. This chapter fixes what makes the check happen
without anyone choosing to run it, and — more importantly — what each layer *cannot* do.

The layers are ordered by how little they depend on cooperation.

## Layer 1 — Write Time (advisory)

**What fires:** a `PreToolUse` hook when the agent is about to edit a file.

- Claude Code: matcher `Edit|Write`
- Codex: matcher `apply_patch`

The hook inspects the edit target, and if it is a document, emits the citation rules as
context. It always exits 0. It is a reminder, delivered at the one moment the agent is
actually deciding what to write.

**What it cannot do.** It cannot inspect the content being written — it runs *before* the
edit — so it cannot tell whether the resulting document is honest. It also cannot block:
blocking every document edit until the agent has cited correctly would make the tool
unusable. This layer improves the odds; it does not gate.

A third `PreToolUse` variant propagates the rules into subagent prompts — Claude Code's
`Task` matcher, Codex's `SubagentStart` event — because a subagent starts with a fresh
context and would otherwise not know the rules apply to it.
<!-- [[vctx:plugins/vericontext/hooks/hooks.json#L1-L37@73f550ba]] -->
<!-- [[vctx:plugins/vericontext/hooks/codex-hooks.json#L1-L40@ec75c846]] -->

## Layer 2 — End Of Turn (mechanical)

**What fires:** a `Stop` hook running `verify workspace --all`.

On failure it exits 2, and the failing claims go back to the model. This is the first layer
that does not depend on the agent remembering anything: it fires whether or not the agent
thought about citations, and the agent cannot finish the turn without seeing the result.

Both harnesses genuinely block. Codex delivers a nonzero `Stop` exit to the model as a
`<hook_prompt>` user message rather than discarding it — this was measured, not assumed, and
the measurement is in
[Codex hook semantics](../measurements/2026-07-25-codex-hook-semantics.md).

**Re-entry is a real hazard.** An unconditional `Stop` hook fires again after the model
responds to it, and again after that. A probe hook did this 36 times in three minutes and
never converged; it had to be killed by hand. Both harnesses provide `stop_hook_active` in
the payload — false on the first firing, true afterwards — and the shipped hook keys off it.
This is load-bearing, not defensive.

**What it cannot do.** It runs at end of turn, so a document can be wrong for the whole turn.
And it is scoped to an agent session: nothing about it protects a commit made by hand.

## Layer 3 — Commit And Push (mechanical, agent-independent)

**What fires:** `pre-commit` / `pre-push` git hooks running the same `--all` verification.

This is the only layer that does not care what wrote the document. A human editing in an
editor, an agent with no plugin, a rules-file agent that ignored its instructions — all hit
the same gate. It is the strongest enforcement the tool has.

It is **not installed automatically**. Templates ship under `skills/vericontext/git-hooks/`
and installation is a documented, opt-in step: a tool that writes into `.git/hooks` unasked
is a tool people uninstall. Installation resolves `core.hooksPath` first, because git ignores
`.git/hooks` entirely when that is set — husky and lefthook both set it, and so does this
repository.

The gate is quiet when it passes. It prints one line on success and the full report on stderr
only when it blocks; streaming the whole `--all` JSON on every commit trained users to ignore
it.
<!-- [[vctx:skills/vericontext/git-hooks/vctx-verify-docs#L1-L31@b7fdae15]] -->

## Layer 4 — CI (mechanical, final)

One step, no configuration:

```yaml
- run: npx -y vericontext verify workspace --root . --all --json
```

Catches anything that bypassed the local hooks — including `--no-verify`, which is worth
naming because it is the intended escape hatch for someone mid-rebase and the exact hole CI
closes.

## What No Layer Does

None of them can tell whether the prose is *correct*. Every layer verifies that cited code is
unchanged. A citation pinned to the right lines under a false sentence passes every gate in
this chapter. That boundary is deliberate — see
[goals and non-goals](../00-foundation/goals-nongoals.md).

And none of them see a malformed token. A citation with a missing bracket is prose to the
parser, so it is invisible to all four layers while looking verified to every reader. See
[roadmap](../roadmap.md#near-miss-detection).

## Per-Harness Reality

Layers 1 and 2 require the plugin, which only Claude Code and Codex install. Layers 3 and 4
work everywhere and depend on nothing. The full breakdown, including the Codex trust gate
that silently disables hooks under `codex exec`, is in
[harness matrix](harness-matrix.md).
