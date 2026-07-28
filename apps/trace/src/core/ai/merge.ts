/**
 * Merging AI candidates into the deterministic result.
 *
 * Rules, in order of precedence:
 *   1. A user-confirmed field is never touched.
 *   2. A deterministic field at or above the auto-accept threshold is never
 *      replaced — the parser saw a labelled value, the model saw pixels.
 *   3. A model candidate may FILL a missing field, entering as `inferred`.
 *   4. A model candidate that disagrees with a lower-confidence deterministic
 *      value produces a `conflicting` field, not a silent overwrite.
 *   5. The model may never introduce a field the deterministic parser marked
 *      missing *for a structural reason* (e.g. "TradingView charts have no
 *      broker size"), because that field is not on the screen at all.
 */

import { AUTO_ACCEPT_THRESHOLD } from '../confidence';
import { buildField, mergeFieldCandidates, normalizeMoney, normalizePrice, normalizeSize, normalizeDirection, normalizePositionState, normalizeCurrency } from '../normalize/fields';
import { normalizeInstrument } from '../normalize/instrument';
import { normalizeTimeframe } from '../normalize/timeframe';
import { parseScreenshotTimestamp } from '../normalize/time';
import type { ExtractedField, FieldKey, FieldMap, Platform } from '../types';
import type { AiCandidateField, AiFieldExtraction } from './schema';

/**
 * Fields a platform structurally cannot show. The model is not allowed to
 * "find" these, because finding them means it hallucinated.
 */
const STRUCTURALLY_ABSENT: Partial<Record<Platform, FieldKey[]>> = {
  tradingview: ['size', 'displayed_pl', 'position_state', 'account_currency', 'broker_label'],
};

function normalizeCandidate(
  candidate: AiCandidateField,
  timezone: string,
  locale?: string,
): unknown | null {
  const raw = candidate.rawValue;
  if (raw === null) return null;
  const hint = locale?.startsWith('de') || locale?.startsWith('fr') ? ('comma' as const) : undefined;

  switch (candidate.key) {
    case 'instrument': return normalizeInstrument(raw)?.symbol ?? null;
    case 'timeframe': return normalizeTimeframe(raw)?.label ?? null;
    case 'direction': return normalizeDirection(raw);
    case 'position_state': return normalizePositionState(raw);
    case 'account_currency': return normalizeCurrency(raw);
    case 'entry_value':
    case 'current_price':
    case 'target_price':
    case 'stop_price': return normalizePrice(raw, hint);
    case 'size': return normalizeSize(raw, hint);
    case 'displayed_pl': return normalizeMoney(raw, hint);
    case 'screenshot_timestamp': return parseScreenshotTimestamp(raw, timezone)?.iso ?? null;
    case 'platform':
    case 'broker_label': return raw;
    default: return null;
  }
}

export interface MergeOptions {
  platform: Platform;
  timezone: string;
  locale?: string;
  parserVersion: string;
}

export interface MergeOutcome {
  fields: FieldMap;
  /** Fields the model filled that were previously missing. */
  filledKeys: FieldKey[];
  /** Fields where the model disagreed with the parser. */
  conflictedKeys: FieldKey[];
  /** Candidates rejected, with the reason — surfaced in the debug view. */
  rejected: { key: FieldKey; reason: string }[];
}

/**
 * Merge validated AI candidates into deterministic fields.
 * Pure: returns a new field map and never mutates the input.
 */
export function mergeAiCandidates(
  deterministic: FieldMap,
  ai: AiFieldExtraction,
  options: MergeOptions,
): MergeOutcome {
  const fields: FieldMap = { ...deterministic };
  const filledKeys: FieldKey[] = [];
  const conflictedKeys: FieldKey[] = [];
  const rejected: { key: FieldKey; reason: string }[] = [];

  const absent = new Set(STRUCTURALLY_ABSENT[options.platform] ?? []);

  for (const candidate of ai.fields) {
    const existing = fields[candidate.key];

    if (absent.has(candidate.key)) {
      rejected.push({
        key: candidate.key,
        reason: `${options.platform} screens do not display this field.`,
      });
      continue;
    }

    if (existing?.verificationState === 'user_confirmed') {
      rejected.push({ key: candidate.key, reason: 'You already confirmed this value.' });
      continue;
    }

    if (existing && existing.normalizedValue !== null && existing.confidence >= AUTO_ACCEPT_THRESHOLD) {
      rejected.push({ key: candidate.key, reason: 'The on-device parser already read this reliably.' });
      continue;
    }

    const normalized = normalizeCandidate(candidate, options.timezone, options.locale);
    if (normalized === null) {
      rejected.push({ key: candidate.key, reason: 'The suggested value could not be normalized.' });
      continue;
    }

    const aiField: ExtractedField = buildField({
      key: candidate.key,
      rawValue: candidate.rawValue,
      normalizedValue: normalized,
      // AI output is capped below auto-accept, so it always gets confirmed.
      confidence: Math.min(candidate.confidence * 0.75, AUTO_ACCEPT_THRESHOLD - 0.02),
      evidence: [{ source: 'ai_candidate', detail: candidate.evidence }],
      boundingBox: candidate.boundingBox,
      extractionMethod: 'ai_fallback',
      parserVersion: options.parserVersion,
      // Never `verified_visible` — the model did not read a labelled field.
      verificationState: 'inferred',
    });

    if (!existing || existing.normalizedValue === null) {
      fields[candidate.key] = aiField;
      filledKeys.push(candidate.key);
      continue;
    }

    const merged = mergeFieldCandidates(existing, aiField);
    fields[candidate.key] = merged;
    if (merged.verificationState === 'conflicting') conflictedKeys.push(candidate.key);
  }

  // Fields the model explicitly could not see stay missing — and we record that
  // the model looked, which is useful evidence in itself.
  for (const key of ai.notVisible) {
    const existing = fields[key];
    if (existing && existing.normalizedValue === null) {
      fields[key] = {
        ...existing,
        evidence: [...existing.evidence, { source: 'ai_candidate', detail: 'The image assist also could not see this field.' }],
      };
    }
  }

  return { fields, filledKeys, conflictedKeys, rejected };
}
