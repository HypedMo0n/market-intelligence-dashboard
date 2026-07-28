/**
 * Duplicate detection.
 *
 * Screenshots duplicate constantly: the share sheet fires twice, the user
 * re-shares from Photos, an image gets resized by a messaging app. Trace
 * groups probable duplicates and asks — it never deletes automatically,
 * because the "duplicate" may be a genuine second capture seconds apart that
 * records a real change.
 */

import type { DuplicateAssessment, DuplicateSignals, FieldMap } from '../types';
import { clamp01 } from '../normalize/fields';

export interface DuplicateCandidate {
  id: string;
  sha256: string;
  /** 64-bit perceptual hash as a 16-character hex string. */
  perceptualHash: string | null;
  capturedAt: string | null;
  fields: FieldMap;
}

/**
 * Hamming distance between two 64-bit hex perceptual hashes.
 * Returns `null` when either hash is missing or malformed.
 */
export function hammingDistance(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  if (a.length !== b.length) return null;
  if (!/^[0-9a-fA-F]+$/.test(a) || !/^[0-9a-fA-F]+$/.test(b)) return null;

  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    const x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    // Count bits in the 4-bit nibble.
    distance += ((x >> 3) & 1) + ((x >> 2) & 1) + ((x >> 1) & 1) + (x & 1);
  }
  return distance;
}

/**
 * Overlap between two field maps: of the fields where *both* have a value, what
 * fraction agree? Returns 0 when there is nothing to compare, so a pair of
 * empty extractions never looks like a match on field evidence alone.
 */
export function fieldOverlap(a: FieldMap, b: FieldMap): number {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let comparable = 0;
  let agreeing = 0;

  for (const key of keys) {
    const fa = a[key as keyof FieldMap];
    const fb = b[key as keyof FieldMap];
    if (!fa || !fb) continue;
    if (fa.normalizedValue === null || fb.normalizedValue === null) continue;
    comparable++;
    if (valuesEqual(fa.normalizedValue, fb.normalizedValue)) agreeing++;
  }

  if (comparable === 0) return 0;
  return agreeing / comparable;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    // Prices are compared with a relative tolerance so a re-render that shows
    // one extra decimal place still counts as the same value.
    if (a === 0 || b === 0) return a === b;
    return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b)) < 1e-6;
  }
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return a === b;
}

/** Perceptual distance at or below this is visually the same image. */
export const PHASH_IDENTICAL = 4;
/** Below this, images are near-identical (crop, resize, recompression). */
export const PHASH_NEAR = 10;

export function collectSignals(a: DuplicateCandidate, b: DuplicateCandidate): DuplicateSignals {
  return {
    sha256Match: !!a.sha256 && a.sha256 === b.sha256,
    perceptualDistance: hammingDistance(a.perceptualHash, b.perceptualHash),
    fieldOverlap: fieldOverlap(a.fields, b.fields),
    captureTimeDeltaMs:
      a.capturedAt && b.capturedAt
        ? Math.abs(new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime())
        : null,
  };
}

/**
 * Assess whether two screenshots are duplicates.
 *
 * The verdicts mean:
 *   `exact_duplicate`    — byte-identical. Safe to collapse in the UI.
 *   `probable_duplicate` — visually the same and the data agrees. Ask.
 *   `possible_duplicate` — some signals agree. Group, but keep both visible.
 *   `distinct`           — treat as separate captures.
 */
export function assessDuplicate(a: DuplicateCandidate, b: DuplicateCandidate): DuplicateAssessment {
  const signals = collectSignals(a, b);
  const reasons: string[] = [];

  if (signals.sha256Match) {
    return {
      verdict: 'exact_duplicate',
      confidence: 1,
      signals,
      reasons: ['The image files are byte-for-byte identical.'],
    };
  }

  let score = 0;

  if (signals.perceptualDistance !== null) {
    if (signals.perceptualDistance <= PHASH_IDENTICAL) {
      score += 0.6;
      reasons.push('The images look the same (resized or re-saved copy).');
    } else if (signals.perceptualDistance <= PHASH_NEAR) {
      score += 0.35;
      reasons.push('The images look very similar (possible crop or compression).');
    } else if (signals.perceptualDistance > 20) {
      score -= 0.3;
      reasons.push('The images look visually different.');
    }
  }

  if (signals.fieldOverlap >= 0.95) {
    score += 0.3;
    reasons.push('Every field that both screenshots show has the same value.');
  } else if (signals.fieldOverlap >= 0.75) {
    score += 0.15;
    reasons.push('Most extracted values agree.');
  } else if (signals.fieldOverlap > 0 && signals.fieldOverlap < 0.5) {
    score -= 0.25;
    reasons.push('Extracted values disagree, so these record different moments.');
  }

  if (signals.captureTimeDeltaMs !== null) {
    if (signals.captureTimeDeltaMs <= 3000) {
      score += 0.2;
      reasons.push('Captured within three seconds of each other.');
    } else if (signals.captureTimeDeltaMs <= 60000) {
      score += 0.05;
      reasons.push('Captured within a minute of each other.');
    } else if (signals.captureTimeDeltaMs > 30 * 60 * 1000) {
      score -= 0.2;
      reasons.push('Captured more than 30 minutes apart.');
    }
  }

  const confidence = clamp01(score);

  if (confidence >= 0.8) {
    return { verdict: 'probable_duplicate', confidence, signals, reasons };
  }
  if (confidence >= 0.5) {
    return { verdict: 'possible_duplicate', confidence, signals, reasons };
  }
  return {
    verdict: 'distinct',
    confidence,
    signals,
    reasons: reasons.length > 0 ? reasons : ['No duplicate signals matched.'],
  };
}

export interface DuplicateGroup {
  representativeId: string;
  memberIds: string[];
  verdict: DuplicateAssessment['verdict'];
  reasons: string[];
}

/**
 * Group a batch of candidates into duplicate clusters.
 *
 * Uses single-linkage clustering on `probable_duplicate` or stronger only —
 * `possible_duplicate` is reported per-pair but does not merge clusters, so a
 * chain of weak similarities cannot silently collapse a whole session.
 */
export function groupDuplicates(candidates: DuplicateCandidate[]): DuplicateGroup[] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    // Path compression.
    let cur = x;
    while (parent.get(cur) !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (x: string, y: string) => {
    const rx = find(x);
    const ry = find(y);
    if (rx !== ry) parent.set(ry, rx);
  };

  for (const c of candidates) parent.set(c.id, c.id);

  const pairReasons = new Map<string, { verdict: DuplicateAssessment['verdict']; reasons: string[] }>();

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const assessment = assessDuplicate(candidates[i], candidates[j]);
      if (assessment.verdict === 'exact_duplicate' || assessment.verdict === 'probable_duplicate') {
        union(candidates[i].id, candidates[j].id);
        const root = find(candidates[i].id);
        const existing = pairReasons.get(root);
        pairReasons.set(root, {
          verdict:
            existing?.verdict === 'exact_duplicate' || assessment.verdict === 'exact_duplicate'
              ? 'exact_duplicate'
              : 'probable_duplicate',
          reasons: [...new Set([...(existing?.reasons ?? []), ...assessment.reasons])],
        });
      }
    }
  }

  const clusters = new Map<string, string[]>();
  for (const c of candidates) {
    const root = find(c.id);
    clusters.set(root, [...(clusters.get(root) ?? []), c.id]);
  }

  return [...clusters.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([root, memberIds]) => ({
      representativeId: root,
      memberIds,
      verdict: pairReasons.get(root)?.verdict ?? 'probable_duplicate',
      reasons: pairReasons.get(root)?.reasons ?? [],
    }));
}
