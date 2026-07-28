/**
 * Helpers for building OCR fixtures.
 *
 * A fixture is a list of `[text, x, y, width, height]` tuples in normalized
 * coordinates, which is close enough to what Apple Vision and ML Kit return
 * that adapter logic exercised against a fixture is exercised the same way it
 * will be in production.
 */

import type { OcrBlock, OcrResult, ParseContext } from '@core/types';

export type BlockSpec = [text: string, x: number, y: number, width: number, height: number, confidence?: number];

export function ocrFromSpecs(
  specs: BlockSpec[],
  options: { width?: number; height?: number; engine?: OcrResult['engine'] } = {},
): OcrResult {
  const blocks: OcrBlock[] = specs.map(([text, x, y, width, height, confidence]) => ({
    text,
    boundingBox: { x, y, width, height },
    confidence,
  }));
  return {
    blocks,
    fullText: blocks.map((b) => b.text).join('\n'),
    imageWidth: options.width ?? 1170,
    imageHeight: options.height ?? 2532,
    engine: options.engine ?? 'stub',
    durationMs: 12,
  };
}

export function contextFrom(
  ocr: OcrResult,
  options: Partial<Omit<ParseContext, 'ocr'>> = {},
): ParseContext {
  return {
    ocr,
    timezone: options.timezone ?? 'UTC',
    locale: options.locale,
    captureTimestamp: options.captureTimestamp,
  };
}
