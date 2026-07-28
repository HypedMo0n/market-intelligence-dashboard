import { instrumentCurrencies, isSameInstrument, normalizeInstrument } from './instrument';

describe('normalizeInstrument', () => {
  it('normalizes FX majors', () => {
    expect(normalizeInstrument('EURUSD')).toEqual({
      symbol: 'EURUSD', base: 'EUR', quote: 'USD', assetClass: 'fx',
    });
  });

  it('strips broker decorations', () => {
    for (const raw of ['EURUSD.pro', 'EURUSD_i', 'EURUSD.raw', 'EURUSD-ecn', 'EURUSD.m', '#EURUSD']) {
      expect(normalizeInstrument(raw)?.symbol).toBe('EURUSD');
    }
  });

  it('strips TradingView exchange prefixes', () => {
    expect(normalizeInstrument('OANDA:EURUSD')?.symbol).toBe('EURUSD');
    expect(normalizeInstrument('FX_IDC:GBPJPY')?.symbol).toBe('GBPJPY');
  });

  it('normalizes metals and their aliases', () => {
    expect(normalizeInstrument('XAUUSD')).toEqual({
      symbol: 'XAUUSD', base: 'XAU', quote: 'USD', assetClass: 'metal',
    });
    expect(normalizeInstrument('GOLD')?.symbol).toBe('XAUUSD');
    expect(normalizeInstrument('SILVER')?.symbol).toBe('XAGUSD');
  });

  it('normalizes index aliases to one canonical symbol', () => {
    expect(normalizeInstrument('US30')?.symbol).toBe('US30');
    expect(normalizeInstrument('DJ30')?.symbol).toBe('US30');
    expect(normalizeInstrument('USTEC')?.symbol).toBe('NAS100');
    expect(normalizeInstrument('DAX')?.symbol).toBe('GER40');
  });

  it('normalizes crypto, folding XBT to BTC and USDT to USD', () => {
    expect(normalizeInstrument('BTCUSD')?.symbol).toBe('BTCUSD');
    expect(normalizeInstrument('XBTUSD')?.symbol).toBe('BTCUSD');
    expect(normalizeInstrument('SOLUSDT')?.symbol).toBe('SOLUSD');
  });

  it('handles separators inside the symbol', () => {
    expect(normalizeInstrument('EUR/USD')?.symbol).toBe('EURUSD');
    expect(normalizeInstrument('eur usd')?.symbol).toBe('EURUSD');
  });

  it('keeps unrecognised symbols but marks them unknown', () => {
    const r = normalizeInstrument('WEIRDTHING');
    expect(r?.symbol).toBe('WEIRDTHING');
    expect(r?.assetClass).toBe('unknown');
  });

  it('rejects input that cannot be a symbol', () => {
    expect(normalizeInstrument(null)).toBeNull();
    expect(normalizeInstrument('')).toBeNull();
    expect(normalizeInstrument('  ')).toBeNull();
    expect(normalizeInstrument('A')).toBeNull();
    expect(normalizeInstrument('THIS_IS_FAR_TOO_LONG_TO_BE_A_SYMBOL')).toBeNull();
  });

  it('does not strip a decoration that would leave too short a symbol', () => {
    // `.m` must not turn `EUR.m` into `EU`.
    expect(normalizeInstrument('EUR.m')?.symbol).toBe('EUR');
  });
});

describe('isSameInstrument', () => {
  it('matches across broker decorations', () => {
    expect(isSameInstrument('EURUSD.pro', 'OANDA:EURUSD')).toBe(true);
    expect(isSameInstrument('GOLD', 'XAUUSD')).toBe(true);
  });

  it('does not match different markets', () => {
    expect(isSameInstrument('EURUSD', 'GBPUSD')).toBe(false);
    expect(isSameInstrument('US30', 'NAS100')).toBe(false);
  });

  it('never matches when either side is unreadable', () => {
    // A false merge is worse than no merge, so a missing symbol matches nothing.
    expect(isSameInstrument(null, 'EURUSD')).toBe(false);
    expect(isSameInstrument('EURUSD', undefined)).toBe(false);
    expect(isSameInstrument(null, null)).toBe(false);
  });

  it('requires exact equality for unknown-class symbols', () => {
    expect(isSameInstrument('US30CASH', 'US30X')).toBe(false);
  });
});

describe('instrumentCurrencies', () => {
  it('returns both sides of an FX pair', () => {
    expect(instrumentCurrencies(normalizeInstrument('EURUSD')!).sort()).toEqual(['EUR', 'USD']);
  });

  it('returns USD for metals', () => {
    expect(instrumentCurrencies(normalizeInstrument('XAUUSD')!)).toContain('USD');
  });

  it('maps indices to their home currency', () => {
    expect(instrumentCurrencies(normalizeInstrument('GER40')!)).toEqual(['EUR']);
    expect(instrumentCurrencies(normalizeInstrument('JP225')!)).toEqual(['JPY']);
  });

  it('returns nothing for an unknown symbol', () => {
    expect(instrumentCurrencies(normalizeInstrument('WEIRDTHING')!)).toEqual([]);
  });
});
