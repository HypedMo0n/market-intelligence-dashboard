/**
 * Instrument symbol normalization.
 *
 * Brokers decorate symbols heavily (`EURUSD.pro`, `EURUSD_i`, `EURUSDm`,
 * `#EURUSD`, `FX:EURUSD`). Session matching compares normalized symbols, so a
 * missed normalization silently prevents legitimate grouping, and an
 * over-eager one causes a false merge — which is the worse failure. Suffix
 * stripping is therefore limited to a known list of broker decorations.
 */

import type { NormalizedInstrument } from '../types';

const FX_MAJORS = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'NZD', 'CAD'] as const;
const FX_MINORS = ['SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'HUF', 'TRY', 'ZAR', 'MXN', 'SGD', 'HKD', 'CNH', 'THB', 'RUB'] as const;
const CURRENCIES = new Set<string>([...FX_MAJORS, ...FX_MINORS]);

const METALS: Record<string, { base: string; quote: string }> = {
  XAUUSD: { base: 'XAU', quote: 'USD' },
  XAGUSD: { base: 'XAG', quote: 'USD' },
  XPTUSD: { base: 'XPT', quote: 'USD' },
  XPDUSD: { base: 'XPD', quote: 'USD' },
  GOLD: { base: 'XAU', quote: 'USD' },
  SILVER: { base: 'XAG', quote: 'USD' },
};

const CRYPTO_BASES = new Set(['BTC', 'ETH', 'XRP', 'LTC', 'SOL', 'ADA', 'DOGE', 'BNB', 'XBT']);

const INDEX_ALIASES: Record<string, string> = {
  US30: 'US30', DJI: 'US30', DOW: 'US30', WALLSTREET30: 'US30', DJ30: 'US30',
  NAS100: 'NAS100', NDX: 'NAS100', USTEC: 'NAS100', US100: 'NAS100', NASDAQ100: 'NAS100',
  SPX500: 'SPX500', SPX: 'SPX500', US500: 'SPX500', SP500: 'SPX500', ES: 'SPX500',
  GER40: 'GER40', DAX: 'GER40', DE40: 'GER40', GER30: 'GER40',
  UK100: 'UK100', FTSE: 'UK100', FTSE100: 'UK100',
  JP225: 'JP225', NIKKEI: 'JP225', NI225: 'JP225',
  AUS200: 'AUS200', HK50: 'HK50', FRA40: 'FRA40', CAC40: 'FRA40', EU50: 'EU50',
};

const COMMODITIES: Record<string, string> = {
  USOIL: 'USOIL', WTI: 'USOIL', CL: 'USOIL', CRUDE: 'USOIL', WTICOUSD: 'USOIL',
  UKOIL: 'UKOIL', BRENT: 'UKOIL', BCOUSD: 'UKOIL',
  NATGAS: 'NATGAS', NGAS: 'NATGAS', XNGUSD: 'NATGAS',
};

/**
 * Broker suffixes/prefixes that carry no instrument meaning. Ordered longest
 * first so `.pro` is removed before `.p`.
 */
const DECORATIONS = [
  '.pro', '.raw', '.ecn', '.stp', '.cent', '.micro', '.mini', '.spot', '.cash',
  '.a', '.b', '.c', '.e', '.i', '.m', '.p', '.r', '.s', '.z', '.x', '.f',
  '_pro', '_raw', '_ecn', '_i', '_m', '_c', '_r', '_x',
  '-pro', '-raw', '-ecn', '-i', '-m', '-c', '-r', '-x',
  'micro', 'cent',
];

/** Exchange prefixes used by TradingView, e.g. `OANDA:EURUSD`. */
const EXCHANGE_PREFIX = /^[A-Z0-9_]{2,12}:/;

function stripDecorations(symbol: string): string {
  let out = symbol;
  // Exchange prefix (TradingView style).
  out = out.replace(EXCHANGE_PREFIX, '');
  // Leading markers.
  out = out.replace(/^[#$@.]+/, '');

  let changed = true;
  while (changed) {
    changed = false;
    const lower = out.toLowerCase();
    for (const dec of DECORATIONS) {
      if (lower.endsWith(dec) && out.length - dec.length >= 3) {
        out = out.slice(0, out.length - dec.length);
        changed = true;
        break;
      }
    }
  }
  // Trailing separators left behind.
  out = out.replace(/[._\-\s]+$/, '');
  return out;
}

/**
 * Normalize a raw instrument string into a canonical symbol.
 *
 * Returns `null` when the input cannot be read as an instrument at all, so
 * callers can record `missing` instead of inventing a symbol.
 */
export function normalizeInstrument(raw: string | null | undefined): NormalizedInstrument | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;

  const upper = stripDecorations(trimmed.toUpperCase());
  const compact = upper.replace(/[\s/\-_]/g, '');
  if (compact.length < 2 || compact.length > 20) return null;
  if (!/^[A-Z0-9]+$/.test(compact)) return null;

  // Metals and metal aliases.
  if (METALS[compact]) {
    const { base, quote } = METALS[compact];
    return { symbol: `${base}${quote}`, base, quote, assetClass: 'metal' };
  }

  // Indices.
  if (INDEX_ALIASES[compact]) {
    return { symbol: INDEX_ALIASES[compact], assetClass: 'index' };
  }

  // Commodities.
  if (COMMODITIES[compact]) {
    return { symbol: COMMODITIES[compact], assetClass: 'commodity' };
  }

  // Six-letter FX pairs.
  if (compact.length === 6) {
    const base = compact.slice(0, 3);
    const quote = compact.slice(3);
    if (CURRENCIES.has(base) && CURRENCIES.has(quote)) {
      return { symbol: compact, base, quote, assetClass: 'fx' };
    }
    if (CRYPTO_BASES.has(base) && CURRENCIES.has(quote)) {
      const canonicalBase = base === 'XBT' ? 'BTC' : base;
      return { symbol: `${canonicalBase}${quote}`, base: canonicalBase, quote, assetClass: 'crypto' };
    }
  }

  // Crypto with longer bases, e.g. `DOGEUSD`, `SOLUSDT`.
  for (const cb of CRYPTO_BASES) {
    if (compact.startsWith(cb) && compact.length > cb.length) {
      const quote = compact.slice(cb.length);
      if (CURRENCIES.has(quote) || quote === 'USDT' || quote === 'USDC') {
        const canonicalBase = cb === 'XBT' ? 'BTC' : cb;
        const canonicalQuote = quote === 'USDT' || quote === 'USDC' ? 'USD' : quote;
        return {
          symbol: `${canonicalBase}${canonicalQuote}`,
          base: canonicalBase,
          quote: canonicalQuote,
          assetClass: 'crypto',
        };
      }
    }
  }

  // Anything else keeps its cleaned form but is marked unknown so matching
  // treats it cautiously.
  return { symbol: compact, assetClass: 'unknown' };
}

/**
 * True when two instrument strings refer to the same market.
 *
 * Unknown-class symbols must match exactly — we do not want `US30` and
 * `US30CASH` merging on a prefix heuristic.
 */
export function isSameInstrument(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeInstrument(a);
  const nb = normalizeInstrument(b);
  if (!na || !nb) return false;
  return na.symbol === nb.symbol;
}

/** Currencies referenced by an instrument, used for scheduled-event mapping. */
export function instrumentCurrencies(instrument: NormalizedInstrument): string[] {
  const out = new Set<string>();
  if (instrument.base && CURRENCIES.has(instrument.base)) out.add(instrument.base);
  if (instrument.quote && CURRENCIES.has(instrument.quote)) out.add(instrument.quote);
  if (instrument.assetClass === 'metal' || instrument.assetClass === 'commodity') out.add('USD');
  if (instrument.assetClass === 'index') {
    const map: Record<string, string> = {
      US30: 'USD', NAS100: 'USD', SPX500: 'USD', GER40: 'EUR', EU50: 'EUR',
      FRA40: 'EUR', UK100: 'GBP', JP225: 'JPY', AUS200: 'AUD', HK50: 'HKD',
    };
    const c = map[instrument.symbol];
    if (c) out.add(c);
  }
  return [...out];
}
