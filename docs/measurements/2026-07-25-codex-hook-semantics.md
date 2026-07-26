# Measured: Codex Hook Semantics

- Date: 2026-07-25
- Version: `codex-cli 0.145.0`
- Method: a throwaway marketplace/plugin at `/tmp/vctx-probe` whose `PreToolUse` and `Stop`
  hooks log their JSON payload, with `Stop` deliberately exiting 2 and writing to stderr. Run
  through `codex exec` only, never the interactive TUI — background-piped interactive runs do
  not surface hook output reliably.
- Originally recorded on issue #2; moved here so it is versioned with the design it decides.

Two questions blocked the enforcement design, and neither could be answered from
documentation. Both went the good way.

## Result 1 — A Nonzero `Stop` Exit Reaches The Model

**`CODEX_STOP_BLOCKS = true`.**

The session rollout transcript (`~/.codex/sessions/.../rollout-*.jsonl`) shows Codex injecting
the hook's stderr into the conversation as a new `role: "user"` message:

```
<hook_prompt hook_run_id="stop:N:...">[probe] deliberate stop-hook failure</hook_prompt>
```

The model then replied to it and continued the turn. So a failing `Stop` hook is delivered to
the model rather than discarded.

**Consequence:** end-of-turn verification is a real gate on both harnesses. The fallback design
— emit failures as non-blocking context on Codex, and document Layer 2 as "hard on Claude Code,
advisory on Codex" — was not needed. See [enforcement layers](../03-enforcement/layers.md).

## Result 2 — `apply_patch` Is A Standalone Tool Name

**`CODEX_EDIT_MATCHER = "apply_patch"`.**

The `PreToolUse` hook fired exactly once when the model wrote `notes.md`:

```json
{"hook_event_name":"PreToolUse","tool_name":"apply_patch",
 "tool_input":{"command":"*** Begin Patch\n*** Add File: notes.md\n+hello\n*** End Patch\n"}}
```

The concern was that Codex telemetry strings show `apply_patch` adjacent to `shell` as a
*program* rather than a tool, which would mean a `PreToolUse` matcher on it never fires and the
only way to observe document edits is a matcher on `shell` — running the hook on every shell
call. That is not the case.

**Consequence, and a real cost:** there is **no `path` field**. The edited file has to be parsed
out of the `*** Add File:` / `*** Update File:` / `*** Delete File:` headers inside
`tool_input.command`. Claude Code supplies the path directly, so this is the one place the
shared hook script does genuinely different work per harness.

## Finding 3 — Hooks Are Trust-Gated, And `codex exec` Fails Silently

This was not one of the questions asked, and it is the most operationally important result.

After `codex plugin add`, the hooks were **not** auto-trusted: no
`[hooks.state."probe@vctx-probe:..."]` entry appeared in `~/.codex/config.toml`, and the first
`codex exec` run produced **no log file at all**. Codex silently no-ops untrusted hooks under
`exec` — no interactive prompt, no error, no diagnostic.

The payloads above were obtained by re-running with the CLI's own documented escape hatch,
`codex exec --dangerously-bypass-hook-trust` ("intended only for automation that already vets
hook sources" — this was our own throwaway plugin). That never persisted a `trusted_hash`, so it
was scoped to the single invocation.

**Consequence:** installing the plugin is not sufficient on Codex. Trust requires one
interactive `codex` session. A user who only ever runs `codex exec` would reasonably conclude the
plugin works while nothing has ever fired — which is why this is documented in the README under
Setup rather than left here. See [harness matrix](../03-enforcement/harness-matrix.md).

## Finding 4 — `stop_hook_active` Is Load-Bearing

The probe's `Stop` hook was unconditional, so it fired **36 times in about three minutes** and
never converged. The process had to be killed by hand.

The payload does carry `stop_hook_active` — `false` on the first firing, `true` on every
subsequent one — which is the mechanism a real hook must key off to terminate. Claude Code
provides the same field for the same reason.

**Consequence:** the shipped hook checks it. This is not defensive coding; without it the hook
loops until something external stops it.

## Cleanup

Config was restored to a clean state — `grep -n 'vctx-probe\|probe@' ~/.codex/config.toml`
returns nothing — and a timestamped backup of the original config was kept before editing.

The original long-form write-up lived at
`.superpowers/sdd/2026-07-25-plugin-distribution/task-1-report.md`, which is git-ignored and
therefore not durable. This document replaces it.
