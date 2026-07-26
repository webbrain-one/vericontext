# Citation Format

A citation asserts that a specific range of lines in a file still contains exactly the bytes
it contained when the citation was generated.

## Grammar

```
[[vctx:<path>#L<start>-L<end>@<hash8>]]
```

| Part | Constraint |
|---|---|
| `path` | Forward-slash separated, relative to root. May not contain `#` or `]` |
| `start`, `end` | Decimal digits, 1-based, inclusive. `end >= start` |
| `hash8` | Exactly 8 lowercase hex characters |

The grammar is enforced by a single regex, `CITATION_REGEX` in `src/cite/citation.ts`, and
the same constant is used for both rendering and parsing — the two cannot drift apart.
<!-- [[vctx:src/cite/citation.ts#L18-L18@0ce3115e]] -->

**A string that does not match is not a token.** It is prose, and nothing verifies it. This
matters more than it sounds: `<!-- vctx:package.json#L1-L56@8e5bbfd2 -->`, missing its
brackets, renders as a citation to every reader and is checked by nothing. See
[roadmap](../roadmap.md#near-miss-detection).

## How The Hash Is Computed

Given a file and a line range:

1. Read the file's bytes. Refuse it if it is a symlink (`symlink_skipped`), not a regular
   file (`not_a_file`), or contains a NUL byte in the first 8 KiB (`binary_file`).
2. Decode as strict UTF-8. Invalid sequences are refused (`invalid_utf8`) rather than
   replaced — a replacement character would make the hash depend on how the decoder felt
   about the input.
3. Normalize `\r\n` and bare `\r` to `\n`. This is what makes a Windows checkout and a Linux
   CI runner agree.
4. Split on `\n`, take lines `start` through `end` inclusive, and **join them with `\n`**.
   The joined span has no trailing newline, so citing line 5 alone hashes the line's text
   with nothing appended.
5. SHA-256 the result, hex-encode, and take the first 8 characters.
<!-- [[vctx:src/core/file.ts#L23-L59@0435973c]] -->
<!-- [[vctx:src/core/file.ts#L76-L88@a6f0dc13]] -->

Step 4 is worth stating precisely because it determines what "citing one line" means, and
because a reimplementation that appends a trailing newline would produce hashes that
disagree with every existing token.

The full 64-character digest is always computed. `cite --json` returns it as `sha256_full`;
only the truncation appears in the token. Verification compares the truncated form, so
collision resistance is 32 bits — adequate for detecting edits, not a security boundary.

## Line Ranges

Ranges are validated before hashing. `start` must be a positive integer, `end` must be at
least `start`, and `end` must not exceed the file's line count. Any violation is
`range_invalid`.

Note the consequence of step 3 above: a file's line count is measured after EOL
normalization, and splitting on `\n` means a file ending with a newline yields a final empty
element. Citing "the whole file" therefore uses the line count as reported by the same
canonical read, which is what `vericontext cite` does when given the file's length.

## Whole-File Citations

To reference a file as a whole, cite from line 1 to its last line:

```
[​[vctx:package.json#L1-L56@8e5bbfd2]]
```

This is the required form whenever a document mentions a file at all — role, content, or
mere existence. `exists-file` is not used; see
[ADR-0007](../adr/0007-hash-whole-files-instead-of-exists-file.md).

## Generating, Never Typing

```bash
vericontext cite --root . --path src/cli.ts --start-line 30 --end-line 36 --json
```

Tokens are always generated. A hand-written hash is either wrong — which fails immediately,
and is merely annoying — or accidentally well-formed while pointing at something else, which
is a lie that passes. The one exception is an escaped example in a distributed document,
which asserts nothing by construction
([ADR-0005](../adr/0005-no-live-citations-in-distributed-documents.md)).

## Placement

A citation is a plain string; it can sit anywhere in a document. In practice it goes in an
HTML comment immediately after the claim it supports:

```markdown
The CLI resolves every path under `--root` before touching the filesystem.
<!-- [​[vctx:src/core/pathing.ts#L20-L44@1d752a72]] -->
```

The comment keeps rendered output clean while leaving the token in the file where the
scanner reads it. Nothing in the tool requires a comment, and nothing associates a token
with nearby prose — the token's position is a convention for human readers, not a parsed
relationship.
