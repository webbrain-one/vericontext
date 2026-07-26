# VeriContext Cross-Agent Setup

## Claude Code / Codex — plugin (recommended)

Claude Code:
```bash
claude plugin marketplace add amsminn/vericontext
claude plugin install vericontext@vericontext
```

Codex:
```bash
codex plugin marketplace add amsminn/vericontext
codex plugin add vericontext@vericontext
```

The plugin brings the skill and the hooks. Nothing else to configure.

## Other agents — skill only

```bash
npx skills add amsminn/vericontext --skill vericontext
```

The skill carries the citation rules but no hooks, so enforcement is advisory.
Run verification manually at the end of a task:

```bash
npx vericontext verify workspace --root . --all --json
```

### Optional: register the MCP server

Some agents — Cursor, Windsurf, OpenCode — install this as a rules file rather than
as a skill, and get no hooks from us. For those, registering the MCP server puts
`vctx_cite`, `vctx_claim` and `vctx_verify_workspace` in the agent's tool list, where
they are visible at the moment it decides what to do:

```json
{ "mcpServers": { "vericontext": { "command": "npx", "args": ["-y", "vericontext", "mcp"] } } }
```

Be clear about what this buys. It improves **discoverability**, not enforcement — a
registered tool is easier for an agent to reach for than an instruction it has to
remember, but nothing about it makes the agent call it. The mechanical gates are the
plugin's hooks and the git hook in section 3.6 of `SKILL.md`, and neither uses MCP.

The plugin itself registers no MCP server: hooks cannot call MCP tools, so the CLI is
required there regardless. Whether to keep the `mcp` subcommand at all is open —
see https://github.com/amsminn/vericontext/issues/4.

## CI gating

```yaml
- name: Verify documentation freshness
  run: npx -y vericontext verify workspace --root . --all --json
```

Exit code 1 means at least one document carries a stale claim.
