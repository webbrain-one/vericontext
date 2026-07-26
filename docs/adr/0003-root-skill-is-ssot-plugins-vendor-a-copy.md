# 0003. The Root Skill Is The SSOT; Plugins Vendor A Copy

- Status: Accepted
- Date: 2026-07-25
- Version: v0.2.0
- Related: [0004 manifests](0004-both-marketplace-manifests-cc-omits-hooks.md), [packaging](../04-distribution/packaging.md)

## Context

The agent-facing skill has to be reachable three ways at once:

- `npx skills add amsminn/vericontext --skill vericontext`, which reads `skills/` at the
  repository root;
- the Claude Code plugin, which installs a payload directory;
- the Codex plugin, which installs the same payload directory.

Plugin payloads must be self-contained — the harness copies the payload directory into its
own cache, and anything outside it does not come along. That rules out the payload pointing
at the root skill, so the skill content has to exist in two places on disk.

Two places on disk means one of them is wrong eventually. The question is which mechanism
prevents that.

**A symlink was tried and does not work.** Codex silently drops a symlinked `skills/`
directory: the plugin installs, reports success, and the skill is simply absent. There is
no error and no warning. The same class of silent-drop applies to an undeclared `skills/`
key (see [0004](0004-both-marketplace-manifests-cc-omits-hooks.md)).

## Decision

**`skills/vericontext/` at the repository root is the single source of truth.
`plugins/vericontext/skills/vericontext/` is generated output.**

- `scripts/sync-plugin-skill.ts` copies the source into the payload verbatim, dereferencing
  any symlinks so the result is real files.
- The copy is committed, because a plugin marketplace installs from the repository as it
  stands — there is no build step between `git clone` and a working plugin.
- Editing the copy directly is prohibited. The next `npm run sync` silently reverts it,
  so the edit is not merely wrong, it is *lost*.
- `tests/manifest-consistency.test.ts` compares the two trees in full: contents, symlink
  status in both directions, and the executable bit. It rejects unsupported entry kinds
  loudly rather than skipping them, so a new kind of file cannot slip through the
  comparison unnoticed.
- CI and the publish workflow re-run the sync and fail if the working tree changes, so
  drift cannot reach a release even if a contributor forgets.

The naming is deliberately identical (`vericontext` in both places) so that a reader
comparing the two paths sees a copy rather than two similar things.

## Consequences

- **Editing the skill is a two-step operation**: edit `skills/vericontext/`, run
  `npm run sync`. Forgetting the second step is caught by the test, not by review.
- **The diff of a skill change is doubled**, since every edit appears twice. This is noise
  in review, accepted as the price of a payload that works in both harnesses.
- **Adding a third harness costs one manifest, not one skill copy** — the payload is shared,
  and only the harness-specific manifest and marketplace path differ. See
  [packaging](../04-distribution/packaging.md).
- **The direction of truth must stay stated where someone would edit the wrong file.** Both
  `AGENTS.md` and the payload's own path carry the warning, because a contributor who opens
  `plugins/vericontext/skills/vericontext/SKILL.md` first has no other signal.
