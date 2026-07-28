/**
 * Redaction planning.
 *
 * Takes on-device OCR output and produces a set of regions to cover before an
 * image is allowed to leave the device. This module only *plans*; the actual
 * pixel work happens in `src/services/redaction` using expo-image-manipulator.
 *
 * Separating the two means the (security-critical) decision logic is pure and
 * exhaustively unit-tested, with no image dependency.
 */

import type {
  BoundingBox,
  OcrBlock,
  OcrResult,
  RedactionCategory,
  RedactionPlan,
  RedactionRegion,
} from '../types';
import {
  DEFAULT_ENABLED,
  PATTERN_VERSION,
  SENSITIVE_PATTERNS,
  STATUS_BAR_FRACTION,
  type SensitivePattern,
} from './patterns';

/** Pad regions so anti-aliased glyph edges are fully covered. */
const PADDING = 0.006;

/** Notification banners only ever appear in the top strip of a screenshot. */
const NOTIFICATION_ZONE = 0.15;

/** Height of a standard mobile notification banner, as a fraction of screen height. */
const NOTIFICATION_BANNER_HEIGHT = 0.07;

function pad(box: BoundingBox): BoundingBox {
  return {
    x: Math.max(0, box.x - PADDING),
    y: Math.max(0, box.y - PADDING),
    width: Math.min(1 - Math.max(0, box.x - PADDING), box.width + PADDING * 2),
    height: Math.min(1 - Math.max(0, box.y - PADDING), box.height + PADDING * 2),
  };
}

/**
 * Estimate the sub-box of a matched substring inside a line's bounding box.
 *
 * OCR engines give per-line boxes; we approximate character positions
 * proportionally. The estimate is padded generously on both sides because an
 * under-estimate leaves sensitive pixels visible.
 */
function substringBox(block: OcrBlock, start: number, length: number): BoundingBox {
  const total = block.text.length;
  if (total === 0) return block.boundingBox;
  const startFrac = Math.max(0, (start - 1) / total);
  const endFrac = Math.min(1, (start + length + 1) / total);
  return {
    x: block.boundingBox.x + block.boundingBox.width * startFrac,
    y: block.boundingBox.y,
    width: block.boundingBox.width * (endFrac - startFrac),
    height: block.boundingBox.height,
  };
}

/** True when any other block within the vertical neighbourhood matches `ctx`. */
function hasContext(blocks: OcrBlock[], index: number, ctx: RegExp): boolean {
  const target = blocks[index];
  const centreY = target.boundingBox.y + target.boundingBox.height / 2;
  return blocks.some((b, i) => {
    if (i === index) return false;
    const y = b.boundingBox.y + b.boundingBox.height / 2;
    // "Nearby" = within 15% of image height, which covers a label/value pair
    // and the surrounding panel without pulling in the whole screen.
    if (Math.abs(y - centreY) > 0.15) return false;
    return ctx.test(b.text);
  });
}

function applyPattern(
  pattern: SensitivePattern,
  blocks: OcrBlock[],
  index: number,
): RedactionRegion | null {
  const block = blocks[index];
  const match = pattern.test.exec(block.text);
  if (!match) return null;
  if (pattern.requiresContext && !hasContext(blocks, index, pattern.requiresContext)) return null;

  const box =
    pattern.scope === 'line'
      ? block.boundingBox
      : substringBox(block, match.index, match[0].length);

  return {
    category: pattern.category,
    boundingBox: pad(box),
    matchedText: match[0],
    confidence: pattern.confidence,
    enabled: DEFAULT_ENABLED[pattern.category],
    reason: pattern.reason,
  };
}

function intersectionArea(a: BoundingBox, b: BoundingBox): number {
  const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return x * y;
}

/** Intersection over union. Used for deciding whether two regions are the same. */
function overlaps(a: BoundingBox, b: BoundingBox): number {
  const inter = intersectionArea(a, b);
  const union = a.width * a.height + b.width * b.height - inter;
  return union <= 0 ? 0 : inter / union;
}

/**
 * Fraction of `block` that `region` covers.
 *
 * This — not IoU — is the right question when deciding whether a text block is
 * hidden. A small line inside a large hand-drawn box is completely covered even
 * though the two boxes barely overlap as a proportion of their union.
 */
function coverageOfBlock(block: BoundingBox, region: BoundingBox): number {
  const area = block.width * block.height;
  if (area <= 0) return 0;
  return intersectionArea(block, region) / area;
}

/**
 * Merge regions that cover essentially the same pixels, keeping the higher
 * confidence and the stricter (line-level) extent.
 */
function dedupe(regions: RedactionRegion[]): RedactionRegion[] {
  const out: RedactionRegion[] = [];
  for (const region of regions) {
    const existing = out.find(
      (r) => r.category === region.category && overlaps(r.boundingBox, region.boundingBox) > 0.6,
    );
    if (!existing) {
      out.push(region);
      continue;
    }
    if (region.confidence > existing.confidence) existing.confidence = region.confidence;
    // Widen to the union so nothing that either rule wanted covered is exposed.
    const minX = Math.min(existing.boundingBox.x, region.boundingBox.x);
    const minY = Math.min(existing.boundingBox.y, region.boundingBox.y);
    const maxX = Math.max(
      existing.boundingBox.x + existing.boundingBox.width,
      region.boundingBox.x + region.boundingBox.width,
    );
    const maxY = Math.max(
      existing.boundingBox.y + existing.boundingBox.height,
      region.boundingBox.y + region.boundingBox.height,
    );
    existing.boundingBox = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    existing.enabled = existing.enabled || region.enabled;
  }
  return out;
}

/**
 * Build a redaction plan for an OCR result.
 *
 * The status-bar strip is always included, because it carries the carrier name,
 * the exact time, and any notification banner — none of which are needed for
 * extraction.
 */
export function planRedactions(ocr: OcrResult): RedactionPlan {
  const regions: RedactionRegion[] = [
    {
      category: 'notification_banner',
      boundingBox: { x: 0, y: 0, width: 1, height: STATUS_BAR_FRACTION },
      matchedText: '',
      confidence: 1,
      enabled: true,
      reason: 'Status bar and notification area are always covered.',
    },
  ];

  ocr.blocks.forEach((block, index) => {
    for (const pattern of SENSITIVE_PATTERNS) {
      const region = applyPattern(pattern, ocr.blocks, index);
      if (region) regions.push(region);
    }
  });

  return {
    regions: dedupe(expandNotificationBanners(regions)),
    manualRegions: [],
    patternVersion: PATTERN_VERSION,
  };
}

/**
 * Grow a detected notification banner to cover the whole banner box.
 *
 * A pattern match only covers the line that matched — typically the app name.
 * The message body sits directly underneath and is usually the more sensitive
 * half ("Sam: are you free later?"). Mobile notification banners are full-width
 * and roughly `NOTIFICATION_BANNER_HEIGHT` tall, so we cover that whole box.
 */
function expandNotificationBanners(regions: RedactionRegion[]): RedactionRegion[] {
  return regions.map((region) => {
    if (region.category !== 'notification_banner') return region;
    // The always-on status-bar strip is not a detected banner; leave it alone.
    if (region.matchedText === '') return region;
    if (region.boundingBox.y > NOTIFICATION_ZONE) return region;

    const top = Math.max(0, region.boundingBox.y - PADDING);
    const height = Math.min(1 - top, Math.max(region.boundingBox.height, NOTIFICATION_BANNER_HEIGHT));
    return {
      ...region,
      boundingBox: { x: 0, y: top, width: 1, height },
      reason: 'Notification banner, including the message text underneath it.',
    };
  });
}

/**
 * Apply the plan to OCR text so that redacted content never reaches the cloud
 * parser, analytics, or crash logs — even as text.
 *
 * A block is scrubbed when an enabled region covers a meaningful part of it.
 */
export function redactOcrResult(ocr: OcrResult, plan: RedactionPlan): OcrResult {
  const active = [...plan.regions, ...plan.manualRegions].filter((r) => r.enabled);
  const blocks: OcrBlock[] = [];

  for (const block of ocr.blocks) {
    const covering = active.filter((r) => coverageOfBlock(block.boundingBox, r.boundingBox) > 0.2);
    if (covering.length === 0) {
      blocks.push(block);
      continue;
    }
    // A region that hides most of the block removes it entirely. Anything less
    // falls through to substring scrubbing below.
    const fullyCovered = covering.some((r) => coverageOfBlock(block.boundingBox, r.boundingBox) > 0.6);
    if (fullyCovered) continue;

    let text = block.text;
    for (const region of covering) {
      if (region.matchedText) text = text.split(region.matchedText).join('[redacted]');
    }
    blocks.push({ ...block, text });
  }

  return { ...ocr, blocks, fullText: blocks.map((b) => b.text).join('\n') };
}

/** Counts per category, for the redaction review summary. */
export function summarisePlan(plan: RedactionPlan): { category: RedactionCategory; count: number; enabled: number }[] {
  const map = new Map<RedactionCategory, { count: number; enabled: number }>();
  for (const region of [...plan.regions, ...plan.manualRegions]) {
    const entry = map.get(region.category) ?? { count: 0, enabled: 0 };
    entry.count++;
    if (region.enabled) entry.enabled++;
    map.set(region.category, entry);
  }
  return [...map.entries()].map(([category, v]) => ({ category, ...v }));
}

/** Toggle one region, returning a new plan (plans are treated as immutable). */
export function toggleRegion(plan: RedactionPlan, index: number, enabled: boolean): RedactionPlan {
  const regions = plan.regions.map((r, i) => (i === index ? { ...r, enabled } : r));
  return { ...plan, regions };
}

/** Add a region the user drew by hand. */
export function addManualRegion(plan: RedactionPlan, box: BoundingBox): RedactionPlan {
  return {
    ...plan,
    manualRegions: [
      ...plan.manualRegions,
      {
        category: 'person_name',
        boundingBox: box,
        matchedText: '',
        confidence: 1,
        enabled: true,
        reason: 'You covered this area.',
      },
    ],
  };
}

/**
 * Guard used at the upload boundary. Returns the reason upload must be blocked,
 * or `null` when the derivative is safe to send.
 *
 * This is the last line of defence: it runs regardless of which UI path led
 * here, so a bug in the review screen cannot leak an unredacted image.
 */
export function assertSafeForUpload(
  plan: RedactionPlan,
  derivativeExists: boolean,
): string | null {
  if (!derivativeExists) return 'No redacted derivative was produced.';
  const highRisk = plan.regions.filter(
    (r) => r.confidence >= 0.9 && !r.enabled && r.category !== 'broker_identity',
  );
  if (highRisk.length > 0) {
    return `${highRisk.length} high-confidence sensitive region(s) are not covered.`;
  }
  return null;
}
