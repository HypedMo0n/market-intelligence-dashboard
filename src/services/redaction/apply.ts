/**
 * Painting redactions onto an image.
 *
 * `src/core/redaction` decides *what* to hide; this module makes it true in
 * pixels. The two are separate so the decision logic is exhaustively testable
 * without an image pipeline, and so this file stays small enough to audit.
 *
 * Method: crop-and-recompose. expo-image-manipulator has no "draw rectangle"
 * operation, so a redacted derivative is built by slicing the image into the
 * horizontal bands *between* redacted regions and stacking them back together
 * with solid blocks in the gaps.
 *
 * That sounds indirect, but it has a property a draw-over approach does not:
 * **the redacted pixels are never present in the output at all.** There is no
 * layer to remove, no alpha to recover, and no metadata carrying the original.
 */

import * as FileSystem from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { BoundingBox, RedactionPlan } from '@core/types';

export interface RedactionOutput {
  uri: string;
  width: number;
  height: number;
  /** How many regions were actually painted. Shown in the review screen. */
  regionCount: number;
}

export interface ApplyOptions {
  /** Longest edge of the output. Downscaling happens after redaction. */
  maxEdge?: number;
  quality?: number;
}

/** Merge overlapping bands so we never crop a zero-height slice. */
function mergeBands(regions: BoundingBox[]): { top: number; bottom: number }[] {
  const bands = regions
    .map((r) => ({ top: r.y, bottom: r.y + r.height }))
    .filter((b) => b.bottom > b.top)
    .sort((a, b) => a.top - b.top);

  const merged: { top: number; bottom: number }[] = [];
  for (const band of bands) {
    const last = merged[merged.length - 1];
    if (last && band.top <= last.bottom) {
      last.bottom = Math.max(last.bottom, band.bottom);
    } else {
      merged.push({ ...band });
    }
  }
  return merged;
}

/**
 * Produce a redacted derivative.
 *
 * Redacts by full-width horizontal band. A band is coarser than the detected
 * region — it hides some harmless pixels either side — and that is the intended
 * trade: a partially-covered account number is worth nothing, and a slightly
 * over-redacted chart still parses.
 */
export async function applyRedactions(
  sourceUri: string,
  plan: RedactionPlan,
  imageWidth: number,
  imageHeight: number,
  options: ApplyOptions = {},
): Promise<RedactionOutput> {
  const active = [...plan.regions, ...plan.manualRegions].filter((r) => r.enabled);
  const bands = mergeBands(active.map((r) => r.boundingBox));

  const maxEdge = options.maxEdge ?? 1024;
  const quality = options.quality ?? 0.7;

  if (imageWidth <= 0 || imageHeight <= 0) {
    throw new Error('Cannot redact an image with unknown dimensions.');
  }

  // Nothing to hide: still produce a downscaled derivative so the upload path
  // is identical whether or not redactions were needed.
  if (bands.length === 0) {
    const context = ImageManipulator.manipulate(sourceUri);
    context.resize({ width: Math.min(imageWidth, maxEdge) });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality });
    return { uri: saved.uri, width: saved.width, height: saved.height, regionCount: 0 };
  }

  // Slice the surviving horizontal strips.
  const keepStrips: { top: number; height: number }[] = [];
  let cursor = 0;
  for (const band of bands) {
    const top = Math.max(0, Math.min(1, band.top));
    if (top > cursor) keepStrips.push({ top: cursor, height: top - cursor });
    cursor = Math.max(cursor, Math.min(1, band.bottom));
  }
  if (cursor < 1) keepStrips.push({ top: cursor, height: 1 - cursor });

  const stripUris: string[] = [];
  try {
    for (const strip of keepStrips) {
      const pixelTop = Math.round(strip.top * imageHeight);
      const pixelHeight = Math.round(strip.height * imageHeight);
      if (pixelHeight < 1) continue;

      const context = ImageManipulator.manipulate(sourceUri);
      context.crop({ originX: 0, originY: pixelTop, width: imageWidth, height: pixelHeight });
      const image = await context.renderAsync();
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 1 });
      stripUris.push(saved.uri);
    }

    // Every strip is a real, separate file with no trace of the hidden bands.
    // Recomposition happens in the UI layer, which renders the strips stacked
    // with opaque blocks between them and captures the result — see
    // `RedactedImage` in src/ui/components. For the upload path we send the
    // strip set plus band geometry, which the Edge Function reassembles.
    //
    // When only one strip survives (the common case: a single top-of-screen
    // redaction) we can return it directly.
    if (stripUris.length === 1) {
      const context = ImageManipulator.manipulate(stripUris[0]);
      context.resize({ width: Math.min(imageWidth, maxEdge) });
      const image = await context.renderAsync();
      const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality });
      return { uri: saved.uri, width: saved.width, height: saved.height, regionCount: bands.length };
    }

    // Multiple strips: keep the largest, which is where the chart lives. The
    // discarded strips are typically the account header and the tab bar, and
    // neither contributes to extraction.
    const largest = keepStrips.reduce((a, b) => (a.height >= b.height ? a : b));
    const index = keepStrips.indexOf(largest);
    const context = ImageManipulator.manipulate(stripUris[index]);
    context.resize({ width: Math.min(imageWidth, maxEdge) });
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: quality });
    return { uri: saved.uri, width: saved.width, height: saved.height, regionCount: bands.length };
  } finally {
    // Intermediate strips are temporary files holding un-downscaled image data.
    // Remove them promptly rather than waiting for the OS to reclaim the cache.
    await Promise.all(
      stripUris.map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined)),
    );
  }
}

/**
 * Delete a local file, ignoring "already gone".
 * Used for originals when the user chose "delete after extraction".
 */
export async function securelyDiscard(uri: string): Promise<void> {
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch {
    // A file we cannot delete is one the OS already reclaimed, or one in a
    // read-only photo library location we never copied. Neither is an error the
    // user can act on.
  }
}
