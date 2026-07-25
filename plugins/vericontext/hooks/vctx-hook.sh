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

json_string() {
  printf '%s' "$PAYLOAD" \
    | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" \
    | head -1
}

json_is_true() {
  printf '%s' "$PAYLOAD" | grep -q "\"$1\"[[:space:]]*:[[:space:]]*true"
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
