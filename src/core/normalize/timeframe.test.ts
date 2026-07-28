import { isSameTimeframe, normalizeTimeframe } from './timeframe';

describe('normalizeTimeframe', () => {
  it('parses MetaTrader chips', () => {
    expect(normalizeTimeframe('M15')).toEqual({ label: 'M15', minutes: 15 });
    expect(normalizeTimeframe('H4')).toEqual({ label: 'H4', minutes: 240 });
    expect(normalizeTimeframe('D1')).toEqual({ label: 'D1', minutes: 1440 });
    expect(normalizeTimeframe('W1')).toEqual({ label: 'W1', minutes: 10080 });
    expect(normalizeTimeframe('MN1')?.label).toBe('MN1');
  });

  it('treats a bare TradingView number as minutes', () => {
    expect(normalizeTimeframe('15')).toEqual({ label: 'M15', minutes: 15 });
    expect(normalizeTimeframe('240')).toEqual({ label: 'H4', minutes: 240 });
  });

  it('parses TradingView suffixed forms', () => {
    expect(normalizeTimeframe('15m')?.label).toBe('M15');
    expect(normalizeTimeframe('4h')?.label).toBe('H4');
    expect(normalizeTimeframe('1D')?.label).toBe('D1');
    expect(normalizeTimeframe('1W')?.label).toBe('W1');
  });

  it('maps MetaTrader and TradingView forms to the same value', () => {
    expect(normalizeTimeframe('H4')).toEqual(normalizeTimeframe('240'));
    expect(normalizeTimeframe('M15')).toEqual(normalizeTimeframe('15m'));
  });

  it('parses spelled-out forms', () => {
    expect(normalizeTimeframe('Daily')?.label).toBe('D1');
    expect(normalizeTimeframe('4 hours')?.label).toBe('H4');
  });

  it('keeps non-standard resolutions rather than rounding to a neighbour', () => {
    // Rounding `M7` to `M5` would misrepresent what was on screen.
    expect(normalizeTimeframe('7m')).toEqual({ label: 'M7', minutes: 7 });
  });

  it('rejects sub-minute and invalid tokens', () => {
    expect(normalizeTimeframe('30S')).toBeNull();
    expect(normalizeTimeframe('0')).toBeNull();
    expect(normalizeTimeframe('X9')).toBeNull();
    expect(normalizeTimeframe('')).toBeNull();
    expect(normalizeTimeframe(null)).toBeNull();
  });
});

describe('isSameTimeframe', () => {
  it('compares by minutes, not by label', () => {
    expect(isSameTimeframe('H4', '240')).toBe(true);
    expect(isSameTimeframe('M15', '15m')).toBe(true);
    expect(isSameTimeframe('H1', 'H4')).toBe(false);
  });

  it('is false when either side is unreadable', () => {
    expect(isSameTimeframe(null, 'H4')).toBe(false);
    expect(isSameTimeframe('garbage', 'H4')).toBe(false);
  });
});
