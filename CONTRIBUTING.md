# Contributing

## Runtime and Tooling

- Node.js 20+
- npm

## Output Hygiene

For MCP stdio mode, protocol output and logs must be separated:

- stdout: JSON-RPC protocol only.
- stderr: logs, diagnostics, and debug messages.

Never print free-form logs to stdout in MCP server execution paths.

## Releasing

**Publish the npm package before announcing or documenting the plugin's marketplace install
path.** The plugin's own hooks (`plugins/vericontext/hooks/vctx-hook.sh`) resolve their CLI
as `$VERICONTEXT_BIN`, then `vericontext` on `PATH`, then `npx -y
vericontext@<plugins/vericontext/hooks/VERSION>` as a last, no-install fallback — and that
fallback only resolves once the exact version pinned there is live on the registry. Ship the
plugin marketplace ahead of the matching npm release and every hook silently no-ops for
anyone who hasn't separately installed the CLI: the marketplace `add`/`install` commands
succeed, but nothing they enable actually runs. `hooks/VERSION` is kept equal to
`package.json`'s version by `tests/manifest-consistency.test.ts`, so the two can't drift
silently — but that only catches the version *numbers* disagreeing, not the release
*ordering*. Order every release the same way: `npm publish` first, then whatever docs or
announcement point people at `claude plugin install` / `codex plugin add`.
<!-- [[vctx:plugins/vericontext/hooks/vctx-hook.sh#L1-L174@1943c60f]] -->
<!-- [[vctx:plugins/vericontext/hooks/VERSION#L1-L1@911fc0c4]] -->
<!-- [[vctx:tests/manifest-consistency.test.ts#L180-L190@e716df2b]] -->
<!-- [[vctx:package.json#L1-L56@f8a109e0]] -->
