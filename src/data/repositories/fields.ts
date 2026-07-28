import type { ExtractedField, FieldKey, FieldMap, VerificationState } from '@core/types';

/**
 * Mapping between database rows and the domain `FieldMap`.
 *
 * Kept in one place and pure so it can be tested directly. The important
 * property: a row with a null `normalized_value` round-trips to a `missing`
 * field with `normalizedValue: null` — it never becomes `0`, `''` or `'unknown'`
 * on the way through.
 */

export interface ExtractedFieldRow {
  screenshot_id: string;
  field_key: string;
  raw_value: string | null;
  normalized_value: unknown;
  confidence: number | string | null;
  verification_state: string;
  extraction_method: string;
  parser_version: string;
  evidence: unknown;
  bounding_box?: unknown;
  conflicting_candidates?: unknown;
}

function toNumber(value: number | string | null): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function rowToField(row: ExtractedFieldRow): ExtractedField {
  const hasValue = row.normalized_value !== null && row.normalized_value !== undefined;

  return {
    key: row.field_key as FieldKey,
    rawValue: hasValue ? row.raw_value : null,
    normalizedValue: hasValue ? row.normalized_value : null,
    confidence: hasValue ? toNumber(row.confidence) : 0,
    evidence: Array.isArray(row.evidence) ? (row.evidence as ExtractedField['evidence']) : [],
    boundingBox: (row.bounding_box as ExtractedField['boundingBox']) ?? undefined,
    verificationState: row.verification_state as VerificationState,
    extractionMethod: row.extraction_method as ExtractedField['extractionMethod'],
    parserVersion: row.parser_version,
    conflictingCandidates:
      (row.conflicting_candidates as ExtractedField['conflictingCandidates']) ?? undefined,
  };
}

export function rowsToFieldMap(rows: ExtractedFieldRow[]): FieldMap {
  const map: FieldMap = {};
  for (const row of rows) {
    map[row.field_key as FieldKey] = rowToField(row);
  }
  return map;
}

export function fieldToRow(
  field: ExtractedField,
  context: { userId: string; screenshotId: string; extractionJobId?: string },
): Record<string, unknown> {
  return {
    user_id: context.userId,
    screenshot_id: context.screenshotId,
    extraction_job_id: context.extractionJobId ?? null,
    field_key: field.key,
    raw_value: field.rawValue,
    normalized_value: field.normalizedValue,
    confidence: field.confidence,
    verification_state: field.verificationState,
    extraction_method: field.extractionMethod,
    parser_version: field.parserVersion,
    evidence: field.evidence,
    bounding_box: field.boundingBox ?? null,
    conflicting_candidates: field.conflictingCandidates ?? null,
  };
}

/**
 * Layer corrections over the original extraction.
 *
 * The original field map is NOT modified. The result is a *view* used for
 * display and matching; both the original and every correction remain
 * separately queryable, which is what makes the timeline honest.
 */
export interface CorrectionRow {
  field_key: string;
  corrected_raw_value: string;
  corrected_normalized_value: unknown;
  marked_missing: boolean;
  created_at: string;
}

export function applyCorrections(original: FieldMap, corrections: CorrectionRow[]): FieldMap {
  const result: FieldMap = { ...original };

  // Newest correction per field wins; earlier ones stay in the timeline.
  const latest = new Map<string, CorrectionRow>();
  for (const correction of [...corrections].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    latest.set(correction.field_key, correction);
  }

  for (const [key, correction] of latest) {
    const fieldKey = key as FieldKey;
    const base = result[fieldKey];

    if (correction.marked_missing) {
      // The user said "this really is not visible". That is a confirmed
      // absence, which is different from an unanswered field.
      result[fieldKey] = {
        key: fieldKey,
        rawValue: null,
        normalizedValue: null,
        confidence: 0,
        evidence: [{ source: 'user', detail: 'You confirmed this is not visible in the screenshot.' }],
        verificationState: 'missing',
        extractionMethod: 'user_input',
        parserVersion: base?.parserVersion ?? 'user',
      };
      continue;
    }

    result[fieldKey] = {
      key: fieldKey,
      rawValue: correction.corrected_raw_value,
      normalizedValue: correction.corrected_normalized_value,
      confidence: 1,
      evidence: [
        ...(base?.evidence ?? []),
        { source: 'user', detail: 'You set this value.' },
      ],
      boundingBox: base?.boundingBox,
      verificationState: 'user_confirmed',
      extractionMethod: 'user_input',
      parserVersion: base?.parserVersion ?? 'user',
    };
  }

  return result;
}
