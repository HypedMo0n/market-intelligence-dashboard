/**
 * Chart timeframe normalization.
 *
 * MetaTrader shows `M15`, `H4`, `D1`. TradingView shows `15`, `15m`, `4h`, `1D`,
 * `1W`. Both are normalized to a MetaTrader-style label plus a minute count so
 * they can be compared numerically.
 */

import type { NormalizedTimeframe } from '../types';

const MINUTE = 1;
const HOUR = 60;
const DAY = 60 * 24;
const WEEK = DAY * 7;
const MONTH = DAY * 30;

const CANONICAL: { label: string; minutes: number }[] = [
  { label: 'M1', minutes: 1 * MINUTE },
  { label: 'M2', minutes: 2 * MINUTE },
  { label: 'M3', minutes: 3 * MINUTE },
  { label: 'M4', minutes: 4 * MINUTE },
  { label: 'M5', minutes: 5 * MINUTE },
  { label: 'M6', minutes: 6 * MINUTE },
  { label: 'M10', minutes: 10 * MINUTE },
  { label: 'M12', minutes: 12 * MINUTE },
  { label: 'M15', minutes: 15 * MINUTE },
  { label: 'M20', minutes: 20 * MINUTE },
  { label: 'M30', minutes: 30 * MINUTE },
  { label: 'H1', minutes: 1 * HOUR },
  { label: 'H2', minutes: 2 * HOUR },
  { label: 'H3', minutes: 3 * HOUR },
  { label: 'H4', minutes: 4 * HOUR },
  { label: 'H6', minutes: 6 * HOUR },
  { label: 'H8', minutes: 8 * HOUR },
  { label: 'H12', minutes: 12 * HOUR },
  { label: 'D1', minutes: DAY },
  { label: 'W1', minutes: WEEK },
  { label: 'MN1', minutes: MONTH },
];

const BY_MINUTES = new Map(CANONICAL.map((c) => [c.minutes, c]));

function fromMinutes(minutes: number): NormalizedTimeframe | null {
  const exact = BY_MINUTES.get(minutes);
  if (exact) return { ...exact };
  if (minutes <= 0) return null;
  // Non-standard but valid (e.g. TradingView custom `7m`). Keep it rather than
  // rounding to a neighbour, which would misrepresent what was on screen.
  if (minutes < HOUR) return { label: `M${minutes}`, minutes };
  if (minutes % DAY === 0) return { label: `D${minutes / DAY}`, minutes };
  if (minutes % HOUR === 0) return { label: `H${minutes / HOUR}`, minutes };
  return { label: `M${minutes}`, minutes };
}

/**
 * Parse a timeframe token. Returns `null` for anything unrecognised so the
 * field is recorded as missing rather than guessed.
 */
export function normalizeTimeframe(raw: string | null | undefined): NormalizedTimeframe | null {
  if (!raw) return null;
  const t = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (t === '') return null;

  // MetaTrader style: M15, H4, D1, W1, MN1 / MN.
  const mtMatch = /^(MN|M|H|D|W)(\d*)$/.exec(t);
  if (mtMatch) {
    const [, unit, numStr] = mtMatch;
    const n = numStr === '' ? 1 : Number(numStr);
    if (!Number.isFinite(n) || n <= 0) return null;
    switch (unit) {
      case 'M': return fromMinutes(n * MINUTE);
      case 'H': return fromMinutes(n * HOUR);
      case 'D': return fromMinutes(n * DAY);
      case 'W': return fromMinutes(n * WEEK);
      case 'MN': return { label: n === 1 ? 'MN1' : `MN${n}`, minutes: n * MONTH };
      default: return null;
    }
  }

  // TradingView style: `15`, `15m`, `4h`, `1D`, `1W`, `1M`, `240`.
  const tvMatch = /^(\d+)(S|M|H|D|W|MO)?$/.exec(t);
  if (tvMatch) {
    const [, numStr, unit] = tvMatch;
    const n = Number(numStr);
    if (!Number.isFinite(n) || n <= 0) return null;
    switch (unit) {
      case undefined:
      case '': return fromMinutes(n); // bare number is minutes on TradingView
      case 'S': return null;          // sub-minute is not a Trace timeframe
      case 'M': return fromMinutes(n * MINUTE);
      case 'H': return fromMinutes(n * HOUR);
      case 'D': return fromMinutes(n * DAY);
      case 'W': return fromMinutes(n * WEEK);
      case 'MO': return { label: n === 1 ? 'MN1' : `MN${n}`, minutes: n * MONTH };
      default: return null;
    }
  }

  // Spelled-out forms occasionally appear in TradingView headers.
  const words: Record<string, number> = {
    '1MINUTE': 1, '5MINUTES': 5, '15MINUTES': 15, '30MINUTES': 30,
    '1HOUR': HOUR, '4HOURS': 4 * HOUR, '1DAY': DAY, '1WEEK': WEEK, '1MONTH': MONTH,
    DAILY: DAY, WEEKLY: WEEK, MONTHLY: MONTH, HOURLY: HOUR,
  };
  const w = words[t];
  if (w) return fromMinutes(w);

  return null;
}

/** True when two timeframes are the same chart resolution. */
export function isSameTimeframe(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeTimeframe(a);
  const nb = normalizeTimeframe(b);
  if (!na || !nb) return false;
  return na.minutes === nb.minutes;
}
