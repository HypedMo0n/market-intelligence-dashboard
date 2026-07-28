/**
 * Timestamp normalization and timezone conversion.
 *
 * Screenshots carry times in the broker's server timezone, the device's local
 * timezone, or no timezone at all. Trace stores UTC instants plus the original
 * text, and records explicitly when a zone had to be assumed — an assumed zone
 * downgrades a field to `inferred`, it never silently becomes fact.
 *
 * Implemented with `Intl` only (no date library) so the domain layer stays
 * dependency-free and runs identically in Node, Hermes and Edge runtimes.
 */

export interface NormalizedTimestamp {
  /** UTC instant, ISO-8601 with `Z`. */
  iso: string;
  epochMs: number;
  /** True when no zone was visible and `assumedTimezone` was applied. */
  zoneAssumed: boolean;
  assumedTimezone?: string;
}

/** Offset of `timeZone` from UTC, in minutes, at instant `date`. */
export function timezoneOffsetMinutes(timeZone: string, date: Date): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  // `hour` can format as 24 for midnight under hourCycle h23/h24 edge cases.
  const hour = get('hour') % 24;
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** True when the IANA zone id is usable in this runtime. */
export function isValidTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Interpret wall-clock components as a time in `timeZone` and return the UTC
 * instant. Handles DST by solving the offset twice, which converges for every
 * real zone transition.
 */
export function zonedWallClockToUtc(
  parts: { year: number; month: number; day: number; hour: number; minute: number; second?: number },
  timeZone: string,
): Date {
  const naive = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second ?? 0);
  const firstOffset = timezoneOffsetMinutes(timeZone, new Date(naive));
  const firstGuess = new Date(naive - firstOffset * 60000);
  const secondOffset = timezoneOffsetMinutes(timeZone, firstGuess);
  if (secondOffset === firstOffset) return firstGuess;
  return new Date(naive - secondOffset * 60000);
}

/** Format a UTC instant as wall-clock parts in `timeZone`. */
export function utcToZonedParts(date: Date, timeZone: string) {
  const dtf = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

const MONTHS: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

/**
 * Parse a timestamp string seen in a screenshot.
 *
 * Supported shapes (the ones MetaTrader and TradingView actually render):
 *   `2024.05.17 14:32`      MetaTrader
 *   `2024.05.17 14:32:05`   MetaTrader with seconds
 *   `2024-05-17 14:32`      ISO-ish
 *   `2024-05-17T14:32:05Z`  full ISO
 *   `17 May 2024 14:32`     TradingView long form
 *   `May 17, 14:32`         TradingView short form (year inferred)
 *
 * @param referenceNow Used only to infer a missing year. Defaults to now.
 */
export function parseScreenshotTimestamp(
  raw: string | null | undefined,
  timeZone: string,
  referenceNow: Date = new Date(),
): NormalizedTimestamp | null {
  if (!raw) return null;
  const text = raw.trim();
  if (text === '') return null;
  const zone = isValidTimezone(timeZone) ? timeZone : 'UTC';

  // Full ISO with explicit zone — no assumption needed.
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?\s*(Z|[+-]\d{2}:?\d{2})$/.exec(text);
  if (isoMatch) {
    const d = new Date(text.replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return null;
    return { iso: d.toISOString(), epochMs: d.getTime(), zoneAssumed: false };
  }

  const build = (y: number, mo: number, d: number, h: number, mi: number, s = 0): NormalizedTimestamp | null => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
    const utc = zonedWallClockToUtc({ year: y, month: mo, day: d, hour: h, minute: mi, second: s }, zone);
    if (Number.isNaN(utc.getTime())) return null;
    return { iso: utc.toISOString(), epochMs: utc.getTime(), zoneAssumed: true, assumedTimezone: zone };
  };

  // `2024.05.17 14:32[:05]` or `2024-05-17 14:32[:05]` or `2024/05/17 ...`
  const numeric = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (numeric) {
    const [, y, mo, d, h, mi, s] = numeric;
    return build(+y, +mo, +d, +h, +mi, s ? +s : 0);
  }

  // `17.05.2024 14:32` (day-first, European brokers)
  const dayFirst = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (dayFirst) {
    const [, d, mo, y, h, mi, s] = dayFirst;
    return build(+y, +mo, +d, +h, +mi, s ? +s : 0);
  }

  // `17 May 2024 14:32` / `17 May 2024, 14:32`
  const longForm = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (longForm) {
    const [, d, monName, y, h, mi, s] = longForm;
    const mo = MONTHS[monName.slice(0, 3).toUpperCase()];
    if (!mo) return null;
    return build(+y, mo, +d, +h, +mi, s ? +s : 0);
  }

  // `May 17, 14:32` — year not shown. Infer the most recent matching year.
  const shortForm = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{1,2}):(\d{2})$/.exec(text);
  if (shortForm) {
    const [, monName, d, h, mi] = shortForm;
    const mo = MONTHS[monName.slice(0, 3).toUpperCase()];
    if (!mo) return null;
    const refParts = utcToZonedParts(referenceNow, zone);
    let year = refParts.year;
    const candidate = build(year, mo, +d, +h, +mi);
    // A date more than a day in the future almost certainly belongs to last year.
    if (candidate && candidate.epochMs > referenceNow.getTime() + 24 * 3600 * 1000) {
      year -= 1;
      return build(year, mo, +d, +h, +mi);
    }
    return candidate;
  }

  return null;
}

/** Absolute distance between two ISO instants, in milliseconds. */
export function timeDeltaMs(a: string, b: string): number {
  return Math.abs(new Date(a).getTime() - new Date(b).getTime());
}

/** Start of the ISO week (Monday 00:00) containing `date`, in `timeZone`. */
export function startOfIsoWeek(date: Date, timeZone: string): Date {
  const zone = isValidTimezone(timeZone) ? timeZone : 'UTC';
  const parts = utcToZonedParts(date, zone);
  const dow = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(); // 0=Sun
  const daysSinceMonday = (dow + 6) % 7;
  const midnight = zonedWallClockToUtc(
    { year: parts.year, month: parts.month, day: parts.day, hour: 0, minute: 0, second: 0 },
    zone,
  );
  return new Date(midnight.getTime() - daysSinceMonday * 24 * 3600 * 1000);
}
