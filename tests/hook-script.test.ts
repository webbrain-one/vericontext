import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const HOOK = path.resolve("plugins/vericontext/hooks/vctx-hook.sh");
// Spawned by absolute path, not "bash" resolved via PATH: several tests below
// override PATH (to prove the CLI can't be resolved) inside the child's own
// env, and that same PATH is what Node would otherwise use to locate the
// "bash" executable itself, producing a spawn ENOENT unrelated to the thing
// under test.
const BASH = "/bin/bash";

interface Run {
  stdout: string;
  stderr: string;
  code: number;
}

async function runHook(
  event: string,
  payload: string,
  env: Record<string, string> = {},
  cwd?: string,
): Promise<Run> {
  // execFile's async form has no `input` option (that only exists on the
  // *Sync variants) — passing one is silently ignored, which leaves the
  // child's stdin pipe open with no EOF and hangs `cat` in the hook forever.
  // Write and close stdin ourselves via the ChildProcess the promisified
  // call attaches to its Promise as `.child`.
  const promise = execFileAsync(BASH, [HOOK, event], {
    env: { ...process.env, ...env },
    ...(cwd ? { cwd } : {}),
  }) as Promise<{ stdout: string; stderr: string }> & { child: import("node:child_process").ChildProcess };
  promise.child.stdin?.end(payload);
  try {
    const { stdout, stderr } = await promise;
    return { stdout, stderr, code: 0 };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? "", stderr: e.stderr ?? "", code: e.code ?? 1 };
  }
}

describe("vctx-hook.sh", () => {
  it("emits citation rules when a markdown file is edited", async () => {
    const r = await runHook("pre-edit", JSON.stringify({ tool_input: { file_path: "docs/a.md" } }));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("vericontext cite");
  });

  it("stays silent when a non-markdown file is edited", async () => {
    const r = await runHook("pre-edit", JSON.stringify({ tool_input: { file_path: "src/a.ts" } }));
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("emits citation rules for a Codex apply_patch payload touching a .md file", async () => {
    // Real payload captured from codex-cli 0.145.0 during the Task 1 probe.
    const payload = JSON.stringify({
      hook_event_name: "PreToolUse",
      cwd: "/tmp/x",
      tool_name: "apply_patch",
      tool_input: { command: "*** Begin Patch\n*** Add File: notes.md\n+hello\n*** End Patch\n" },
    });
    const r = await runHook("pre-edit", payload);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("vericontext cite");
  });

  it("stays silent for a Codex apply_patch payload touching only source files", async () => {
    const payload = JSON.stringify({
      hook_event_name: "PreToolUse",
      cwd: "/tmp/x",
      tool_name: "apply_patch",
      tool_input: { command: "*** Begin Patch\n*** Update File: src/a.ts\n+const x = 1\n*** End Patch\n" },
    });
    const r = await runHook("pre-edit", payload);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("stays silent when a shell command merely mentions a .md path", async () => {
    // Guards against the loose "grep the whole payload for .md" approach: only
    // patch header lines count as an edit target.
    const payload = JSON.stringify({
      hook_event_name: "PreToolUse",
      cwd: "/tmp/x",
      tool_name: "apply_patch",
      tool_input: { command: "*** Begin Patch\n*** Update File: src/a.ts\n+// see README.md\n*** End Patch\n" },
    });
    const r = await runHook("pre-edit", payload);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("emits subagent rules on pre-subagent", async () => {
    const r = await runHook("pre-subagent", JSON.stringify({ prompt: "update README.md" }));
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("vericontext cite");
  });

  it("is a silent no-op for an unknown event", async () => {
    const r = await runHook("bogus-event", "{}");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
  });

  it("is a silent no-op on an unparseable payload", async () => {
    const r = await runHook("pre-edit", "not json at all");
    expect(r.code).toBe(0);
  });

  it("skips verification when stop_hook_active is set", async () => {
    // Uses a workspace that WOULD fail verification (same fixture as "exits 2
    // and reports on stderr when verification fails" below) with a real,
    // resolvable CLI. If the stop_hook_active guard were missing, the hook
    // would actually run verification, find the failure, and exit 2 - so
    // this only passes because the guard returns before the CLI ever runs.
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const r = await runHook(
        "verify",
        JSON.stringify({ hook_event_name: "Stop", stop_hook_active: true, cwd: dir }),
        { VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}` },
      );
      expect(r.code).toBe(0);
      expect(r.stderr).toBe("");
    });
  });

  it("exits 0 when no CLI can be resolved", async () => {
    const r = await runHook("verify", JSON.stringify({ hook_event_name: "Stop", cwd: "/tmp" }), {
      VERICONTEXT_BIN: "",
      PATH: "/nonexistent-bin-dir",
    });
    expect(r.code).toBe(0);
  });

  it("exits 0 when verification passes", async () => {
    await withTempWorkspace(async (dir) => {
      const r = await runHook("verify", JSON.stringify({ hook_event_name: "Stop", cwd: dir }), {
        VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}`,
      });
      expect(r.code).toBe(0);
    });
  });

  it("exits 2 and reports on stderr when verification fails", async () => {
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const r = await runHook("verify", JSON.stringify({ hook_event_name: "Stop", cwd: dir }), {
        VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}`,
      });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("vericontext");
    });
  });

  it("fails open on an empty verify payload even with a resolvable CLI and a failing workspace", async () => {
    // The payload carries no stop_hook_active and no cwd, so without a
    // payload-shape gate the hook would fall back to $PWD for the root -
    // which is why the child process's OS cwd (not the JSON payload) is set
    // to the failing workspace here: if the gate were missing, cwd
    // extraction would fail, root would fall back to $PWD, $PWD IS this
    // failing workspace, and the hook would actually run verification and
    // exit 2. Only the new "looks like a JSON object" check short-circuits
    // before any of that, producing exit 0.
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const r = await runHook("verify", "", { VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}` }, dir);
      expect(r.code).toBe(0);
    });
  });

  it("fails open on a non-JSON verify payload even with a resolvable CLI and a failing workspace", async () => {
    // Same setup and same reasoning as the empty-payload case above: the
    // child process's cwd is the failing workspace, so a missing gate would
    // still reach a real verification run (via the $PWD fallback) and exit
    // 2, not 0.
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const r = await runHook(
        "verify",
        "not json at all",
        { VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}` },
        dir,
      );
      expect(r.code).toBe(0);
    });
  });

  it("treats an unescaped, nested mention of stop_hook_active as true - fail-open by design", async () => {
    // json_is_true is a substring/regex match, not a JSON parser, so a
    // mention of `"stop_hook_active": true` nested inside another field
    // (e.g. last_assistant_message quoting raw JSON) is indistinguishable
    // from the real top-level key. This is deliberately NOT built with
    // JSON.stringify: escaping an embedded quote as \" breaks the exact
    // '"stop_hook_active":' adjacency the matcher needs (verified directly -
    // a JSON.stringify'd last_assistant_message containing an escaped
    // mention does NOT trigger this false positive), so this constructs the
    // raw payload text by hand to reproduce the literal, unescaped bytes a
    // lax/hand-rolled payload producer (or a transcript quoting raw JSON
    // verbatim) could emit. The top-level stop_hook_active field is absent;
    // only this nested occurrence exists. The claim under test is the
    // direction, not the trigger: whatever this matches, the outcome must
    // be "skip verification" (exit 0), never "block".
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const payload = `{"hook_event_name":"Stop","cwd":${JSON.stringify(dir)},"last_assistant_message":"Earlier I saw "stop_hook_active": true in the logs."}`;
      const r = await runHook("verify", payload, { VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}` });
      expect(r.code).toBe(0);
    });
  });

  it("fails open on a {-prefixed payload that lacks hook_event_name, even with a resolvable CLI and a failing workspace", async () => {
    // looks_like_hook_payload requires hook_event_name specifically, not
    // just a leading brace - `{not-json` passes a bare "starts with {"
    // check but is still garbage. Same discrimination technique as the
    // empty/non-JSON payload tests above: the child process's OS cwd (not
    // the JSON payload, which here isn't even valid JSON) is set to a
    // failing workspace, so if the gate accepted this payload, cwd
    // extraction would fail, root would fall back to $PWD - the failing
    // workspace - and the hook would actually exit 2.
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const r = await runHook("verify", "{not-json", { VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}` }, dir);
      expect(r.code).toBe(0);
    });
  });

  it("fails open when cwd's value is truncated by an embedded quote", async () => {
    // Simulates a cwd value that itself contains a quote character partway
    // through: json_string's capture (`[^\"]*`) stops at that quote, so the
    // extracted "root" is a non-empty prefix of the real path, not the real
    // path itself and not empty either - the $PWD fallback (which only
    // fires when cwd is absent) never enters into it.
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const truncated = dir.slice(0, Math.floor(dir.length / 2));
      const rawCwdValue = `${truncated}"${dir.slice(truncated.length)}`;
      const payload = `{"hook_event_name":"Stop","cwd":"${rawCwdValue}"}`;
      const r = await runHook("verify", payload, { VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}` });
      expect(r.code).toBe(0);
    });
  });
});

async function withTempWorkspace(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vcc-hook-test-"));
  try {
    await fs.mkdir(path.join(dir, "src"), { recursive: true });
    await fs.writeFile(path.join(dir, "src", "keep.ts"), "x\n", "utf8");
    await fs.writeFile(path.join(dir, "good.md"), "<!-- [[vctx-exists-dir:src/]] -->\n", "utf8");
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
