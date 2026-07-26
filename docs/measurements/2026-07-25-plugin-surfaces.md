# Measured: Claude Code And Codex Plugin Surfaces

- Date: 2026-07-25
- Versions: `codex-cli 0.145.0`, Claude Code `2.1.220`
- Method: throwaway probe plugins installed into both harnesses, inspecting the resulting
  caches. Not read from documentation, except where a doc link is given. All probe artifacts
  were removed afterwards.
- Originally recorded on issue #6; moved here so it is versioned with the code it justifies.

This is the evidence base for [packaging](../04-distribution/packaging.md),
[ADR-0004](../adr/0004-both-marketplace-manifests-cc-omits-hooks.md), and
[ADR-0003](../adr/0003-root-skill-is-ssot-plugins-vendor-a-copy.md). Every design consequence
below is a decision that would otherwise rest on an assumption.

## Marketplace Manifest Location

Probe: a fixture repository carrying exactly one marketplace manifest, at a different path
each time, then `codex plugin marketplace add <path>` / `claude plugin marketplace add <path>`.

| Manifest path | Codex | Claude Code |
|---|---|---|
| `.agents/plugins/marketplace.json` | accepted — **official**, per [openai/plugins](https://github.com/openai/plugins) | rejected: `Marketplace file not found at .../.claude-plugin/marketplace.json` |
| `.claude-plugin/marketplace.json` | accepted — undocumented by OpenAI | accepted — official |
| `.cursor-plugin/marketplace.json` | accepted — undocumented by OpenAI | not tested |
| `.codex-plugin/marketplace.json` | rejected: `marketplace root does not contain a supported manifest` | — |
| `marketplace.json` at repository root | rejected, same error | — |

`.agents/plugins/api_marketplace.json` also appears in the Codex binary, documented as the
variant used by API-key logins.

Codex reading `.claude-plugin/marketplace.json` is real but **not a documented contract** — it
is compatibility behavior and could change. Confirmation that `.agents` is the production
path: `codex plugin list` resolves the bundled OpenAI marketplaces through
`.../openai-primary-runtime/.agents/plugins/marketplace.json`.

**Design consequence:** ship both official manifests rather than relying on the undocumented
compat path.

### Precedence When Both Exist

Probe: one fixture carrying both manifests, each listing a *different* plugin name so the
resolved source is unambiguous.

| Harness | Manifest resolved | Visible plugin |
|---|---|---|
| Codex | `.agents/plugins/marketplace.json` — **preferred over** `.claude-plugin/` | `pFromAgents`; `pFromClaude` absent |
| Claude Code | `.claude-plugin/marketplace.json` | `pFromClaude` installs; `pFromAgents` → `Plugin "pFromAgents" not found in marketplace` |

`codex plugin list` prints the resolved manifest path, which made this directly observable.
The two files are **not merged and not cross-checked** — each harness reads one and ignores
the other.

**Design consequence:** shipping both is safe, but tooling must keep them in agreement. If
the plugin name or `source` diverges, each harness silently gets a different view with no
error. The consistency check therefore covers the whole plugin entry, not just the version.

## How The Payload Is Installed

Both harnesses **copy** the plugin source into their own cache
(`~/.codex/plugins/cache/<mp>/<plugin>/<version>/`). Neither references it in place.

Probe: fixture with a 2 MB gitignored `node_modules/`, installed three ways.

| Plugin source layout | Claude Code | Codex |
|---|---|---|
| `source: "."` (repository root is the plugin) | works; `.git` excluded, **`node_modules` copied** (2.0 MB) | works; **`.git` and `node_modules` both copied** (2.2 MB) |
| `source: "./plugin"`, `plugin/skills` a **symlink** to `../skills` | works; symlink is **dereferenced** into a real directory, cache 12 KB, no leak | **`skills/` absent from the cache entirely** — the skill silently disappears |
| `source: "./plugin"`, skills a real directory | works, clean | works, clean |

**`.gitignore` is not respected by either copy.**

Claude Code has `claude --plugin-dir <path>`, which loads a plugin from disk with no copy —
usable as a dev loop. **No equivalent exists for Codex**; `codex plugin add` always copies.

**Design consequences:**

- Symlinking the skill directory is not viable. It breaks Codex silently, which is the worst
  available failure mode: install succeeds, skill is absent, nothing reports anything.
- `source: "."` is not viable. Every Codex install copies the repository's git history into
  the cache, once per installed version, and every local dev install drags `node_modules`.
- Therefore: a plugin subdirectory containing a committed, generated copy of the skill.

## Supported Plugin Surfaces

Codex plugin surfaces per [openai/plugins](https://github.com/openai/plugins): `skills/`,
`.app.json`, `.mcp.json`, `agents/`, `commands/`, `hooks.json`, `assets/`.

`commands/` **is** supported — verified by declaring `"commands": "./commands/"` in
`.codex-plugin/plugin.json` and confirming the directory landed in the plugin cache. An
earlier assumption that Codex plugins cannot carry slash commands was wrong; the official
Codex plugins simply do not ship any.

## Hook Events

From the Codex binary: `PreToolUse`, `PermissionRequest`, `PostToolUse`, `PreCompact`,
`PostCompact`, `SessionStart`, `SessionEnd`, `UserPromptSubmit`, `SubagentStart`,
`SubagentStop`, `Stop`.

Hook handler fields: `command`, `commandWindows`, `timeout`, `async`, `statusMessage`,
`additionalContextLimit`, `agent`, `type`, plus `matcher` / `hooks` grouping. Hook state is
trust-gated per entry via `trusted_hash` in `~/.codex/config.toml` — the consequences of which
are measured separately in [Codex hook semantics](2026-07-25-codex-hook-semantics.md).

`${PLUGIN_ROOT}` **is** expanded in Codex hook commands (`${CLAUDE_PLUGIN_ROOT}` in Claude
Code). It was **not** expanded in the MCP `command` field at Codex 0.142.0, where
plugin-provided MCP servers were also spawned with the user's working directory as cwd — only
PATH commands resolved. Not re-tested at 0.145.0, and now moot: no MCP server ships
([ADR-0002](../adr/0002-cli-is-the-interface-mcp-is-not.md)).

## Not Measured

- What filename Codex expects for hooks when the manifest `hooks` key is absent. The docs say
  `hooks.json`; an explicit key pointing at `hooks/codex-hooks.json` is known to work, which
  is what ships. Only affects conventional naming.
- Whether Claude Code's `--plugin-dir` and a marketplace install produce identical behavior
  for hooks. Assumed, not probed.
