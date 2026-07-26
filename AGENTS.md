# VeriContext — Agent Knowledge Base

Deterministic, hash-based verification for docs that reference code. A TypeScript CLI, an agent
skill, and one plugin payload for Claude Code and Codex.

**The design SSOT is [`docs/`](docs/README.md).** This file is the working entry point:
conventions, the rules for editing documents here, and where to look. It deliberately does not
restate the architecture — a second copy is how the `core.hooksPath` documentation bug happened,
and it is the failure mode this project exists to prevent.

Start with:

| Question | Read |
|---|---|
| What is this and why does it work this way? | [docs/00-foundation/vision.md](docs/00-foundation/vision.md) |
| What is the token grammar, exactly? | [docs/01-format/citation.md](docs/01-format/citation.md) |
| What does `--all` verify, and what fails? | [docs/02-verification/workspace-scan.md](docs/02-verification/workspace-scan.md) |
| How does enforcement actually fire? | [docs/03-enforcement/layers.md](docs/03-enforcement/layers.md) |
| How is the plugin laid out and why? | [docs/04-distribution/packaging.md](docs/04-distribution/packaging.md) |
| Why was it decided that way? | [docs/adr/](docs/adr/) |
| What is still open? | [docs/roadmap.md](docs/roadmap.md) |

Module-level implementation detail lives beside the code, in `src/README.md` and each module's
own `README.md`.

## Repository Shape

```
vericontext/
├── docs/                    design SSOT
├── src/                     the CLI — the only interface
├── skills/vericontext/      SSOT for the distributable agent skill
├── plugins/vericontext/     the plugin payload both harnesses install
├── .claude-plugin/          Claude Code marketplace manifest
├── .agents/plugins/         Codex marketplace manifest
├── scripts/                 sync-plugin-skill.ts
└── tests/
```
<!-- [[vctx-exists-dir:docs/]] -->
<!-- [[vctx-exists-dir:src/]] -->
<!-- [[vctx-exists-dir:skills/]] -->
<!-- [[vctx-exists-dir:plugins/]] -->
<!-- [[vctx-exists-dir:tests/]] -->
<!-- [[vctx-exists-dir:scripts/]] -->

## Two Traps In This Repository

Both look like inconsistencies to fix. Fixing either one breaks the product.

**1. `plugins/vericontext/skills/vericontext/` is generated output.** `npm run sync` copies
`skills/vericontext/` into it verbatim. Edit the source and re-run sync; never edit the copy,
because the next sync silently reverts it and the edit is lost. A symlink is not an option —
Codex drops a symlinked `skills/` directory without a word.
See [ADR-0003](docs/adr/0003-root-skill-is-ssot-plugins-vendor-a-copy.md).

**2. The two plugin manifests are deliberately asymmetric.** Claude Code's must **not** declare
`hooks` (it auto-discovers `hooks/hooks.json`, and declaring the same path makes it refuse the
plugin entirely — *"Duplicate hooks file detected"*). Codex's **must** declare both `hooks` and
`skills`, because it discovers nothing and silently drops what is not declared.
`tests/manifest-consistency.test.ts` pins both sides; a change that makes it fail is
reintroducing the bug.
See [ADR-0004](docs/adr/0004-both-marketplace-manifests-cc-omits-hooks.md).
<!-- [[vctx:plugins/vericontext/.claude-plugin/plugin.json#L1-L13@6687b4f0]] -->
<!-- [[vctx:plugins/vericontext/.codex-plugin/plugin.json#L1-L29@3d2aa07d]] -->
<!-- [[vctx:tests/manifest-consistency.test.ts#L221-L241@2ff18882]] -->

## Conventions

- **Node >=20**, ESM (`"type": "module"`), TypeScript strict mode
- **One runtime dependency** (`commander`). Adding another needs a reason — this is invoked
  through `npx`, so install time is user-facing
- **JSON-first output** — machine-readable, with stable `reason` values from a closed union
- **`ok` is the first serialized key** — the plugin hook detects success by the `{"ok":true`
  prefix, so key order is a contract
- **Fail-closed** — one broken claim makes `ok: false`, and anything unverifiable is a failure,
  never a pass
- **Root-scoped paths only** — absolute paths are `invalid_path`; escaping `../` is `path_escape`
- **Deterministic hashing** — strict UTF-8, LF-normalized, symlinks and binaries refused
- **Thin adapter, rich core** — `cli.ts` holds no domain logic
- **stdout is results only** — logs and diagnostics go to stderr

## Document Verification Rules

When writing or editing `.md` files in this repository:

1. **Mention a file → hash the whole file.**
   `vericontext cite --root . --path <file> --start-line 1 --end-line <last> --json`
2. **Reference specific code → cite that range**, with real `--start-line` / `--end-line`.
3. **Mention a directory → claim it.**
   `vericontext claim --root . --kind exists-dir --path <dir>/ --json`
4. **Never hand-write a token.** Always generate it. A hand-written hash is either wrong, or
   well-formed while pointing at something else — which is a lie that passes.
5. **Check the token count, not just the exit code.** A malformed token degrades to prose and
   verifies nothing while looking correct. Five such tokens once shipped here and `npm run verify`
   passed the whole time. See [roadmap](docs/roadmap.md#near-miss-detection).
6. **Code changed → regenerate the citations that pointed at it**, after re-reading the prose
   around each one. Regenerating without reading defeats the purpose.
7. **Verify before committing.** `npm run verify` must be green.
8. **Never put a live citation in anything under `skills/`.** Those files are installed into other
   people's repositories, where the paths do not exist and the claims become false. Escape
   examples with a zero-width space.
   See [ADR-0005](docs/adr/0005-no-live-citations-in-distributed-documents.md).

## Anti-Patterns

- Do not add fuzzy relocation or auto-fix behavior to the verifier
- Do not bypass the root jail with path normalization shortcuts
- Do not introduce nondeterministic hashing inputs — encoding or EOL drift breaks every existing
  token in every repository
- Do not add prompt or LLM behavior to core primitives; the gate is trustworthy because it is
  deterministic
- Do not use `exists-file` claims — hash the file instead
  ([ADR-0007](docs/adr/0007-hash-whole-files-instead-of-exists-file.md))
- Do not print non-result output to stdout
- Do not re-add an MCP server or any second interface without reopening
  [ADR-0002](docs/adr/0002-cli-is-the-interface-mcp-is-not.md)

## Commands

```bash
npm install           # install dependencies
npm run build         # compile to dist/ (tsup)
npm run typecheck     # tsc --noEmit
npm test              # vitest run
npm run verify        # verify every document in the repository
npm run sync          # regenerate the plugin's skill copy
```
<!-- [[vctx-exists-dir:dist/]] -->
<!-- [[vctx:vitest.config.ts#L1-L8@d56db7e2]] -->
<!-- [[vctx:tsup.config.ts#L1-L16@955f486b]] -->
<!-- [[vctx:package.json#L1-L52@5acc75d6]] -->
<!-- [[vctx:tsconfig.json#L1-L15@2ad7d213]] -->
