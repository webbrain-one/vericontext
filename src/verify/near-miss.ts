/**
 * Near-miss detector: identifies citation-shaped strings that do not match
 * CITATION_REGEX and are not deliberate escaped examples.
 *
 * A near-miss manufactures confidence: it looks verified to every reader
 * while asserting nothing. Fail-closed must cover these too.
 */

import { CITATION_REGEX } from '../cite/citation.ts';

/**
 * A near-miss: a string that looks like a citation token but does not
 * match the strict grammar and is not an intentional escaped example.
 */
export interface NearMiss {
  /** 1-based line number within the file. */
  line: number;
  /** The raw text of the offending line. */
  text: string;
}

/* ── detection patterns ─────────────────────────────────────────────── */

/** vctx: (citation) or vctx- (structure claim) */
const VCTX_PREFIX = /vctx(?::|-)/;

/** line-range anchor `#L<start>-L<end>` */
const LINE_RANGE = /#L\d+-L\d+/;

/** 8-char hash anchor `@<8 hex>` */
const HASH8 = /@[0-9a-f]{8}/;

/** U+200B zero-width space used to escape illustrative examples. */
const ZERO_WIDTH_SPACE = '\u200B';

/* ── public API ─────────────────────────────────────────────────────── */

/**
 * Scan `text` for near-miss tokens.
 *
 * A line is a near-miss when it:
 *  1. contains a `vctx:` or `vctx-` prefix, **and**
 *  2. contains a line-range (`#L…-L…`) or hash (`@<8hex>`) anchor, **and**
 *  3. is **not** a valid token (matches `CITATION_REGEX`), **and**
 *  4. does **not** contain U+200B (escaped example).
 *
 * Rules 2-3 cover the two documented failure modes:
 *   - missing brackets (`<!-- vctx:file#L1-L2@hash -->`)
 *   - malformed tokens (typos in the token shape)
 */
export function findNearMisses(text: string): NearMiss[] {
  const lines = text.split('\n');
  const misses: NearMiss[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Must look like it references code (vctx prefix + anchor).
    if (!VCTX_PREFIX.test(line)) continue;
    if (!LINE_RANGE.test(line) && !HASH8.test(line)) continue;

    // Skip escaped examples (U+200B in the line).
    if (line.includes(ZERO_WIDTH_SPACE)) continue;

    // Skip anything that is a properly-formed token — those are verified
    // by the main pipeline and should not be double-flagged.
    if (CITATION_REGEX.test(line)) continue;

    misses.push({ line: i + 1, text: line });
  }

  return misses;
}
