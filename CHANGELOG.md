# Changelog

## [0.3.0] - 2026-07-26

### Breaking

- **`vericontext mcp` is removed.** The MCP server is gone, along with the `mcp:smoke`
  script. If you registered it by hand in an agent config, remove that entry and use the
  CLI workflow now documented in `references/cross-agent-setup.md`. The command fails
  loudly rather than degrading silently. Plugin users are unaffected — the plugin never
  registered a server.

  Why: it could only ever be advisory, because hooks cannot call MCP tools, so it
  duplicated the shell CLI's reach without adding a gate — in a tool whose whole claim is
  that advice does not hold. Every MCP-capable agent can run a shell command, so no user
  could reach the capability through MCP and not through `npx vericontext cite`; the gain
  was ergonomic and was paid for with a hand-edited JSON config. Its original rationale
  contradicted itself in the first commit, and no measurement ever showed it improved
  citation compliance. Full reasoning in `docs/adr/0002-cli-is-the-interface-mcp-is-not.md`.

### Added

- **`docs/` is now the design SSOT**, committed and verified with the tool itself: 17
  documents covering foundation, token format, verification, enforcement, distribution,
  two measurement records, seven ADRs, and a roadmap. `.gitignore` said `docs` with no
  trailing slash, which ignored the entire tree — which is why the design record had been
  living in GitHub issues. Narrowed to `docs/superpowers/`.
- **Rules-file agents get a real workflow.** Cursor, Windsurf and OpenCode receive project
  instructions as text and no hooks. `references/cross-agent-setup.md` now carries the CLI
  invocations to paste into a rules file, and states plainly that this is advisory — with
  the git hook named as the only gate that does not depend on the agent cooperating. This
  is what 0.2.0 removed without replacing and 0.2.1 papered over by restoring MCP guidance.

### Fixed

- **Five citations that were never being verified.** `3fe0cdc` wrote them as
  `<!-- vctx:… -->` instead of `<!-- [​[vctx:…]] -->`. Hashes and ranges were correct; the
  brackets were not, so all five parsed as ordinary prose. `AGENTS.md` was checking 22
  tokens where it should have checked 25, `CONTRIBUTING.md` 2 of 4 — and `npm run verify`
  passed the whole time, because there was nothing there to fail. This exposes a real gap
  in the tool, not just a typo: fail-closed applies only to tokens the parser recognizes.
  Tracked as #7.
- **Illustrative example tokens are now escaped everywhere, not just in shipped documents.**
  An illustration asserts nothing by intent, so it must assert nothing in fact. The design
  documents discuss the grammar constantly, and every unescaped example in them was a live
  claim about whatever path the example happened to name. `docs/adr/0005` now separates the
  two questions — assertion vs illustration, and ships vs does not ship — that were
  previously conflated.

### Changed

- **Runtime dependencies: three → one.** `@modelcontextprotocol/sdk` and `zod` were used
  only by the MCP server. Only `commander` remains, which matters for a tool usually
  invoked through `npx`.
- `AGENTS.md` no longer restates the architecture; it links to `docs/`. A second copy of
  the design is how the `core.hooksPath` documentation bug (#1) happened in the first
  place. Module READMEs deliberately stay beside their code, where citations bind them to it.
- The MCP removal is guarded by a test asserting no dependency, no `mcp` keyword, no
  `src/mcp`, no `mcpServers` in either plugin manifest, and no subcommand in the built CLI.
  Both mutations were verified to fail the test.

## [0.2.1] - 2026-07-26

### Fixed

- **Restored MCP setup guidance for agents that only get a rules file.** 0.2.0 removed it
  everywhere, on the assumption that `vericontext mcp` was on its way out. Tracing why the
  server existed showed the assumption was too broad: Cursor, Windsurf and OpenCode install
  this as rules text rather than as a skill and get no hooks, and for them a registered tool
  in the tool list is a stronger affordance than an instruction they have to remember. The
  guidance is back in `references/cross-agent-setup.md`, stated for what it is — improved
  discoverability, not enforcement. The plugin still registers no MCP server, because hooks
  cannot call MCP tools. Whether to keep the subcommand at all is open in #4.

## [0.2.0] - 2026-07-26

### Breaking

- **Skill renamed** `vericontext-enforcer` → `vericontext`. Existing installs do not migrate
  themselves: remove the old skill first (`npx skills remove vericontext-enforcer`, or delete
  its directory if you installed it manually) — otherwise both are installed at once, with
  duplicate, conflicting citation instructions — then install the new one:
  `npx skills add amsminn/vericontext --skill vericontext`, or switch to the plugin (see
  Setup in the README).
- **The `hooks:` block was removed from `SKILL.md` frontmatter.** Users who installed the
  skill via `npx skills add` into Claude Code lose the write-time reminder; install the
  plugin instead. Other agents never read that block, so nothing changes for them.
- `skills/vericontext/hooks/` renamed to `skills/vericontext/git-hooks/`, to distinguish
  git hook templates from the plugin's harness hooks. **No action required** if you already
  copied `pre-commit`, `pre-push`, or `vctx-verify-docs` into your own repository's git
  hooks — the rename moved only where a fresh install copies those files *from*; their
  contents are unchanged, and your already-installed copies keep working as-is.

### Added

- **Plugin distribution for Claude Code and Codex.** One plugin payload under
  `plugins/vericontext/`, reachable from each harness's own official marketplace path.
- **`verify workspace --all`** — verifies every document under a root that carries a vctx
  token, in one process. When `git ls-files` can answer (a git work tree, `git` succeeds),
  coverage follows `git ls-files --exclude-standard` — the project's `.gitignore`,
  `.git/info/exclude`, and the user's global excludes file all apply — and stops at nested
  repository boundaries. When it can't (not a git work tree, `git` missing, or any other
  failure), it falls back to excluding only `node_modules`, `.git`, `dist`, `build`, and
  `coverage`. Symlinks are skipped in both modes.
- **End-of-turn verification.** A `Stop` hook runs `--all` and hands failures back to the
  agent, replacing the old "the agent is supposed to remember" workflow step. On Claude Code
  this is automatic once the plugin is installed. **On Codex it is not automatic**: hooks are
  trust-gated per hook source, and `codex exec` skips an untrusted hook silently until a
  one-time interactive `codex` session grants trust — measured as working whether or not the
  project directory was already trusted (see the README's Codex note under Setup).

- **The skill is now written in English.** `SKILL.md` and its `references/` were Korean-only
  while the README has always been English with `README-ko.md` alongside it — backwards, since
  the skill is the piece that reaches every user's agent. Nothing about the rules changed, only
  the language. `README-ko.md` remains the Korean README.

### Fixed

- **The shipped skill no longer fails verification in your project.** `SKILL.md` and
  `references/citation-format-guide.md` carried real citations pointing at *this* repository's
  source files. Installed into another project and scanned, they reported six failures for
  paths that project does not have — your first run failing on a file we shipped you. Every
  example token in a distributed document is now escaped so it illustrates syntax without
  asserting anything. The rule behind it is written into the skill itself (`SKILL.md` 2.4 and
  Critical Rule 9), with the test for it: would this citation still be true in someone else's
  repository?
- **The git hook is quiet when it passes.** `vctx-verify-docs` streamed the full `--all` JSON
  on every commit, so a passing gate printed kilobytes of noise. It now prints one line on
  success and the whole report on stderr only when it blocks.
- `scripts/verify-docs.sh` grepped for `[​[vctx-` and therefore skipped documents whose
  only tokens were code citations. `npm run verify`, CI, and the repo pre-commit hook all
  inherited that gap. Scanning now lives in the CLI with test coverage.
- Git hook install instructions no longer assume `.git/hooks`, which git ignores entirely
  when `core.hooksPath` is set (#1).

### Changed

- The plugin registers **no MCP server**. `vericontext mcp` still exists in the npm package
  but is no longer part of any documented setup path; removal is tracked in #4.
- Workspace scanning was triplicated across three shell scripts with three different exclude
  lists. Two are deleted and the third is now one CLI call.

## [0.1.4] - 2026-03-03

### Bug Fixes

- **Version unification** — CLI and MCP server now read version from `package.json` at build time via tsup `define`, eliminating hardcoded version drift
- **readFile TOCTOU guard** — `readCanonicalText` now wraps `fs.readFile` in try/catch, returning `file_missing` if the file disappears between `lstat` and `readFile`
- **readVerifyText consistency** — `readVerifyText` now delegates to `readCanonicalText`, gaining strict UTF-8, symlink protection, and binary detection; removed `as string` type assertions

### Tests

- Add `tests/core-pathing.test.ts` — 12 tests for `normalizePathForClaim` and `resolveUnderRoot`
- Add `tests/core-file.test.ts` — 17 tests for `normalizeEol`, `hashLineSpan`, and `readCanonicalText`
- Add `tests/cite-citation.test.ts` — 10 tests for `renderCitation` and `parseCitations`
- Add `tests/cite-claim.test.ts` — 21 tests for `renderStructureClaim`, `parseStructureClaims`, `generateStructureClaim`, `verifyStructureKind`
- Add `tests/verify-workspace.test.ts` — 4 tests for `readVerifyText`
- Total test count: 5 → 69

### Refactoring

- **normalizePathForClaim** — removed no-op if/else branch (both returned same value)
- **Dead code removal** — removed unused `DEFAULT_EXCLUDES` and `isExcludedPath` from `pathing.ts`
- **verifyCitation extraction** — extracted 25-line citation verification loop from `workspace.ts` into `verifyCitation()` in `citation.ts`; workspace citation loop reduced to 5 lines

---

## [Released]

## [0.1.3] - 2026-03-01

### Skill (`vericontext-enforcer`)

- Add PreToolUse hook on `Task` tool — detects doc-related subagent tasks and outputs citation rules for the master agent to include in subagent prompts

### Docs

- Rewrite README.md, README-ko.md, AGENTS.md

## [0.1.2] - 2026-02-23

### Skill (`vericontext-enforcer`)

- Add pre-commit / pre-push git hooks for automated doc verification
- Add `scripts/verify-modified-docs.sh` for batch verification
- Add evals: `citation-enforcement.json`, `verification-workflow.json`
- Add references: `citation-format-guide.md`, `cross-agent-setup.md`, `verification-playbook.md`

### CLI / Core

- Add `scripts/verify-docs.sh` for batch `.md` file verification
- Add `npm run verify` script and `.githooks/pre-commit` hook
- Add CI workflow step for doc verification

## [0.1.0] - 2026-02-23

### CLI / Core

- `cite` — generate SHA-256 content hash citations for file line ranges
- `claim` — generate structure claims (`exists-dir`, `missing`)
- `verify workspace` — fail-closed verification of all claims in a document
- `mcp` — MCP stdio server exposing `vctx_cite`, `vctx_claim`, `vctx_verify_workspace`
- Root jail path resolution (rejects `../` traversal and absolute paths)
- Deterministic hashing: UTF-8 only, LF-normalized, symlinks and binaries skipped

### Skill (`vericontext-enforcer`)

- Initial skill with 3-layer enforcement (write-time guidance, task-completion verify, git hook gate)
- Cross-agent support: Claude Code, Codex, Antigravity, Cursor, Windsurf, OpenCode
