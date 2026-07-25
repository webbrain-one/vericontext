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

## CI gating

```yaml
- name: Verify documentation freshness
  run: npx -y vericontext verify workspace --root . --all --json
```

Exit code 1 means at least one document carries a stale claim.
