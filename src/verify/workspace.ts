import fs from "node:fs/promises";

import { parseCitations, verifyCitation } from "../cite/citation.js";
import { parseStructureClaims, verifyStructureKind } from "../cite/claim.js";
import { normalizeEol, readCanonicalText } from "../core/file.js";
import { resolveUnderRoot } from "../core/pathing.js";
import type { VerifyWorkspaceResult } from "../types.js";
import type { ErrorReason } from "../types.js";
import { findVctxDocuments } from "./scan.js";
import type { VerifyAllDocResult, VerifyAllResult } from "../types.js";

export interface VerifyInput {
  root: string;
  inPath?: string;
  text?: string;
}

export async function readVerifyText(input: VerifyInput): Promise<string | { reason: ErrorReason }> {
  if (input.text !== undefined && input.inPath !== undefined) {
    return { reason: "invalid_input" };
  }
  if (input.text !== undefined) {
    return normalizeEol(input.text);
  }
  if (input.inPath === undefined) {
    return { reason: "invalid_input" };
  }

  const resolved = resolveUnderRoot(input.root, input.inPath);
  if (!resolved.ok) {
    return { reason: resolved.reason };
  }

  const file = await readCanonicalText(resolved.absolutePath);
  if (!file.ok) {
    return { reason: file.reason };
  }
  return file.text;
}

export async function verifyWorkspace(input: VerifyInput): Promise<VerifyWorkspaceResult | { ok: false; reason: ErrorReason }> {
  const doc = await readVerifyText(input);
  if (typeof doc !== "string") {
    return { ok: false, reason: doc.reason };
  }

  const citationTokens = parseCitations(doc);
  const structureTokens = parseStructureClaims(doc);
  const results: VerifyWorkspaceResult["results"] = [];

  for (const token of citationTokens) {
    const result = await verifyCitation(input.root, token);
    results.push({
      claim: token.raw,
      kind: "citation",
      ok: result.ok,
      reason: result.ok ? undefined : result.reason,
    });
  }

  for (const token of structureTokens) {
    const structure = await verifyStructureKind({
      root: input.root,
      kind: token.kind,
      path: token.path,
    });

    if (!structure.ok) {
      results.push({ claim: token.raw, kind: "structure", ok: false, reason: structure.reason });
      continue;
    }
    results.push({ claim: token.raw, kind: "structure", ok: true });
  }

  const total = results.length;
  const ok_count = results.filter((r) => r.ok).length;
  const fail_count = total - ok_count;

  return {
    ok: fail_count === 0,
    total,
    ok_count,
    fail_count,
    results,
  };
}

// findVctxDocuments (and the git/walk scan underneath it) reasonably treats an
// unreadable or nonexistent root as "found nothing", since that scan's own contract is
// just "which paths carry a vctx token" -- it is not the layer that claims overall
// success. verifyWorkspaceAll is that layer, so it must earn `ok: true` rather than
// default to it: a bad root is checked here, before any scanning happens, and reported
// as a failure distinct from "a real root with nothing to check" (which is `ok: true`,
// docs_total: 0 -- a legitimate clean result, not an error).
async function statRoot(root: string): Promise<{ ok: true } | { ok: false; reason: ErrorReason }> {
  let stats;
  try {
    stats = await fs.stat(root);
  } catch {
    return { ok: false, reason: "file_missing" };
  }
  if (!stats.isDirectory()) {
    return { ok: false, reason: "not_dir" };
  }
  return { ok: true };
}

export async function verifyWorkspaceAll(root: string): Promise<VerifyAllResult> {
  const rootCheck = await statRoot(root);
  if (!rootCheck.ok) {
    return {
      ok: false,
      reason: rootCheck.reason,
      docs_total: 0,
      docs_ok: 0,
      docs_failed: 0,
      docs: [],
    };
  }

  const paths = await findVctxDocuments(root);
  const docs: VerifyAllDocResult[] = [];

  for (const docPath of paths) {
    const result = await verifyWorkspace({ root, inPath: docPath });

    if ("results" in result) {
      docs.push({
        path: docPath,
        ok: result.ok,
        total: result.total,
        ok_count: result.ok_count,
        fail_count: result.fail_count,
        results: result.results,
      });
      continue;
    }

    docs.push({
      path: docPath,
      ok: false,
      total: 0,
      ok_count: 0,
      fail_count: 0,
      results: [],
      reason: result.reason,
    });
  }

  const docs_ok = docs.filter((d) => d.ok).length;

  return {
    ok: docs.every((d) => d.ok),
    docs_total: docs.length,
    docs_ok,
    docs_failed: docs.length - docs_ok,
    docs,
  };
}
