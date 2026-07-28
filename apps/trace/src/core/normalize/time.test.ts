import {
  isValidTimezone,
  parseScreenshotTimestamp,
  startOfIsoWeek,
  timezoneOffsetMinutes,
  utcToZonedParts,
  zonedWallClockToUtc,
} from './time';

describe('timezoneOffsetMinutes', () => {
  it('returns 0 for UTC', () => {
    expect(timezoneOffsetMinutes('UTC', new Date('2024-06-15T12:00:00Z'))).toBe(0);
  });

  it('returns the standard-time offset in winter', () => {
    expect(timezoneOffsetMinutes('America/New_York', new Date('2024-01-15T12:00:00Z'))).toBe(-300);
  });

  it('returns the daylight-time offset in summer', () => {
    expect(timezoneOffsetMinutes('America/New_York', new Date('2024-07-15T12:00:00Z'))).toBe(-240);
  });

  it('handles half-hour zones', () => {
    expect(timezoneOffsetMinutes('Asia/Kolkata', new Date('2024-06-15T12:00:00Z'))).toBe(330);
  });
});

describe('zonedWallClockToUtc', () => {
  it('converts a wall clock in a zone to the right UTC instant', () => {
    const utc = zonedWallClockToUtc(
      { year: 2024, month: 7, day: 15, hour: 14, minute: 30 },
      'America/New_York',
    );
    expect(utc.toISOString()).toBe('2024-07-15T18:30:00.000Z');
  });

  it('handles a winter date in the same zone', () => {
    const utc = zonedWallClockToUtc(
      { year: 2024, month: 1, day: 15, hour: 14, minute: 30 },
      'America/New_York',
    );
    expect(utc.toISOString()).toBe('2024-01-15T19:30:00.000Z');
  });

  it('round-trips through utcToZonedParts', () => {
    const parts = { year: 2024, month: 3, day: 20, hour: 9, minute: 45, second: 0 };
    const utc = zonedWallClockToUtc(parts, 'Europe/Berlin');
    expect(utcToZonedParts(utc, 'Europe/Berlin')).toEqual(parts);
  });

  it('resolves a time on the spring-forward day', () => {
    // 2024-03-10 03:30 New York is unambiguous (02:30 does not exist).
    const utc = zonedWallClockToUtc(
      { year: 2024, month: 3, day: 10, hour: 3, minute: 30 },
      'America/New_York',
    );
    expect(utc.toISOString()).toBe('2024-03-10T07:30:00.000Z');
  });
});

describe('isValidTimezone', () => {
  it('accepts real zones and rejects nonsense', () => {
    expect(isValidTimezone('Europe/London')).toBe(true);
    expect(isValidTimezone('Not/AZone')).toBe(false);
  });
});

describe('parseScreenshotTimestamp', () => {
  it('parses the MetaTrader dotted format in the user timezone', () => {
    const r = parseScreenshotTimestamp('2024.05.17 14:32', 'Europe/London');
    expect(r?.iso).toBe('2024-05-17T13:32:00.000Z');
    expect(r?.zoneAssumed).toBe(true);
    expect(r?.assumedTimezone).toBe('Europe/London');
  });

  it('parses MetaTrader with seconds', () => {
    expect(parseScreenshotTimestamp('2024.05.17 14:32:05', 'UTC')?.iso).toBe('2024-05-17T14:32:05.000Z');
  });

  it('parses a full ISO string with an explicit zone and does not assume', () => {
    const r = parseScreenshotTimestamp('2024-05-17T14:32:00Z', 'Europe/London');
    expect(r?.iso).toBe('2024-05-17T14:32:00.000Z');
    expect(r?.zoneAssumed).toBe(false);
  });

  it('parses day-first European formats', () => {
    expect(parseScreenshotTimestamp('17.05.2024 14:32', 'UTC')?.iso).toBe('2024-05-17T14:32:00.000Z');
  });

  it('parses the TradingView long form', () => {
    expect(parseScreenshotTimestamp('17 May 2024 14:32', 'UTC')?.iso).toBe('2024-05-17T14:32:00.000Z');
    expect(parseScreenshotTimestamp('17 May 2024, 14:32', 'UTC')?.iso).toBe('2024-05-17T14:32:00.000Z');
  });

  it('infers the year for a short form, preferring the most recent past date', () => {
    const now = new Date('2024-06-01T00:00:00Z');
    expect(parseScreenshotTimestamp('May 17, 14:32', 'UTC', now)?.iso).toBe('2024-05-17T14:32:00.000Z');
  });

  it('rolls the inferred year back when the date would be in the future', () => {
    const now = new Date('2024-02-01T00:00:00Z');
    expect(parseScreenshotTimestamp('Dec 17, 14:32', 'UTC', now)?.iso).toBe('2023-12-17T14:32:00.000Z');
  });

  it('falls back to UTC for an invalid timezone rather than throwing', () => {
    const r = parseScreenshotTimestamp('2024.05.17 14:32', 'Not/AZone');
    expect(r?.iso).toBe('2024-05-17T14:32:00.000Z');
    expect(r?.assumedTimezone).toBe('UTC');
  });

  it('rejects out-of-range components instead of rolling over', () => {
    expect(parseScreenshotTimestamp('2024.13.17 14:32', 'UTC')).toBeNull();
    expect(parseScreenshotTimestamp('2024.05.17 25:32', 'UTC')).toBeNull();
  });

  it('returns null for unparseable text', () => {
    expect(parseScreenshotTimestamp(null, 'UTC')).toBeNull();
    expect(parseScreenshotTimestamp('', 'UTC')).toBeNull();
    expect(parseScreenshotTimestamp('sometime yesterday', 'UTC')).toBeNull();
  });
});

describe('startOfIsoWeek', () => {
  it('returns Monday midnight in the given zone', () => {
    // 2024-05-17 is a Friday; the ISO week starts Monday 2024-05-13.
    const start = startOfIsoWeek(new Date('2024-05-17T12:00:00Z'), 'UTC');
    expect(start.toISOString()).toBe('2024-05-13T00:00:00.000Z');
  });

  it('treats Sunday as the end of the week, not the start', () => {
    const start = startOfIsoWeek(new Date('2024-05-19T12:00:00Z'), 'UTC'); // Sunday
    expect(start.toISOString()).toBe('2024-05-13T00:00:00.000Z');
  });

  it('anchors to local midnight in a non-UTC zone', () => {
    const start = startOfIsoWeek(new Date('2024-05-17T12:00:00Z'), 'Asia/Tokyo');
    // Monday 2024-05-13 00:00 Tokyo = 2024-05-12 15:00 UTC.
    expect(start.toISOString()).toBe('2024-05-12T15:00:00.000Z');
  });
});
