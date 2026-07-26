# Canonical Text

Hashing operates on *canonical text*, never on raw bytes. This chapter fixes what that
transformation is, because every hash in every document depends on it and a change here
invalidates all of them at once.

## The Transformation

Implemented by `readCanonicalText` in `src/core/file.ts`:

1. **`lstat` the path.** Not `stat` — the distinction is what lets symlinks be detected
   rather than silently followed.
2. **Refuse symlinks** → `symlink_skipped`.
3. **Refuse non-regular files** → `not_a_file`.
4. **Read the bytes.** A failure here returns `file_missing`, covering the case where the
   file vanished between the stat and the read.
5. **Refuse binaries** — a NUL byte anywhere in the first 8 KiB → `binary_file`.
6. **Decode as strict UTF-8** (`fatal: true`) → `invalid_utf8` on failure.
7. **Normalize EOL** — `\r\n` and bare `\r` both become `\n`.
8. **Split on `\n`** to produce the line array everything downstream indexes into.
<!-- [[vctx:src/core/file.ts#L23-L59@0435973c]] -->
<!-- [[vctx:src/core/file.ts#L76-L88@a6f0dc13]] -->

## Why Each Refusal Exists

**Symlinks.** A symlink's target can differ per checkout, per platform, or per user. Hashing
through one produces a value that is correct on the machine that generated it and wrong
elsewhere — a false failure, which is the outcome that teaches users to bypass the gate.
Refusing is the only deterministic answer.

**Binaries.** A binary has no meaningful line structure, so a line-range citation into one
is a category error. The NUL-byte probe is a heuristic, deliberately bounded to the first
8 KiB so the check stays cheap; a text file with a NUL in its first 8 KiB is pathological
and refusing it is acceptable.

**Strict UTF-8.** A lenient decoder substitutes U+FFFD for invalid sequences, which means
the hash would depend on the decoder's error-recovery behavior rather than on the file. Two
implementations could then disagree about a file neither of them can read correctly.

**EOL normalization.** Without it, the same file checked out on Windows and Linux hashes
differently, so every citation would fail for half the contributors. This is the single
most important portability decision in the tool.

## Consequences For Callers

- **Every reader goes through this function.** `cite`, `verify`, and the whole-file path all
  call it, so a file that cannot be hashed also cannot be verified — the same refusal, the
  same reason, from either direction.
- **The line array is post-normalization.** A file's line count is therefore a property of
  its canonical text, not of its bytes. A file ending in a newline produces a trailing empty
  element from the split, which is why "the whole file" is defined by the count this function
  reports rather than by counting newlines independently.
- **TOCTOU is handled, not ignored.** The read is wrapped so a file disappearing between the
  stat and the read returns `file_missing` rather than throwing. The window cannot be closed
  without holding the file open across both calls; reporting a failure is the fail-closed
  answer.
- **Changing any step is a breaking change to every existing token.** There is no version
  field inside a citation, so a hash produced under different rules is simply wrong. Any
  change here requires regenerating every citation in every repository using the tool.

## Path Resolution

Orthogonal to reading, and applied first: `resolveUnderRoot` in `src/core/pathing.ts`
normalizes the path and confines it under the root. Backslashes become forward slashes and a
leading `./` is stripped, so a document written on Windows and one written on Linux make the
same claim.

Two distinct rejections, in order:

- An **absolute path** — or an empty one, or `.` — is `invalid_path`. It is the wrong kind of
  input regardless of where it points.
- A relative path that **resolves outside the root** is `path_escape`, determined by
  resolving against the root and checking the result with `path.relative`.

Confinement is checked after resolution, not by inspecting the string for `..`. A literal
check would both miss inputs that resolve outward by other means and reject harmless
interior segments that normalize back inside.
<!-- [[vctx:src/core/pathing.ts#L20-L44@1d752a72]] -->
