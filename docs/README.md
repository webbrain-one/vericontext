# VeriContext Design Documentation

vericontext makes a document's claims about code mechanically checkable. A reference to code
carries the SHA-256 hash of the exact lines it describes; verification recomputes the hash and
fails if they changed. This `docs` directory is the SSOT for the design and the decisions
behind it.

## One-Line Definition

> A deterministic staleness detector for documentation: content-addressed claims about code,
> verified fail-closed by gates that fire without anyone remembering to run them.

## Design Summary

- **The hash is the primitive.** Not a line range, not a git revision — content, so a claim
  breaks when the thing it described is replaced. ([ADR-0001](adr/0001-content-hash-as-the-trust-primitive.md))
- **Determinism is load-bearing.** Strict UTF-8, EOL normalized to `\n`, symlinks and binaries
  refused. A verifier that is occasionally wrong is one people learn to bypass, and a bypassed
  gate equals no gate.
- **Fail-closed everywhere.** Anything the verifier could not evaluate is a failure. Reporting
  `ok` when it could not look is worse than reporting nothing, because it manufactures
  confidence. ([ADR-0006](adr/0006-trust-git-for-scanning-fail-closed-otherwise.md))
- **Enforcement is layered by how little it trusts.** Write-time reminder, end-of-turn gate,
  commit gate, CI. Only the last two are independent of the agent. ([layers](03-enforcement/layers.md))
- **The CLI is the whole interface.** No server, no daemon, no tool registration — hooks cannot
  call MCP tools, so a second interface could never gate anything. ([ADR-0002](adr/0002-cli-is-the-interface-mcp-is-not.md))
- **One skill, one hook script, two harnesses.** The root skill is the source of truth; the
  plugin vendors a generated copy, because Codex silently drops a symlinked skill directory.
  ([ADR-0003](adr/0003-root-skill-is-ssot-plugins-vendor-a-copy.md))
- **Documents that ship must not assert anything.** A skill installed into someone else's
  repository is verified *there*, so its examples are escaped. ([ADR-0005](adr/0005-no-live-citations-in-distributed-documents.md))
- **What it cannot do is fixed, not pending.** It proves cited code is unchanged, never that the
  prose is correct. ([goals and non-goals](00-foundation/goals-nongoals.md))

## Stack At A Glance

| Area | Choice | Reason |
|---|---|---|
| Language | TypeScript, ESM, Node 20+ | Runs from `npx` with no global install |
| Runtime dependencies | `commander`, and nothing else | Install time matters for a tool invoked through `npx` |
| Hash | SHA-256 over canonical text, displayed as 8 hex chars | Detecting edits, not resisting attackers |
| Distribution | npm package + one plugin payload, two marketplace manifests | Each harness only reads its own path |
| Hooks | one bash script, per-harness event manifests | Adding a harness adds a manifest, not a script |
| Tests | vitest, 138 tests | Includes mutation checks — this project has repeatedly produced tests that passed for the wrong reason |
| Publishing | npm trusted publishing (OIDC) | No token exists to leak, expire, or rotate |

## Document Index

### 00 — Foundation
- [vision.md](00-foundation/vision.md) — the problem, the approach, who it is for, what it is not
- [goals-nongoals.md](00-foundation/goals-nongoals.md) — G1–G8, non-goals, shipped scope
- [glossary.md](00-foundation/glossary.md) — terms used with a specific meaning

### 01 — Format
The token grammar is the product's contract with every document ever written. Changing it
invalidates hashes that live in other people's repositories.
- [citation.md](01-format/citation.md) — grammar, how the hash is computed, whole-file form
- [structure-claims.md](01-format/structure-claims.md) — `exists-dir` and `missing`, and why the file kinds are not used
- [error-codes.md](01-format/error-codes.md) — every `ErrorReason`, its cause, and its fix

### 02 — Verification
- [canonical-text.md](02-verification/canonical-text.md) — the read-and-normalize pipeline, why each refusal exists, path confinement
- [workspace-scan.md](02-verification/workspace-scan.md) — git mode vs walk mode, repository boundaries, the fail-closed rules

### 03 — Enforcement
- [layers.md](03-enforcement/layers.md) — four layers, ordered by how little they trust, and what each cannot do
- [harness-matrix.md](03-enforcement/harness-matrix.md) — what each agent gets, the Codex trust gate, adding a harness

### 04 — Distribution
- [packaging.md](04-distribution/packaging.md) — layout, the generated copy, the deliberate manifest asymmetry, version unification
- [release.md](04-distribution/release.md) — ordering, gates, OIDC, the 404 trap, checklist

### Measurements
Probed, not read from documentation. Each one is a design decision that would otherwise rest on
an assumption.
- [2026-07-25-plugin-surfaces.md](measurements/2026-07-25-plugin-surfaces.md) — marketplace paths, install copying, plugin surfaces, hook events
- [2026-07-25-codex-hook-semantics.md](measurements/2026-07-25-codex-hook-semantics.md) — `Stop` blocking, `apply_patch` matcher, the silent trust gate, `stop_hook_active`

### ADR — Decisions
- [0001](adr/0001-content-hash-as-the-trust-primitive.md) — the content hash is the trust primitive
- [0002](adr/0002-cli-is-the-interface-mcp-is-not.md) — the CLI is the interface; MCP is not
- [0003](adr/0003-root-skill-is-ssot-plugins-vendor-a-copy.md) — the root skill is the SSOT; plugins vendor a copy
- [0004](adr/0004-both-marketplace-manifests-cc-omits-hooks.md) — ship both marketplace manifests; the Claude Code manifest omits `hooks`
- [0005](adr/0005-no-live-citations-in-distributed-documents.md) — no live citations in documents that get distributed
- [0006](adr/0006-trust-git-for-scanning-fail-closed-otherwise.md) — trust git for scanning; fail closed on everything else
- [0007](adr/0007-hash-whole-files-instead-of-exists-file.md) — hash whole files instead of claiming they exist

### [roadmap.md](roadmap.md)
M1 shipped, M2 open, M3 decided, plus two known gaps: near-miss detection and the
`exists-file` migration.

## Reading Order

1. New readers: [vision](00-foundation/vision.md), then [citation format](01-format/citation.md).
2. Changing the token grammar or hashing: [citation](01-format/citation.md) and
   [canonical text](02-verification/canonical-text.md) together — and understand that a change
   to either invalidates every existing token in every repository.
3. Changing what gets verified: [workspace scan](02-verification/workspace-scan.md) and
   [ADR-0006](adr/0006-trust-git-for-scanning-fail-closed-otherwise.md).
4. Changing hooks or adding a harness: [layers](03-enforcement/layers.md),
   [harness matrix](03-enforcement/harness-matrix.md), then both
   [measurements](measurements/) before assuming anything.
5. Releasing: [release](04-distribution/release.md).

## Boundaries Against Other Documentation

`docs/` is the SSOT for design and decisions, not for everything. The split:

| Location | Owns |
|---|---|
| `docs/` | design, rationale, decisions, measurements, roadmap |
| `src/**/README.md` | module implementation detail, next to the code, pinned by citations |
| `README.md` | the user-facing front door |
| `AGENTS.md` | the agent entry point — conventions, commands, anti-patterns, and links here |
| `CONTRIBUTING.md` | contributor mechanics |
| `skills/` | what the agent is told to do, distributed to other repositories |

Module READMEs deliberately stay beside their code rather than moving here: they are tied to
the code by citations, which is the strongest drift protection available, and moving them away
would weaken it.

## SSOT Rules

- Design and rationale live here. If a decision is explained in two places, this is the one
  that is right and the other should link to it.
- **Cite what you assert.** `docs/` is excluded from the npm package, so its claims are only
  ever evaluated in this repository, where they are true. Live citations belong here — and must
  be generated with `vericontext cite`, never typed.
- **Escape what you merely illustrate.** These documents discuss the token grammar constantly,
  and an unescaped example is a real claim about whatever path it names. Illustrations get a
  zero-width space after the first bracket; assertions get a generated token. The two are
  different things that look identical, which is exactly why the rule has to be written down.
  See [ADR-0005](adr/0005-no-live-citations-in-distributed-documents.md).
- Record what was *measured* separately from what was *decided*. A measurement has a date and a
  version; a decision has a rationale that outlives them.
- Write down what a component **cannot** do. Every serious defect in this project's history came
  from an unstated boundary, not from a missing feature.
- Prefer relative links between files.
- No status logs, no audit trails, no work-in-progress notes. Those belong in git history and
  the issue tracker.
