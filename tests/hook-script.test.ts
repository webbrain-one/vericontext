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

async function runHook(event: string, payload: string, env: Record<string, string> = {}): Promise<Run> {
  // execFile's async form has no `input` option (that only exists on the
  // *Sync variants) — passing one is silently ignored, which leaves the
  // child's stdin pipe open with no EOF and hangs `cat` in the hook forever.
  // Write and close stdin ourselves via the ChildProcess the promisified
  // call attaches to its Promise as `.child`.
  const promise = execFileAsync(BASH, [HOOK, event], {
    env: { ...process.env, ...env },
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
      const r = await runHook("verify", JSON.stringify({ stop_hook_active: true, cwd: dir }), {
        VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}`,
      });
      expect(r.code).toBe(0);
      expect(r.stderr).toBe("");
    });
  });

  it("exits 0 when no CLI can be resolved", async () => {
    const r = await runHook("verify", JSON.stringify({ cwd: "/tmp" }), {
      VERICONTEXT_BIN: "",
      PATH: "/nonexistent-bin-dir",
    });
    expect(r.code).toBe(0);
  });

  it("exits 0 when verification passes", async () => {
    await withTempWorkspace(async (dir) => {
      const r = await runHook("verify", JSON.stringify({ cwd: dir }), {
        VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}`,
      });
      expect(r.code).toBe(0);
    });
  });

  it("exits 2 and reports on stderr when verification fails", async () => {
    await withTempWorkspace(async (dir) => {
      await fs.writeFile(path.join(dir, "bad.md"), "<!-- [[vctx-exists-dir:nope/]] -->\n", "utf8");
      const r = await runHook("verify", JSON.stringify({ cwd: dir }), {
        VERICONTEXT_BIN: `node ${path.resolve("dist/cli.js")}`,
      });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("vericontext");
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
