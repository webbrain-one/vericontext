# Harness Matrix

What each agent actually gets, and how much of it fires without cooperation.

## The Matrix

| Agent | Install | Skill | Write-time hook | End-of-turn gate | Real gate available |
|---|---|---|---|---|---|
| Claude Code | plugin | yes | yes | **yes** | git hook, CI |
| Codex | plugin | yes | yes | **yes**, after trust | git hook, CI |
| Antigravity | skill | yes | no | no | git hook, CI |
| Cursor | rules file | as text | no | no | git hook, CI |
| Windsurf | rules file | as text | no | no | git hook, CI |
| OpenCode | rules file | as text | no | no | git hook, CI |

The column that matters is the last one. For every agent in the table, the strongest
enforcement available is the same: the git hook, which does not care what wrote the document.
The plugin buys earlier feedback, not stronger feedback.

## Three Install Shapes

**Plugin (Claude Code, Codex).** One payload, each harness's own marketplace path.
Delivers the skill and three hooks. Nothing else to configure.

**Skill (Antigravity, and anything `npx skills add` supports).** The rules arrive as a real
skill the agent loads on demand. No hooks, so enforcement is advisory.

**Rules file (Cursor, Windsurf, OpenCode).** The agent takes project instructions as text.
No skill mechanism, no hooks. Everything reaches it as prose, which means the workflow has to
be *written into* the rules file rather than inferred — the CLI invocations included. The
recipe is in `skills/vericontext/references/cross-agent-setup.md`.

These three shapes are why an MCP server existed and why it was removed: it addressed the
rules-file row by putting the operations in a tool list, but it could never move any row from
advisory to mechanical, because hooks cannot call MCP tools. See
[ADR-0002](../adr/0002-cli-is-the-interface-mcp-is-not.md).

## The Codex Trust Gate

**Installing the plugin is not sufficient on Codex.** Hooks are trust-gated per hook source,
separately from plugin installation, and `codex exec` **silently no-ops an untrusted hook** —
no prompt, no error, no log entry. A user who only ever runs `codex exec` would reasonably
conclude the plugin works while nothing has ever fired.

Trust is granted by one interactive `codex` session. Measured as working whether or not the
project directory was already trusted. Details and the raw evidence are in
[Codex hook semantics](../measurements/2026-07-25-codex-hook-semantics.md).

This is documented in the README under Setup rather than buried here, because it is the
difference between the tool working and appearing to work.

## Event Name Differences

The two harnesses do not name the same things the same way, which is why one script serves
both:

| | Claude Code | Codex |
|---|---|---|
| Document edit | `PreToolUse` / `Edit\|Write` | `PreToolUse` / `apply_patch` |
| Subagent start | `PreToolUse` / `Task` | `SubagentStart` |
| End of turn | `Stop` | `Stop` |
| Plugin root variable | `${CLAUDE_PLUGIN_ROOT}` | `${PLUGIN_ROOT}` |

One further payload difference forces real work in the hook: Codex's `apply_patch` payload
carries **no path field**. The edited file has to be parsed out of the
`*** Add File:` / `*** Update File:` / `*** Delete File:` headers inside
`tool_input.command`. Claude Code supplies the path directly.
<!-- [[vctx:plugins/vericontext/hooks/vctx-hook.sh#L1-L174@1943c60f]] -->

## Adding A Harness

The payload under `plugins/vericontext/` does not change. What a new harness needs:

1. Its marketplace manifest path, pointing at the same payload.
2. Its plugin manifest, declaring whatever it does not auto-discover.
3. Its event names mapped onto the three existing hook modes — `pre-edit`, `pre-subagent`,
   `verify`.
4. Measurements, not assumptions, for: whether a nonzero `Stop` exit reaches the model,
   whether hooks are trust-gated, and what the edit payload actually contains.

Step 4 is the one that has repeatedly mattered. Both surprises in this project — the
duplicate-hooks install failure and the silent Codex trust gate — were found by probing, and
neither was in any documentation. Whether to take on more harnesses is
[roadmap M2](../roadmap.md#m2--harnesses-beyond-claude-code-and-codex).
