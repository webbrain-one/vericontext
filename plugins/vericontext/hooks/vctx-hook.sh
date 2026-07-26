#!/usr/bin/env bash
#
# vctx-hook.sh — the single VeriContext hook implementation for Claude Code and Codex.
#
# Usage: vctx-hook.sh <pre-edit|pre-subagent|verify>
#   Hook payload arrives as JSON on stdin. Advisory text goes to stdout.
#
# Exit discipline: 0 on every path — missing CLI, unparseable payload, internal
# error. The only nonzero exit is 2 from `verify` when verification reports
# failures. A hook that fails the wrong way is worse than no hook.

set -uo pipefail

EVENT="${1:-}"
HOOK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PAYLOAD="$(cat 2>/dev/null || true)"

# json_string/json_is_true are deliberate approximations, not a JSON parser:
# a regex match against the whole payload string, not a structural,
# depth-aware lookup. No pipeline is used in either on purpose - with
# `pipefail` set, a consumer that exits early (grep -q does, on its first
# match) can make an upstream `printf` catch SIGPIPE and turn a real match
# into a nonzero pipeline status; bash's own `=~` needs no external process
# and no pipe at all, so that failure mode cannot occur here regardless of
# payload size or the bash version's pipe buffering.
#
# What this approximation gets wrong, and what actually keeps each caller
# safe - named precisely, because the wrong description invites a later
# maintainer to delete the check that is really doing the work:
#   - it matches a field name anywhere in the payload, including inside an
#     unrelated nested string (a transcript excerpt, a quoted example) -
#     indistinguishable from the real top-level key. json_is_true's only
#     caller treats a false positive here as "skip this one verification",
#     never as a reason to block, so the cost is a verification that runs
#     one turn later, not an incorrect gate.
#   - a captured value that itself contains an escaped quote truncates at
#     that quote. This is NOT the same as the field being absent: the
#     result is a wrong but ordinarily non-empty string, so an `[ -n ... ]`
#     absence check does not fire and no "field missing" fallback runs.
#     verify's cwd lookup is not saved by falling back to $PWD - it is saved
#     because a truncated path essentially never exists, so the separate
#     `[ -d "$root" ]` check a few lines down rejects it (and, redundantly,
#     because `vericontext verify workspace` itself treats a root that
#     doesn't resolve to a real, readable directory as "zero documents
#     found", reporting ok:true rather than erroring - confirmed directly
#     against the built CLI). Do not remove `[ -d "$root" ]` as "covered by
#     the $PWD fallback": that fallback only ever runs when cwd is absent,
#     never when it is present-but-wrong.
#   - pre-edit's truncated file_path is similarly NOT "absent" and does NOT
#     fall through to the apply_patch header parser (that branch only runs
#     when file_path is empty). A truncated, non-empty file_path is
#     evaluated directly by the `*.md` case match. What actually makes that
#     safe is not a fallback either - it's that pre-edit has no gating
#     action on any path (every branch ends in `exit 0`), so a wrong match
#     can only produce a missing or spurious advisory message, never an
#     incorrect block.
json_string() {
  local re="\"$1\"[[:space:]]*:[[:space:]]*\"([^\"]*)\""
  [[ "$PAYLOAD" =~ $re ]] && printf '%s' "${BASH_REMATCH[1]}"
  return 0
}

json_is_true() {
  local re="\"$1\"[[:space:]]*:[[:space:]]*true"
  [[ "$PAYLOAD" =~ $re ]]
}

# A loose, non-validating check that the payload actually came from a hook
# harness - not a parse, and deliberately more than just "does it start with
# {": a bare leading-brace check passes on `{not-json`, which is still
# garbage. hook_event_name is present in every real hook payload from both
# harnesses (confirmed for Codex's Stop event specifically on the Task 1
# probe recorded on issue #2, and present in Claude Code's payloads too), so
# requiring it is a real discriminator, not just a shape hint. Used by
# `verify` to refuse to run at all against a payload it cannot make sense
# of: if we can't trust anything extracted from the payload, we can't trust
# stop_hook_active either, and running verification anyway on an
# empty/garbage payload (cwd extraction failing and root falling back to,
# or truncating to, some other path) is exactly the unbounded-loop path a
# malformed payload could hit twice in a row. Failing open here costs one
# skipped verification; the git pre-commit hook and CI still gate the same
# documents.
looks_like_hook_payload() {
  [[ "$PAYLOAD" =~ ^[[:space:]]*\{ ]] && [[ "$PAYLOAD" =~ \"hook_event_name\"[[:space:]]*: ]]
}

resolve_cli() {
  if [ -n "${VERICONTEXT_BIN:-}" ]; then
    printf '%s' "$VERICONTEXT_BIN"
    return 0
  fi
  if command -v vericontext >/dev/null 2>&1; then
    printf 'vericontext'
    return 0
  fi
  if command -v npx >/dev/null 2>&1 && [ -r "$HOOK_DIR/VERSION" ]; then
    printf 'npx -y vericontext@%s' "$(tr -d '[:space:]' < "$HOOK_DIR/VERSION")"
    return 0
  fi
  return 1
}

citation_rules() {
  cat <<'RULES'
[vericontext] Document edit detected. Citation rules:
  1. Line-range reference -> vericontext cite --root . --path <file> --start-line <N> --end-line <M> --json
  2. File mentioned at all (role, code, existence) -> cite the whole file, L1 to its last line
  3. Directory mentioned -> vericontext claim --root . --kind exists-dir --path <dir>/ --json
  4. Embed tokens inside <!-- HTML comments -->. Never type a token by hand.
  5. Before finishing -> vericontext verify workspace --root . --all --json
RULES
}

case "$EVENT" in
  pre-edit)
    file_path="$(json_string file_path)"
    if [ -n "$file_path" ]; then
      case "$file_path" in
        *.md) ;;
        *) exit 0 ;;
      esac
    else
      # Codex: the matcher is apply_patch, so tool_input.command is always a
      # patch. Target paths live in its header lines:
      #   "*** Begin Patch\n*** Add File: docs/a.md\n+text\n*** End Patch\n"
      # Inside the JSON payload those newlines are a literal backslash-n, so a
      # header capture stops at the backslash.
      printf '%s' "$PAYLOAD" \
        | grep -oE '\*\*\* (Add|Update|Delete) File: [^\\"]+' \
        | grep -qE '\.md[[:space:]]*$' || exit 0
    fi
    citation_rules
    exit 0
    ;;

  pre-subagent)
    printf '%s' "$PAYLOAD" | grep -qiE '\.md\b|readme|agents\.md|documentation|markdown|문서' || exit 0
    echo "[vericontext] Documentation subagent detected. Include these rules verbatim in its prompt:"
    citation_rules
    echo "  6. Fix every failure until ok is true. Never run git push."
    exit 0
    ;;

  verify)
    looks_like_hook_payload || exit 0

    json_is_true stop_hook_active && exit 0

    cli="$(resolve_cli)" || exit 0

    root="$(json_string cwd)"
    [ -n "$root" ] || root="$PWD"
    [ -d "$root" ] || exit 0

    # Intentionally unquoted: $cli may be "npx -y vericontext@0.2.0".
    out="$($cli verify workspace --root "$root" --all --json 2>/dev/null)" || true

    case "$out" in
      '{"ok":true'*) exit 0 ;;
      '{"ok":false'*) ;;
      *) exit 0 ;;   # no output or an unrecognized shape: the CLI misbehaved, stay out of the way
    esac

    {
      echo "[vericontext] Stale citations found. Regenerate them with vericontext cite before finishing."
      printf '%s\n' "$out"
    } >&2
    exit 2
    ;;

  *)
    exit 0
    ;;
esac
