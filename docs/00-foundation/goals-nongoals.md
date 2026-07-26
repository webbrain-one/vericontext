# Goals And Non-Goals

This chapter fixes what vericontext is responsible for and what it deliberately leaves
outside. Goals are written at implementation-contract level; non-goals prevent boundary
creep.

## Goals

| ID | Goal | Completion Criterion |
|---|---|---|
| G1 | Content-addressed claims | A document's reference to code carries the SHA-256 of the exact line span it describes, so any change to those bytes invalidates it |
| G2 | Deterministic hashing | The same file produces the same hash on every platform: strict UTF-8 decode, `\r\n`/`\r` normalized to `\n`, symlinks and binaries refused rather than guessed at |
| G3 | Fail-closed verification | A document is `ok` only when every token in it passes; anything the verifier could not evaluate — missing file, bad range, unreadable path, absent root — is a failure, never a pass |
| G4 | Whole-repository coverage | One command verifies every document under a root that carries a token, with coverage following the repository's own ignore rules and stopping at nested repository boundaries |
| G5 | Path confinement | Every path-bearing operation resolves under the given root; absolute paths and `../` escapes are rejected, so a document cannot assert anything about the filesystem outside its repository |
| G6 | Mechanical enforcement | At least one gate fires without the agent's cooperation — plugin hooks at edit time and end of turn, a git hook on commit, a CI step on push |
| G7 | Cross-harness distribution | One skill payload and one hook script serve Claude Code and Codex through each harness's own official marketplace path, with no harness-specific logic duplicated |
| G8 | Portable installation | The tool runs from `npx` with no global install, no daemon, no server, and no configuration file |

## Non-Goals

- **Judging whether prose is correct.** vericontext verifies that cited code is unchanged,
  not that the surrounding sentences describe it accurately. See
  [vision](vision.md#what-it-is-not).
- **Summarizing, rewriting, or generating documentation.** No prompts, no model calls, no
  LLM in the verification path. The gate is trustworthy because it is deterministic.
- **Semantic or fuzzy matching.** No similarity thresholds, no "close enough" hashes. A
  claim is true or false.
- **Tracking code across moves.** A citation does not follow a renamed function or a moved
  file. Breaking is the intended behavior — it is the moment someone is forced to check
  whether the prose still holds.
- **Automatic repair.** The tool reports which claims are stale; it does not rewrite
  documents. Regenerating a citation without reading the prose around it would defeat the
  purpose.
- **Installing its own git hooks.** Templates and instructions ship; execution is the user's
  choice. A tool that writes into `.git/hooks` without being asked is a tool people
  uninstall.
- **Being a general documentation linter.** No prose style, no link checking, no spelling,
  no formatting.
- **Verifying anything outside the repository.** No URLs, no external APIs, no
  cross-repository references. Verification is local and offline by construction.
- **Registering agent tools.** The CLI is the interface. See
  [ADR-0002](../adr/0002-cli-is-the-interface-mcp-is-not.md).

## Scope

The shipped system is:

1. A CLI that generates citations and structure claims, and verifies a document, an inline
   string, or every document under a root.
2. An agent skill carrying the rules for when and how to cite.
3. A plugin — one payload, two manifests — that installs the skill and three hooks into
   Claude Code and Codex.
4. Git hook templates and a CI recipe for gates that do not depend on an agent at all.
