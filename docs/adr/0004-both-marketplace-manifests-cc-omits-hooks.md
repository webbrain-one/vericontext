# 0004. Ship Both Marketplace Manifests; The Claude Code Manifest Omits `hooks`

- Status: Accepted
- Date: 2026-07-25
- Version: v0.2.0
- Related: [0003 skill SSOT](0003-root-skill-is-ssot-plugins-vendor-a-copy.md), [packaging](../04-distribution/packaging.md), [measured surfaces](../measurements/2026-07-25-plugin-surfaces.md)

## Context

Claude Code and Codex both install plugins from a marketplace manifest, and they do not
look in the same place. Everything below was measured with throwaway probe plugins rather
than read from documentation; the full evidence is in
[measurements](../measurements/2026-07-25-plugin-surfaces.md).

Claude Code reads `.claude-plugin/marketplace.json` and nothing else. Codex's official
path is `.agents/plugins/marketplace.json` — but Codex *also* accepts
`.claude-plugin/marketplace.json`. That compatibility is real and undocumented by OpenAI,
and when both files exist Codex prefers `.agents/`. The two manifests are never merged and
never cross-checked: each harness reads one file and ignores the other.

Relying on the compat path would mean shipping a single `.claude-plugin/` manifest and
letting Codex find it. That works today and is not a contract.

A second asymmetry sits inside the plugin manifests themselves, and it is sharper because
both of its failure modes are silent or misleading:

- Claude Code auto-discovers `hooks/hooks.json` by convention. Declaring a `hooks` key
  that points at the same file makes it refuse to load the plugin at all —
  *"Duplicate hooks file detected"*. This was hit during a real install, not predicted.
- Codex auto-discovers nothing. An undeclared `hooks` key means no hooks, and an undeclared
  `skills` key means the skill directory is silently dropped, exactly like a symlinked one
  ([0003](0003-root-skill-is-ssot-plugins-vendor-a-copy.md)).

So the correct manifest for one harness is the broken manifest for the other.

## Decision

**Ship both official marketplace manifests, byte-identical, and let each harness read its
own.** `.claude-plugin/marketplace.json` and `.agents/plugins/marketplace.json` both point
at `./plugins/vericontext`. Neither depends on the other harness's compatibility behavior.

**Keep the two plugin manifests deliberately asymmetric:**

| | `.claude-plugin/plugin.json` | `.codex-plugin/plugin.json` |
|---|---|---|
| `hooks` | **must be absent** — declaring it blocks install | **must be present** — nothing is discovered |
| `skills` | discovered by convention | **must be declared** — otherwise silently dropped |

`tests/manifest-consistency.test.ts` pins both sides, and the test's name states the
reason. A change that makes it fail is reintroducing the bug, not cleaning up a duplicate.

## Consequences

- **The manifests look like an inconsistency and must not be "fixed".** This is the whole
  reason the rationale is written into the test name and into `AGENTS.md`: the natural
  instinct on reading them side by side is to make them agree, and doing so breaks
  installation on one harness or the other.
- **Two marketplace files must stay in sync.** They are compared for identity by the same
  test, so divergence fails the build rather than producing a plugin that installs
  differently depending on which agent a user happens to run.
- **A third harness is additive.** Its marketplace manifest and plugin manifest are new
  files; the payload under `plugins/vericontext/` is untouched.
- **The compat path is deliberately unused.** Codex reading `.claude-plugin/` is
  undocumented behavior that could change without notice, and depending on a competitor's
  compatibility shim to ship a product is not a plan.
