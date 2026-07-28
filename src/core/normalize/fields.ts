/**
 * Normalizers for the remaining scalar fields, plus helpers for constructing
 * `ExtractedField` records with correct verification state.
 *
 * The single most important rule in this file: a field that was not visible is
 * `missing` with `normalizedValue: null`. It is never `0`, never `'unknown'`,
 * and never inferred from a sibling field.
 */

import type {
  Direction,
  ExtractedField,
  ExtractionMethod,
  FieldEvidence,
  FieldKey,
  NormalizedMoney,
  PositionState,
  VerificationState,
} from '../types';
import { AUTO_ACCEPT_THRESHOLD } from '../confidence/thresholds';
import { parseLocalizedNumber } from './numbers';

const ISO_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'NZD', 'CAD', 'SEK', 'NOK', 'DKK',
  'PLN', 'CZK', 'HUF', 'TRY', 'ZAR', 'MXN', 'SGD', 'HKD', 'CNH', 'CNY', 'THB', 'RUB', 'INR', 'BRL',
]);

const CURRENCY_SYMBOLS: Record<string, string> = {
  $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR',
};

/** Words brokers use for a long/buy position, across the locales we support. */
const LONG_WORDS = ['buy', 'long', 'buy limit', 'buy stop', 'compra', 'achat', 'kauf', 'kaufen'];
const SHORT_WORDS = ['sell', 'short', 'sell limit', 'sell stop', 'venta', 'vente', 'verkauf', 'verkaufen'];

export function normalizeDirection(raw: string | null | undefined): Direction | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (t === '') return null;
  // Match on whole words so `sell` inside `bestseller` cannot flip a direction.
  const words = t.split(/[^a-z]+/).filter(Boolean);
  const joined = words.join(' ');
  if (LONG_WORDS.some((w) => joined === w || words.includes(w))) return 'long';
  if (SHORT_WORDS.some((w) => joined === w || words.includes(w))) return 'short';
  return null;
}

export function normalizePositionState(raw: string | null | undefined): PositionState | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (/\b(open|opened|active|running|offen|abierta)\b/.test(t)) return 'open';
  if (/\b(closed|close|history|historical|geschlossen|cerrada)\b/.test(t)) return 'closed';
  return null;
}

export function normalizeCurrency(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toUpperCase();
  if (ISO_CURRENCIES.has(t)) return t;
  const sym = CURRENCY_SYMBOLS[raw.trim()];
  return sym ?? null;
}

/**
 * Parse a displayed profit/loss value, e.g. `-12.40`, `+1 234,50 USD`, `(85.20)`.
 * Returns `null` when unparseable. Currency stays `null` when not displayed —
 * we do not fall back to the account currency, because that would present an
 * inference as something read from the screen.
 */
export function normalizeMoney(
  raw: string | null | undefined,
  hint?: 'comma' | 'dot',
): NormalizedMoney | null {
  if (!raw) return null;
  const text = raw.trim();
  if (text === '') return null;

  let currency: string | null = null;
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (text.includes(sym)) { currency = code; break; }
  }
  if (!currency) {
    const codeMatch = /\b([A-Z]{3})\b/.exec(text.toUpperCase());
    if (codeMatch && ISO_CURRENCIES.has(codeMatch[1])) currency = codeMatch[1];
  }

  const numeric = text.replace(/[A-Za-z]/g, '').trim();
  const parsed = parseLocalizedNumber(numeric, hint);
  if (!parsed) return null;
  return { amount: parsed.value, currency };
}

/**
 * Parse a position size (lots / units / contracts). Sizes are always positive;
 * a negative reading means we misread the token, so it is rejected.
 */
export function normalizeSize(raw: string | null | undefined, hint?: 'comma' | 'dot'): number | null {
  if (!raw) return null;
  const numeric = raw.replace(/[^\d.,\-\s]/g, '').trim();
  const parsed = parseLocalizedNumber(numeric, hint);
  if (!parsed) return null;
  if (parsed.value <= 0) return null;
  if (parsed.value > 100000) return null; // implausible for a retail screenshot
  return parsed.value;
}

/**
 * Parse a price. Rejects zero and negative values: a price of exactly 0 is
 * never a real quote, it is a failed read.
 */
export function normalizePrice(raw: string | null | undefined, hint?: 'comma' | 'dot'): number | null {
  if (!raw) return null;
  const numeric = raw.replace(/[^\d.,\s]/g, '').trim();
  const parsed = parseLocalizedNumber(numeric, hint);
  if (!parsed) return null;
  if (parsed.value <= 0) return null;
  return parsed.value;
}

// ---------------------------------------------------------------------------
// Field construction
// ---------------------------------------------------------------------------

export interface BuildFieldOptions<T> {
  key: FieldKey;
  rawValue: string | null;
  normalizedValue: T | null;
  confidence: number;
  evidence: FieldEvidence[];
  extractionMethod: ExtractionMethod;
  parserVersion: string;
  boundingBox?: ExtractedField['boundingBox'];
  /** Force a state; otherwise it is derived from the value and method. */
  verificationState?: VerificationState;
}

/**
 * Build an `ExtractedField`, deriving the verification state from the value.
 *
 * Derivation rules, in order:
 *   - no normalized value                   → `missing` (confidence forced to 0)
 *   - user input                            → `user_confirmed`
 *   - derived from other fields             → `inferred`
 *   - read from the image, high confidence  → `verified_visible`
 *   - read from the image, low confidence   → `inferred`
 *
 * That last rule matters: a value read weakly is not something we can claim was
 * "clearly visible". It stays `inferred` so the user is asked about it.
 */
export function buildField<T>(opts: BuildFieldOptions<T>): ExtractedField<T> {
  const hasValue = opts.normalizedValue !== null && opts.normalizedValue !== undefined;
  const confidence = hasValue ? clamp01(opts.confidence) : 0;

  let state: VerificationState;
  if (opts.verificationState) {
    state = opts.verificationState;
  } else if (!hasValue) {
    state = 'missing';
  } else if (opts.extractionMethod === 'user_input') {
    state = 'user_confirmed';
  } else if (opts.extractionMethod === 'derived') {
    state = 'inferred';
  } else {
    state = confidence >= AUTO_ACCEPT_THRESHOLD ? 'verified_visible' : 'inferred';
  }

  return {
    key: opts.key,
    rawValue: hasValue ? opts.rawValue : null,
    normalizedValue: hasValue ? opts.normalizedValue : null,
    confidence,
    evidence: opts.evidence,
    boundingBox: opts.boundingBox,
    verificationState: state,
    extractionMethod: hasValue ? opts.extractionMethod : 'none',
    parserVersion: opts.parserVersion,
  };
}

/** A field that was looked for and genuinely not present on screen. */
export function missingField(key: FieldKey, parserVersion: string, reason: string): ExtractedField<never> {
  return {
    key,
    rawValue: null,
    normalizedValue: null,
    confidence: 0,
    evidence: [{ source: 'derivation', detail: reason }],
    verificationState: 'missing',
    extractionMethod: 'none',
    parserVersion,
  };
}

/**
 * Merge two independent readings of the same field.
 *
 * Agreement raises confidence. Disagreement produces a `conflicting` field that
 * retains BOTH candidates — we never pick a winner silently, because the whole
 * point of the conflict state is to let the user resolve it.
 */
export function mergeFieldCandidates<T>(
  a: ExtractedField<T>,
  b: ExtractedField<T>,
  equals: (x: T, y: T) => boolean = (x, y) => x === y,
): ExtractedField<T> {
  if (a.normalizedValue === null) return b;
  if (b.normalizedValue === null) return a;

  // A user-confirmed value always wins; that is the user's explicit statement.
  if (a.verificationState === 'user_confirmed' && b.verificationState !== 'user_confirmed') return a;
  if (b.verificationState === 'user_confirmed' && a.verificationState !== 'user_confirmed') return b;

  if (equals(a.normalizedValue, b.normalizedValue)) {
    const stronger = a.confidence >= b.confidence ? a : b;
    return {
      ...stronger,
      // Two independent agreeing reads: raise confidence, but never to a
      // certainty we have not earned.
      confidence: clamp01(Math.max(a.confidence, b.confidence) + 0.1),
      evidence: [...a.evidence, ...b.evidence],
    };
  }

  const primary = a.confidence >= b.confidence ? a : b;
  const secondary = a.confidence >= b.confidence ? b : a;
  return {
    ...primary,
    verificationState: 'conflicting',
    // Conflicting readings cannot be more confident than a single clean read.
    confidence: Math.min(primary.confidence, 0.5),
    evidence: [...a.evidence, ...b.evidence],
    conflictingCandidates: [
      { rawValue: primary.rawValue ?? '', normalizedValue: primary.normalizedValue, confidence: primary.confidence },
      { rawValue: secondary.rawValue ?? '', normalizedValue: secondary.normalizedValue, confidence: secondary.confidence },
    ],
  };
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}
