import fs from "node:fs/promises";
import path from "node:path";

import pkg from "../package.json" with { type: "json" };

const SKILL_SRC = path.resolve("skills/vericontext");
const SKILL_DEST = path.resolve("plugins/vericontext/skills/vericontext");
const VERSION_FILE = path.resolve("plugins/vericontext/hooks/VERSION");

async function main(): Promise<void> {
  await fs.rm(SKILL_DEST, { recursive: true, force: true });
  await fs.mkdir(path.dirname(SKILL_DEST), { recursive: true });
  await fs.cp(SKILL_SRC, SKILL_DEST, { recursive: true, dereference: true });

  await fs.mkdir(path.dirname(VERSION_FILE), { recursive: true });
  await fs.writeFile(VERSION_FILE, `${pkg.version}\n`, "utf8");

  process.stdout.write(`synced skills/vericontext -> plugins/vericontext/skills/vericontext (v${pkg.version})\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "unknown_error"}\n`);
  process.exit(1);
});
