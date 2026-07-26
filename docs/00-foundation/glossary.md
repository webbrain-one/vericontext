# Glossary

Terms used with a specific meaning throughout these documents.

**Citation** — a token embedding the SHA-256 hash of a file's line span:
`[​[vctx:src/cli.ts#L30-L36@1625cd2a]]`. Asserts that those exact bytes are still present.
See [citation format](../01-format/citation.md).

**Structure claim** — a token asserting a filesystem fact rather than content:
`[​[vctx-exists-dir:src/]]`, `[​[vctx-missing:tmp-output/]]`. See
[structure claims](../01-format/structure-claims.md).

**Token** — either of the above. The unit the parser recognizes and the verifier checks.
A string that *looks* like a token but does not match the regex is not a token; it is prose,
and nothing checks it.

**Claim** — the assertion a token makes. Used interchangeably with "token" in output field
names (`results[].claim`).

**hash8** — the first 8 hex characters of the SHA-256 digest, which is what appears in a
token. The full 64-character digest is always computed and is returned by `cite` as
`sha256_full`. Eight characters is a display convenience; verification compares the
truncated form, so collision resistance is 32 bits.

**Canonical text** — a file's content after strict UTF-8 decoding and EOL normalization to
`\n`. Hashing always operates on canonical text, which is what makes a hash identical
across platforms. See [canonical text](../02-verification/canonical-text.md).

**Root** — the directory every path in a document resolves under, passed as `--root`. Acts
as a jail: absolute paths and `../` escapes are rejected.

**Root jail** — the confinement rule itself, implemented by `resolveUnderRoot`. A document
cannot make a claim about anything outside its own repository.

**Fail-closed** — the property that anything the verifier could not evaluate is reported as
a failure, not a pass. An absent root, an unreadable directory, or a file that vanished
mid-run all fail. See [ADR-0006](../adr/0006-trust-git-for-scanning-fail-closed-otherwise.md).

**Fail-open** — the opposite, and a defect wherever it appears. A verifier that reports `ok`
when it could not look produces false confidence, which is worse than no verifier.

**Workspace scan** — resolving which documents to verify under a root, done by
`findVctxDocuments`. Has two modes; see [workspace scan](../02-verification/workspace-scan.md).

**Git mode / walk mode** — the two scan modes. Git mode asks `git ls-files` and inherits the
repository's ignore rules; walk mode walks the filesystem excluding a fixed list. Neither is
a superset of the other.

**Harness** — an agent runtime that installs and runs the plugin: Claude Code, Codex. Used
to distinguish these from agents that only take a rules file.

**Rules-file agent** — an agent that receives project instructions as text with no skill
mechanism and no hooks: Cursor, Windsurf, OpenCode. Enforcement for these is advisory only,
unless the git hook is installed. See [harness matrix](../03-enforcement/harness-matrix.md).

**Payload** — the self-contained plugin directory both harnesses install,
`plugins/vericontext/`. Distinct from the repository root, which is not a plugin.

**Generated copy** — `plugins/vericontext/skills/vericontext/`, produced from the root skill
by `npm run sync`. Never edited directly. See
[ADR-0003](../adr/0003-root-skill-is-ssot-plugins-vendor-a-copy.md).

**Distributed document** — a document that ships to other repositories, i.e. anything under
`skills/`. Must not carry live citations. See
[ADR-0005](../adr/0005-no-live-citations-in-distributed-documents.md).

**Escaped example** — an illustrative token with a zero-width space (U+200B) inserted after
the first bracket, so it renders normally and the parser ignores it. The only case where a
token is written by hand.

**Near-miss** — a citation-shaped string that is not a valid token: a missing bracket, a
stray escape, a typo. Renders as a citation to a reader, checked by nothing. See
[roadmap](../roadmap.md#near-miss-detection).
