/**
 * Utilities shared by platform adapters.
 *
 * Adapters describe *where* and *how* to look; this module provides the search
 * primitives. Keeping them here means a new adapter is a declarative file, not
 * a re-implementation of the pipeline.
 */

import type { BoundingBox, FieldEvidence, OcrBlock, OcrResult } from '../types';

/** A named horizontal band of the screen, expressed as fractions of height. */
export interface Region {
  id: string;
  top: number;
  bottom: number;
  /** Optional horizontal bounds; defaults to full width. */
  left?: number;
  right?: number;
  description: string;
}

export function blockCentre(box: BoundingBox): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function inRegion(box: BoundingBox, region: Region): boolean {
  const { x, y } = blockCentre(box);
  const left = region.left ?? 0;
  const right = region.right ?? 1;
  return y >= region.top && y <= region.bottom && x >= left && x <= right;
}

export function blocksInRegion(ocr: OcrResult, region: Region): OcrBlock[] {
  return ocr.blocks.filter((b) => inRegion(b.boundingBox, region));
}

/** Blocks sorted top-to-bottom then left-to-right (reading order). */
export function readingOrder(blocks: OcrBlock[]): OcrBlock[] {
  return [...blocks].sort((a, b) => {
    const dy = a.boundingBox.y - b.boundingBox.y;
    // Treat blocks within 1.5% vertical distance as the same visual row.
    if (Math.abs(dy) > 0.015) return dy;
    return a.boundingBox.x - b.boundingBox.x;
  });
}

export interface Hit {
  block: OcrBlock;
  blockIndex: number;
  match: RegExpExecArray;
}

/** First block whose text matches `pattern`, in reading order. */
export function findFirst(ocr: OcrResult, pattern: RegExp, region?: Region): Hit | null {
  const candidates = region ? blocksInRegion(ocr, region) : ocr.blocks;
  for (const block of readingOrder(candidates)) {
    const re = new RegExp(pattern.source, pattern.flags.replace('g', ''));
    const match = re.exec(block.text);
    if (match) return { block, blockIndex: ocr.blocks.indexOf(block), match };
  }
  return null;
}

/** All blocks matching `pattern`. */
export function findAll(ocr: OcrResult, pattern: RegExp, region?: Region): Hit[] {
  const candidates = region ? blocksInRegion(ocr, region) : ocr.blocks;
  const hits: Hit[] = [];
  for (const block of readingOrder(candidates)) {
    const re = new RegExp(pattern.source, pattern.flags.replace('g', ''));
    const match = re.exec(block.text);
    if (match) hits.push({ block, blockIndex: ocr.blocks.indexOf(block), match });
  }
  return hits;
}

/**
 * Find the value that belongs to a label.
 *
 * Trading UIs put the value either on the same line ("Balance: 10 000.00") or
 * immediately to the right / below the label. This searches the label's own
 * text first, then the nearest block to the right on the same row, then the
 * nearest block directly below.
 */
export function valueForLabel(
  ocr: OcrResult,
  labelPattern: RegExp,
  valuePattern: RegExp,
  region?: Region,
): { raw: string; block: OcrBlock; blockIndex: number; proximity: 'inline' | 'right' | 'below' } | null {
  const label = findFirst(ocr, labelPattern, region);
  if (!label) return null;

  // 1. Same block, after the label text.
  const after = label.block.text.slice(label.match.index + label.match[0].length);
  const inline = new RegExp(valuePattern.source, valuePattern.flags.replace('g', '')).exec(after);
  if (inline) {
    return { raw: inline[0], block: label.block, blockIndex: label.blockIndex, proximity: 'inline' };
  }

  const labelCentre = blockCentre(label.block.boundingBox);
  const sameRow = ocr.blocks
    .map((block, blockIndex) => ({ block, blockIndex }))
    .filter(({ block }) => block !== label.block)
    .filter(({ block }) => Math.abs(blockCentre(block.boundingBox).y - labelCentre.y) < 0.02)
    .filter(({ block }) => block.boundingBox.x > label.block.boundingBox.x)
    .sort((a, b) => a.block.boundingBox.x - b.block.boundingBox.x);

  for (const { block, blockIndex } of sameRow) {
    const m = new RegExp(valuePattern.source, valuePattern.flags.replace('g', '')).exec(block.text);
    if (m) return { raw: m[0], block, blockIndex, proximity: 'right' };
  }

  // 3. Directly below, within a small vertical window and horizontally aligned.
  const below = ocr.blocks
    .map((block, blockIndex) => ({ block, blockIndex }))
    .filter(({ block }) => block !== label.block)
    .filter(({ block }) => {
      const c = blockCentre(block.boundingBox);
      return c.y > labelCentre.y && c.y - labelCentre.y < 0.06 && Math.abs(c.x - labelCentre.x) < 0.2;
    })
    .sort((a, b) => a.block.boundingBox.y - b.block.boundingBox.y);

  for (const { block, blockIndex } of below) {
    const m = new RegExp(valuePattern.source, valuePattern.flags.replace('g', '')).exec(block.text);
    if (m) return { raw: m[0], block, blockIndex, proximity: 'below' };
  }

  return null;
}

export function evidenceFor(hit: { block: OcrBlock; blockIndex: number }, detail: string): FieldEvidence[] {
  return [{ source: 'ocr_line', detail, ocrBlockIndex: hit.blockIndex }];
}

/** Count how many of `patterns` appear anywhere in the OCR text. */
export function countMatches(ocr: OcrResult, patterns: RegExp[]): number {
  const text = ocr.fullText;
  return patterns.filter((p) => new RegExp(p.source, p.flags.replace('g', '')).test(text)).length;
}

/**
 * A price-shaped token.
 *
 * Two alternatives, in order:
 *   1. space-grouped thousands with an optional decimal part (`10 000.00`)
 *   2. a digit run with any number of `.`/`,` separators (`1.08451`, `1,234.56`)
 *
 * The token is deliberately permissive about which separator means what — that
 * decision belongs to `parseLocalizedNumber`, which knows the locale. The token
 * must only avoid *truncating* a value, because a truncated price parses
 * cleanly into a wrong number, which is the worst possible outcome.
 */
export const PRICE_TOKEN = /-?\d{1,3}(?: \d{3})+(?:[.,]\d+)?|-?\d+(?:[.,]\d+)*/;

/** A signed money token, allowing parentheses for negatives. */
export const MONEY_TOKEN = /[-−+(]?\s*(?:\d{1,3}(?: \d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)*)\s*\)?/;

/** A lot-size token, e.g. `0.01`, `1.50`, `10`. */
export const SIZE_TOKEN = /\d{1,5}(?:[.,]\d{1,3})?/;

/**
 * Estimate whether the source image is degraded enough to lower confidence.
 * Short average line length with low engine confidence is the usual signature
 * of a photo-of-a-screen rather than a real screenshot.
 */
export function looksDegraded(ocr: OcrResult): boolean {
  if (ocr.blocks.length === 0) return true;
  const withConf = ocr.blocks.filter((b) => typeof b.confidence === 'number');
  if (withConf.length > 0) {
    const avg = withConf.reduce((s, b) => s + (b.confidence ?? 0), 0) / withConf.length;
    if (avg < 0.6) return true;
  }
  if (ocr.imageWidth > 0 && ocr.imageWidth < 640) return true;
  return false;
}
