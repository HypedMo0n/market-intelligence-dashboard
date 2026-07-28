import {
  displayedPrecision,
  localeToSeparatorHint,
  parseLocalizedNumber,
  toNumber,
} from './numbers';

describe('parseLocalizedNumber', () => {
  it('parses plain integers', () => {
    expect(parseLocalizedNumber('42')).toEqual({ value: 42, decimalSeparator: null, disambiguated: false });
  });

  it('parses a dot decimal with a non-3-digit fraction unambiguously', () => {
    const r = parseLocalizedNumber('1.08451');
    expect(r?.value).toBe(1.08451);
    expect(r?.decimalSeparator).toBe('.');
    expect(r?.disambiguated).toBe(false);
  });

  it('parses a comma decimal with a non-3-digit fraction', () => {
    const r = parseLocalizedNumber('1,08451');
    expect(r?.value).toBe(1.08451);
    expect(r?.decimalSeparator).toBe(',');
  });

  it('reads both separators by taking the right-most as the decimal mark', () => {
    expect(parseLocalizedNumber('1,234.56')?.value).toBe(1234.56);
    expect(parseLocalizedNumber('1.234,56')?.value).toBe(1234.56);
    expect(parseLocalizedNumber('1 234,56')?.value).toBe(1234.56);
  });

  it('handles multi-group thousands', () => {
    expect(parseLocalizedNumber('1,234,567.89')?.value).toBe(1234567.89);
    expect(parseLocalizedNumber('1.234.567,89')?.value).toBe(1234567.89);
  });

  it('treats repeated separators with no decimal mark as grouping', () => {
    expect(parseLocalizedNumber('1.234.567')?.value).toBe(1234567);
    expect(parseLocalizedNumber('1,234,567')?.value).toBe(1234567);
  });

  it('rejects grouping that is not in threes', () => {
    expect(parseLocalizedNumber('1.23.456')).toBeNull();
    expect(parseLocalizedNumber('12,34,567.89')).toBeNull();
  });

  describe('the 3-digit ambiguity', () => {
    it('reads a bare comma group as thousands by default', () => {
      // `1,234` in a trading UI is nearly always one thousand two hundred.
      expect(parseLocalizedNumber('1,234')?.value).toBe(1234);
    });

    it('reads a bare dot group as a decimal by default', () => {
      expect(parseLocalizedNumber('1.234')?.value).toBe(1.234);
    });

    it('honours a comma-decimal locale hint', () => {
      expect(parseLocalizedNumber('1,234', 'comma')?.value).toBe(1.234);
      expect(parseLocalizedNumber('1.234', 'comma')?.value).toBe(1234);
    });

    it('honours a dot-decimal locale hint', () => {
      expect(parseLocalizedNumber('1.234', 'dot')?.value).toBe(1.234);
      expect(parseLocalizedNumber('1,234', 'dot')?.value).toBe(1234);
    });

    it('flags the reading as disambiguated so confidence can be lowered', () => {
      expect(parseLocalizedNumber('1,234')?.disambiguated).toBe(true);
      expect(parseLocalizedNumber('1.08451')?.disambiguated).toBe(false);
    });
  });

  it('handles negatives in both notations', () => {
    expect(parseLocalizedNumber('-12.40')?.value).toBe(-12.4);
    expect(parseLocalizedNumber('(85.20)')?.value).toBe(-85.2);
    expect(parseLocalizedNumber('−12.40')?.value).toBe(-12.4); // unicode minus
  });

  it('strips currency symbols and non-breaking spaces', () => {
    expect(parseLocalizedNumber('$1,234.50')?.value).toBe(1234.5);
    expect(parseLocalizedNumber('1 234,50')?.value).toBe(1234.5);
    expect(parseLocalizedNumber('€ 99,90')?.value).toBe(99.9);
  });

  it('rejects non-numeric input rather than guessing', () => {
    expect(parseLocalizedNumber('')).toBeNull();
    expect(parseLocalizedNumber('abc')).toBeNull();
    expect(parseLocalizedNumber('1.2.3.4x')).toBeNull();
    expect(parseLocalizedNumber('..')).toBeNull();
    expect(parseLocalizedNumber('1..2')).toBeNull();
  });

  it('rejects non-string input', () => {
    expect(parseLocalizedNumber(undefined as unknown as string)).toBeNull();
    expect(parseLocalizedNumber(123 as unknown as string)).toBeNull();
  });
});

describe('toNumber', () => {
  it('returns just the value', () => {
    expect(toNumber('1.08451')).toBe(1.08451);
    expect(toNumber('nope')).toBeNull();
  });
});

describe('localeToSeparatorHint', () => {
  it('maps comma-decimal locales', () => {
    expect(localeToSeparatorHint('de-DE')).toBe('comma');
    expect(localeToSeparatorHint('fr_FR')).toBe('comma');
    expect(localeToSeparatorHint('pt-BR')).toBe('comma');
  });

  it('maps dot-decimal locales', () => {
    expect(localeToSeparatorHint('en-US')).toBe('dot');
    expect(localeToSeparatorHint('ja-JP')).toBe('dot');
  });

  it('returns undefined with no locale', () => {
    expect(localeToSeparatorHint(undefined)).toBeUndefined();
  });
});

describe('displayedPrecision', () => {
  it('counts the decimal places actually shown', () => {
    expect(displayedPrecision('1.08451')).toBe(5);
    expect(displayedPrecision('1,08')).toBe(2);
    expect(displayedPrecision('1234')).toBe(0);
  });

  it('preserves trailing zeros as displayed precision', () => {
    expect(displayedPrecision('1.23400')).toBe(5);
  });
});
