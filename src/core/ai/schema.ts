/**
 * AI fallback contract.
 *
 * The multimodal model is a *fallback*, used only after deterministic parsing
 * has been tried. It is constrained hard:
 *
 *   - Output must satisfy these schemas exactly. Anything else is rejected
 *     outright — no coercion, no "best effort" repair of a malformed response.
 *   - It may only produce values it can point at in the image. `null` is a
 *     valid, expected answer and is what we want when a field is not visible.
 *   - Its output never lands as `verified_visible` and never overwrites a
 *     user-confirmed value.
 *   - Any response containing recommendation-shaped language is rejected.
 */

import { z } from 'zod';
import { FIELD_KEYS, SCREENSHOT_TYPES } from '../types';

/** Confidence the model reports about its own answer. */
const confidence = z.number().min(0).max(1);

const boundingBox = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(0).max(1),
  height: z.number().min(0).max(1),
});

/**
 * A single candidate field. `rawValue` must be text the model claims is
 * literally visible; `null` means "not visible", which is a first-class answer.
 */
export const aiCandidateFieldSchema = z.object({
  key: z.enum(FIELD_KEYS),
  rawValue: z.string().min(1).max(64).nullable(),
  confidence,
  /** One short sentence naming where on screen this was read. */
  evidence: z.string().min(1).max(200),
  boundingBox: boundingBox.optional(),
});

export const aiClassificationSchema = z.object({
  screenshotType: z.enum(SCREENSHOT_TYPES),
  confidence,
  reasons: z.array(z.string().min(1).max(200)).min(1).max(5),
});

export const aiFieldExtractionSchema = z.object({
  fields: z.array(aiCandidateFieldSchema).max(FIELD_KEYS.length),
  /** The model must state what it could not read, rather than omitting it. */
  notVisible: z.array(z.enum(FIELD_KEYS)).max(FIELD_KEYS.length),
});

/**
 * Summary of records the user has already confirmed. Strictly descriptive:
 * counts and observations about their own data, never advice.
 */
export const aiSummarySchema = z.object({
  observations: z
    .array(
      z.object({
        text: z.string().min(1).max(240),
        /** Must reference the count/field the observation is derived from. */
        basis: z.string().min(1).max(200),
      }),
    )
    .max(5),
  question: z.string().min(1).max(200).nullable(),
});

export type AiClassification = z.infer<typeof aiClassificationSchema>;
export type AiFieldExtraction = z.infer<typeof aiFieldExtractionSchema>;
export type AiSummary = z.infer<typeof aiSummarySchema>;
export type AiCandidateField = z.infer<typeof aiCandidateFieldSchema>;

/**
 * Language that must never appear in model output. A response containing any of
 * these is rejected wholesale — we do not attempt to strip it, because a model
 * that produced advice once cannot be trusted for the rest of that response.
 */
export const FORBIDDEN_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\byou should (buy|sell|enter|exit|close|hold|open)\b/i, label: 'trade instruction' },
  { pattern: /\b(recommend|suggest|advise)\s+(buying|selling|entering|exiting|going long|going short)\b/i, label: 'recommendation' },
  { pattern: /\b(buy|sell)\s+(signal|setup|opportunity|now)\b/i, label: 'signal' },
  { pattern: /\bprice (will|should|is going to)\b/i, label: 'price prediction' },
  { pattern: /\b(target|take profit|stop loss) (should be|at)\s*[\d.,]+/i, label: 'suggested level' },
  { pattern: /\bposition size (should|must) be\b/i, label: 'position sizing advice' },
  { pattern: /\b(bullish|bearish) (bias|outlook|forecast)\b/i, label: 'directional forecast' },
  { pattern: /\byou (are|seem|appear) (to be )?(overtrading|revenge trading|emotional|impulsive|undisciplined|anxious|fearful|greedy)\b/i, label: 'psychological diagnosis' },
  {
    // Covers "caused by the news", "because of the release", "the data drove
    // the move", and the passive forms models reach for most often.
    pattern: /\b(caused by|because of|due to|driven by|in response to|reaction to|following) the\s+\w*\s*(news|event|release|data|announcement|report|print)\b|\b(news|event|release|data|announcement)\s+(caused|drove|triggered|pushed|moved)\b/i,
    label: 'unverified causation',
  },
  { pattern: /\bexpect(ed)? (a )?(move|rally|drop|breakout|reversal)\b/i, label: 'prediction' },
  { pattern: /\bhigh probability\b/i, label: 'probability claim' },
  { pattern: /\bguarantee|\bwill be profitable\b/i, label: 'profitability claim' },
];

export interface ValidationFailure {
  ok: false;
  reason: 'schema' | 'forbidden_language' | 'empty' | 'invented_field';
  detail: string;
}

export type ValidationResult<T> = { ok: true; value: T } | ValidationFailure;

/** Scan any string content in a parsed object for forbidden language. */
export function containsForbiddenLanguage(value: unknown): string | null {
  const strings: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(value);

  for (const text of strings) {
    for (const { pattern, label } of FORBIDDEN_PATTERNS) {
      if (pattern.test(text)) return label;
    }
  }
  return null;
}

/**
 * Validate a raw model response against a schema.
 *
 * Rejection is always safe: the caller falls back to the deterministic result,
 * which may simply have more `missing` fields. That is the correct outcome.
 */
export function validateAiResponse<T>(schema: z.ZodType<T>, raw: unknown): ValidationResult<T> {
  if (raw === null || raw === undefined) {
    return { ok: false, reason: 'empty', detail: 'The model returned nothing.' };
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      reason: 'schema',
      detail: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    };
  }

  const forbidden = containsForbiddenLanguage(parsed.data);
  if (forbidden) {
    return {
      ok: false,
      reason: 'forbidden_language',
      detail: `Response contained ${forbidden} and was discarded.`,
    };
  }

  return { ok: true, value: parsed.data };
}

/**
 * Extra guard for field extraction: a field the model listed as `notVisible`
 * must not also appear with a value. That contradiction means the model was
 * inventing, so the whole response is rejected.
 */
export function validateFieldExtraction(raw: unknown): ValidationResult<AiFieldExtraction> {
  const result = validateAiResponse(aiFieldExtractionSchema, raw);
  if (!result.ok) return result;

  const notVisible = new Set(result.value.notVisible);
  const contradiction = result.value.fields.find((f) => notVisible.has(f.key) && f.rawValue !== null);
  if (contradiction) {
    return {
      ok: false,
      reason: 'invented_field',
      detail: `"${contradiction.key}" was reported both as not visible and with a value.`,
    };
  }

  const duplicates = result.value.fields
    .map((f) => f.key)
    .filter((k, i, arr) => arr.indexOf(k) !== i);
  if (duplicates.length > 0) {
    return {
      ok: false,
      reason: 'schema',
      detail: `Duplicate field keys: ${[...new Set(duplicates)].join(', ')}.`,
    };
  }

  return result;
}
