# 0002. The CLI Is The Interface; MCP Is Not

- Status: Accepted
- Date: 2026-07-26
- Version: v0.3.0
- Related: [0001 hash primitive](0001-content-hash-as-the-trust-primitive.md), [enforcement layers](../03-enforcement/layers.md), [harness matrix](../03-enforcement/harness-matrix.md)

## Context

vericontext shipped an MCP stdio server from its first commit, exposing `vctx_cite`,
`vctx_claim` and `vctx_verify_workspace` as tools. It was removed in 0.3.0. This records
why it existed, why the reasoning did not hold, and why removal is the right end state
rather than a simplification for its own sake.

**Why it was there.** The original README carried an install table marking MCP as "needed"
for some agents and not others. That column maps exactly onto one distinction: whether the
agent installs vericontext as a *skill* or as a *rules file*. Claude Code and Antigravity
take a skill; Cursor, Windsurf and OpenCode take rules text. For the rules-file agents,
registering an MCP server put the three operations in the tool list — visible at the moment
the agent decides what to do, rather than buried in instructions it has to recall.

So MCP bought **discoverability**. It never bought enforcement, and it could not: hooks
cannot call MCP tools, so the layer that actually fires without model cooperation has no
access to it.

**The rationale was internally inconsistent from the start.** The same initial commit that
marked Codex as needing MCP also shipped a `SKILL.md` stating that Codex runs the CLI
through the shell and reads `AGENTS.md`. Both cannot be right. The table was written from
an assumption about how each agent reaches a capability, and that assumption was never
measured against any of them.

## Decision

**Remove the MCP server. The CLI is the only interface.**

The system has three jobs, and only one of them was contested:

| Job | Owner |
|---|---|
| Knowing the rules | the skill / rules file |
| Reaching the tool | the shell CLI |
| Forcing the check | plugin hooks, git hook, CI |

MCP was a second implementation of *reaching*. The reasons it does not earn its place:

1. **It can never become the enforcement layer.** Hooks cannot call MCP tools, so MCP is
   permanently capped at advisory — in a tool whose entire thesis is that advice does not
   hold ([0001](0001-content-hash-as-the-trust-primitive.md)). Every other surface either
   instructs or enforces. This one did neither.
2. **The set of agents that need it is empty.** Every MCP-capable agent is an agentic
   coding tool, and every one of those can run a shell command. There is no user who could
   reach the capability through MCP and not through `npx vericontext cite`. The gain was
   purely ergonomic.
3. **That ergonomic gain was paid for with worse setup.** Registering an MCP server means
   hand-editing a JSON config. Installing the skill is `npx skills add`. The same users
   paid more to get less.
4. **It contradicted the product.** Documenting an MCP setup path in a fail-closed
   verification tool invites the reading that installing it provides coverage. It does not.
   A user who wired up the server and believed they were protected was worse off than one
   who knew they had nothing.
5. **It was never validated.** No measurement ever showed that tool registration improved
   citation compliance over rules text plus a shell command. A surface with no measured
   consumer cannot be calibrated and rots into a claim the code no longer supports.

What the rules-file agents get instead is what they should have had all along: an explicit
CLI workflow written into their rules file, plus the git hook — which is a real gate,
because it runs on commit regardless of which agent wrote the document, and does not
depend on the agent cooperating. See [harness matrix](../03-enforcement/harness-matrix.md).

## Consequences

- **Breaking for anyone who registered the server by hand.** `vericontext mcp` no longer
  exists; the command fails loudly rather than silently degrading. The migration is the
  CLI workflow in `references/cross-agent-setup.md`.
- **Runtime dependencies drop to one.** `@modelcontextprotocol/sdk` and `zod` were used
  only by the server. Only `commander` remains, which shortens install time for a tool
  that is mostly invoked through `npx`.
- **The removal is guarded by a test**, not just by absence. `tests/manifest-consistency.test.ts`
  asserts no MCP dependency, no `mcp` keyword, no `src/mcp`, no `mcpServers` in either
  plugin manifest, and no MCP subcommand in the built CLI. Re-adding a server means
  re-opening this ADR, not just adding a file.
- **This is reversible on evidence, and only on evidence.** The one thing that would
  overturn it is a measurement showing that tool registration meaningfully raises
  compliance on a rules-file agent — `skills/vericontext/evals/` holds the harness for it.
  Absent that number, a second surface that can never gate is not worth its keep.
- **A single adapter is now the whole surface**, which makes the "thin adapter, rich core"
  rule in `src/AGENTS.md` less obviously necessary. It is kept deliberately: it is what
  would make a future adapter behave identically instead of growing a parallel
  implementation.
