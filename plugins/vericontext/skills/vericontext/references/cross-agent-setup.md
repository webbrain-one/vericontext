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

## Agents that take a rules file instead of a skill

Cursor, Windsurf and OpenCode load project instructions as a rules file, not as a
skill, and receive no hooks. Everything reaches them as text, so write the workflow
into the rules file itself rather than expecting the agent to infer it. Paste this
into `.cursor/rules/`, `.windsurf/rules/`, or your OpenCode project rules:

```markdown
## Documentation citations (vericontext)

When a document claims something about a file, that claim must be verifiable.

- Never write or edit a citation token by hand — always generate it:
  - Code span: `npx -y vericontext cite --root . --path <file> --start-line <n> --end-line <m>`
  - Directory:  `npx -y vericontext claim --root . --path <dir>/ --kind exists-dir`
- Before you finish a task that touched any `.md`, run:
  `npx -y vericontext verify workspace --root . --all --json`
  A non-zero exit means at least one document now lies about the code. Fix it before
  you report the task complete.
```

There is no tool registration to install. Every one of these agents can run a shell
command, and the CLI is the whole interface — a citation generated this way is
byte-identical to one produced under Claude Code or Codex.

Understand what this does and does not give you. It is **advisory**: it depends on the
agent following its rules file. The mechanical gates are the plugin's hooks and the git
hook in section 3.6 of `SKILL.md`. If you want a real gate on these agents, install the
git hook — it runs on commit regardless of which agent wrote the document, and it is the
only enforcement that does not depend on the agent cooperating.

> vericontext shipped an MCP server through 0.2.x. It was removed in 0.3.0: it could
> only ever be advisory, since hooks cannot call MCP tools, so it duplicated the shell
> CLI's reach without adding a gate. See `docs/adr/0002-cli-is-the-interface-mcp-is-not.md`.

## CI gating

```yaml
- name: Verify documentation freshness
  run: npx -y vericontext verify workspace --root . --all --json
```

Exit code 1 means at least one document carries a stale claim.
