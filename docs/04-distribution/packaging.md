# Packaging

How one skill and one hook script reach two harnesses and an npm package without becoming
three implementations.

## Repository Layout

```
vericontext/
├── .claude-plugin/marketplace.json   Claude Code's official marketplace path
├── .agents/plugins/marketplace.json  Codex's official marketplace path (identical entry)
├── plugins/vericontext/              THE PAYLOAD — what both harnesses install
│   ├── .claude-plugin/plugin.json    no `hooks` key, deliberately
│   ├── .codex-plugin/plugin.json     declares `hooks` and `skills`, deliberately
│   ├── hooks/                        vctx-hook.sh, hooks.json, codex-hooks.json, VERSION
│   └── skills/vericontext/           GENERATED from skills/vericontext — never edit
├── skills/vericontext/               SSOT for the distributable skill
├── src/                              the CLI
├── scripts/sync-plugin-skill.ts      the only writer of the generated copy
└── tests/manifest-consistency.test.ts enforces everything on this page
```

**The repository root is not a plugin.** The payload is `plugins/vericontext/`, and a harness
copies that directory into its own cache. Anything outside it does not come along — which is
what forces the skill to exist twice on disk.

## The Generated Copy

`skills/vericontext/` is the source of truth. `plugins/vericontext/skills/vericontext/` is
output, produced by `npm run sync`, and committed — a marketplace installs the repository as
it stands, with no build step between `git clone` and a working plugin.

A symlink would be the obvious alternative and does not work: **Codex silently drops a
symlinked `skills/` directory.** The plugin installs, reports success, and the skill is
absent. The sync script therefore dereferences symlinks so the result is real files.

Editing the copy directly is worse than wrong — the next sync reverts it, so the edit is
*lost*. Both the test suite and CI re-run the sync and fail if the tree changes.

Full reasoning: [ADR-0003](../adr/0003-root-skill-is-ssot-plugins-vendor-a-copy.md).

## Two Marketplace Manifests

Claude Code reads `.claude-plugin/marketplace.json` and nothing else. Codex's official path
is `.agents/plugins/marketplace.json`. Both ship, byte-identical, both pointing at
`./plugins/vericontext`.

Codex *also* accepts `.claude-plugin/marketplace.json`, and prefers `.agents/` when both
exist. That compatibility is real and undocumented by OpenAI, so it is deliberately unused:
depending on a competitor's compatibility shim to ship a product is not a plan.

## The Deliberate Manifest Asymmetry

**Do not make these two files agree.** The instinct on reading them side by side is to tidy
them into symmetry, and doing so breaks installation:

| Key | `.claude-plugin/plugin.json` | `.codex-plugin/plugin.json` |
|---|---|---|
| `hooks` | **absent** — declaring it makes Claude Code refuse the plugin with *"Duplicate hooks file detected"*, because it already auto-discovers `hooks/hooks.json` | **required** — Codex auto-discovers nothing |
| `skills` | discovered by convention | **required** — an undeclared `skills/` is silently dropped |

Both failure modes are hostile: one blocks install with a misleading message, the other
succeeds while delivering nothing. The duplicate-hooks failure was hit during a real install,
not predicted from documentation.

`tests/manifest-consistency.test.ts` pins both sides, and its test name states why. A change
that makes it fail is reintroducing the bug.
<!-- [[vctx:plugins/vericontext/.claude-plugin/plugin.json#L1-L13@6687b4f0]] -->
<!-- [[vctx:plugins/vericontext/.codex-plugin/plugin.json#L1-L29@3d2aa07d]] -->

Full reasoning: [ADR-0004](../adr/0004-both-marketplace-manifests-cc-omits-hooks.md).

## One Hook Script, Two Harnesses

`plugins/vericontext/hooks/vctx-hook.sh` serves both. It takes a mode —
`pre-edit`, `pre-subagent`, `verify` — and each harness's hook manifest maps its own event
names onto those three. Adding a harness adds a manifest, not a script.

The script is defensive by construction because it runs on every document edit in both
harnesses:

- It exits 0 on every path except `verify`, which exits 2 on failure. A crash in a reminder
  hook must never block the agent's work.
- It requires both a leading `{` and a `"hook_event_name"` field before treating input as a
  hook payload, so an unrelated invocation cannot make it act.
- String and boolean extraction use pipe-free bash `[[ =~ ]]` rather than spawning
  subprocesses, because this runs in a 5-second timeout on every edit.
<!-- [[vctx:plugins/vericontext/hooks/vctx-hook.sh#L1-L174@1943c60f]] -->
<!-- [[vctx:scripts/sync-plugin-skill.ts#L1-L24@37e92abd]] -->

## Version Unification

One version, six places: `package.json`, both plugin manifests, `hooks/VERSION`, and the
generated skill copy's derivation of them. They are pinned equal by
`tests/manifest-consistency.test.ts`.

This exists because the hooks resolve their CLI through `npx`, so a plugin ahead of its npm
release installs successfully and then every hook silently no-ops. `npm version` does **not**
update the plugin manifests — the test is what catches that, and it has caught it.

Release ordering follows from the same fact: **publish npm first, then point anyone at the
marketplace.** See [release](release.md).
