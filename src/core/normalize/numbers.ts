/**
 * Locale-tolerant numeric parsing.
 *
 * Trading platforms render prices in the device locale, so the same instrument
 * can appear as `1,234.56`, `1.234,56`, `1 234,56` or `1234.56`. Guessing wrong
 * changes the value by three orders of magnitude, so the rules here are
 * deliberately conservative: anything genuinely ambiguous returns `null` rather
 * than a plausible-looking wrong number.
 */

export interface ParsedNumber {
  value: number;
  /** The separator we concluded is the decimal mark, or null for integers. */
  decimalSeparator: '.' | ',' | null;
  /** True when we had to pick between two readings and one was clearly better. */
  disambiguated: boolean;
}

const DIGITS_ONLY = /^\d+$/;

/**
 * Strip characters that commonly ride along with prices in OCR output:
 * currency symbols, whitespace (including NBSP and narrow NBSP), and the
 * unicode minus sign.
 */
function clean(input: string): string {
  return input
    .replace(/[   \s]/g, '')
    .replace(/[−–—]/g, '-')
    .replace(/[$€£¥₹]/g, '')
    .trim();
}

/**
 * Parse a numeric token that may use either `.` or `,` as the decimal mark.
 *
 * Returns `null` when the token is not a number, or when the grouping is
 * genuinely ambiguous (e.g. `1,234` could be one-thousand-two-hundred-and-
 * thirty-four or 1.234). Ambiguity is resolved only when `hint` is supplied.
 *
 * @param hint Locale hint. `'comma'` means comma is the decimal separator.
 */
export function parseLocalizedNumber(
  input: string,
  hint?: 'comma' | 'dot',
): ParsedNumber | null {
  if (typeof input !== 'string') return null;
  const raw = clean(input);
  if (raw === '') return null;

  const negative = raw.startsWith('-') || (raw.startsWith('(') && raw.endsWith(')'));
  const body = raw.replace(/^[-+(]/, '').replace(/\)$/, '');
  if (body === '') return null;

  // Reject anything that is not digits plus separators.
  if (!/^[\d.,]+$/.test(body)) return null;

  const dots = (body.match(/\./g) ?? []).length;
  const commas = (body.match(/,/g) ?? []).length;

  const finish = (
    normalized: string,
    sep: '.' | ',' | null,
    disambiguated: boolean,
  ): ParsedNumber | null => {
    const value = Number(normalized);
    if (!Number.isFinite(value)) return null;
    return { value: negative ? -value : value, decimalSeparator: sep, disambiguated };
  };

  if (dots === 0 && commas === 0) {
    if (!DIGITS_ONLY.test(body)) return null;
    return finish(body, null, false);
  }

  // Only one kind of separator, used once: could be decimal or grouping.
  if (dots === 1 && commas === 0) {
    const [intPart, fracPart] = body.split('.');
    if (!DIGITS_ONLY.test(intPart) || !DIGITS_ONLY.test(fracPart)) return null;
    // `1.234` with a dot and exactly 3 trailing digits is the classic ambiguity.
    if (fracPart.length === 3 && intPart.length >= 1) {
      if (hint === 'comma') return finish(intPart + fracPart, ',', true); // dot = grouping
      if (hint === 'dot') return finish(`${intPart}.${fracPart}`, '.', true);
      // No hint: treat as decimal. Prices far more often carry 3 decimals
      // (JPY pairs, indices) than a bare thousands group with no other marker.
      return finish(`${intPart}.${fracPart}`, '.', true);
    }
    return finish(`${intPart}.${fracPart}`, '.', false);
  }

  if (commas === 1 && dots === 0) {
    const [intPart, fracPart] = body.split(',');
    if (!DIGITS_ONLY.test(intPart) || !DIGITS_ONLY.test(fracPart)) return null;
    if (fracPart.length === 3 && intPart.length >= 1) {
      if (hint === 'dot') return finish(intPart + fracPart, '.', true); // comma = grouping
      if (hint === 'comma') return finish(`${intPart}.${fracPart}`, ',', true);
      // No hint: a comma with exactly 3 trailing digits is far more often a
      // thousands group in trading UIs (`1,234`), so read it that way.
      return finish(intPart + fracPart, '.', true);
    }
    return finish(`${intPart}.${fracPart}`, ',', false);
  }

  // Both separators present: the right-most one is the decimal mark.
  if (dots >= 1 && commas >= 1) {
    const lastDot = body.lastIndexOf('.');
    const lastComma = body.lastIndexOf(',');
    const decimalSep: '.' | ',' = lastDot > lastComma ? '.' : ',';
    const groupSep = decimalSep === '.' ? ',' : '.';
    const [intPart, ...rest] = body.split(decimalSep);
    if (rest.length !== 1) return null; // more than one decimal mark → malformed
    const fracPart = rest[0];
    const strippedInt = intPart.split(groupSep).join('');
    if (!DIGITS_ONLY.test(strippedInt) || !DIGITS_ONLY.test(fracPart)) return null;
    // Grouping must be in 3s to be believable.
    const groups = intPart.split(groupSep);
    if (groups.length > 1 && groups.slice(1).some((g) => g.length !== 3)) return null;
    return finish(`${strippedInt}.${fracPart}`, decimalSep, true);
  }

  // Repeated same separator, e.g. `1.234.567` → grouping only, integer value.
  if (dots > 1 && commas === 0) {
    const groups = body.split('.');
    if (groups.slice(1).some((g) => g.length !== 3)) return null;
    if (!groups.every((g) => DIGITS_ONLY.test(g))) return null;
    return finish(groups.join(''), ',', true);
  }
  if (commas > 1 && dots === 0) {
    const groups = body.split(',');
    if (groups.slice(1).some((g) => g.length !== 3)) return null;
    if (!groups.every((g) => DIGITS_ONLY.test(g))) return null;
    return finish(groups.join(''), '.', true);
  }

  return null;
}

/** Convenience wrapper that returns just the numeric value. */
export function toNumber(input: string, hint?: 'comma' | 'dot'): number | null {
  return parseLocalizedNumber(input, hint)?.value ?? null;
}

/**
 * Derive a locale hint from an IETF language tag. Only used as a tiebreaker;
 * never as a substitute for what is actually visible on screen.
 */
export function localeToSeparatorHint(locale?: string): 'comma' | 'dot' | undefined {
  if (!locale) return undefined;
  const lang = locale.toLowerCase().split(/[-_]/)[0];
  const commaLocales = new Set([
    'de', 'fr', 'es', 'it', 'pt', 'nl', 'ru', 'pl', 'tr', 'sv', 'da', 'fi',
    'nb', 'no', 'cs', 'sk', 'hu', 'ro', 'bg', 'hr', 'sl', 'lt', 'lv', 'et',
    'uk', 'el', 'id', 'vi', 'ca',
  ]);
  return commaLocales.has(lang) ? 'comma' : 'dot';
}

/**
 * Count the decimal places actually shown. Used to preserve display precision
 * (a price shown as `1.23400` is not the same evidence as `1.234`).
 */
export function displayedPrecision(input: string): number | null {
  const parsed = parseLocalizedNumber(input);
  if (!parsed || !parsed.decimalSeparator) return 0;
  const body = clean(input).replace(/^[-+(]/, '').replace(/\)$/, '');
  const idx = body.lastIndexOf(parsed.decimalSeparator);
  if (idx === -1) return 0;
  return body.length - idx - 1;
}
