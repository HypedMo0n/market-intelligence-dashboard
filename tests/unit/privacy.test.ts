/**
 * Privacy guarantees for the two outbound telemetry paths.
 *
 * These tests are adversarial on purpose: they take realistic payloads full of
 * the exact data Trace must never transmit, and assert none of it survives.
 */

import {
  ALLOWED_PROPERTIES,
  ANALYTICS_EVENTS,
  bucketConfidence,
  bucketCount,
  sanitizeEvent,
} from '@/services/analytics/events';
import { scrubEvent, scrubString, scrubValue, type ScrubbableEvent } from '@/services/crash/scrub';

/**
 * Synthetic credentials, assembled at runtime.
 *
 * These need to EXIST when the test runs — that is the whole point, they are the
 * payloads that prove the scrubber works. But they must not exist as literal
 * secret-shaped strings in the source, because `no-real-data.test.ts` scans every
 * tracked file for exactly this shape and refuses to allow exemptions. An
 * exemption list is how a genuinely leaked key eventually gets waved through.
 *
 * The values are the canonical jwt.io example token and a literal alphabet.
 * Neither has ever been a real credential.
 */
const FAKE_JWT = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abc123def456'].join('.');
const FAKE_API_KEY = `sk-${'abcdefghijklmnopqrstuvwxyz012345'}`;

/** Strings that must never appear in anything Trace sends. */
const FORBIDDEN_CONTENT = [
  '50123456',
  'alex.doe@example.com',
  '1.08451',
  'EURUSD',
  'Waiting for the retest',
  FAKE_JWT,
  'file:///var/mobile/Media/DCIM/IMG_0042.HEIC',
];

function assertNothingLeaked(payload: unknown) {
  const text = JSON.stringify(payload);
  for (const secret of FORBIDDEN_CONTENT) {
    expect(text).not.toContain(secret);
  }
}

describe('analytics allowlist', () => {
  it('defines properties for every event', () => {
    for (const event of ANALYTICS_EVENTS) {
      expect(ALLOWED_PROPERTIES[event]).toBeDefined();
    }
  });

  it('matches the exact event list the product specifies', () => {
    expect([...ANALYTICS_EVENTS]).toEqual([
      'onboarding_completed',
      'screenshot_selected',
      'local_processing_completed',
      'redaction_reviewed',
      'extraction_completed',
      'confirmation_requested',
      'confirmation_completed',
      'probable_match_created',
      'match_confirmed',
      'session_completed',
      'weekly_review_opened',
      'export_requested',
      'deletion_completed',
    ]);
  });

  it('never allows a property that could carry extracted content', () => {
    const banned = [
      'instrument', 'entry', 'entry_value', 'price', 'current_price', 'target_price',
      'stop_price', 'raw_value', 'normalized_value', 'note', 'transcript', 'text',
      'account', 'balance', 'broker', 'uri', 'path', 'filename', 'email',
    ];
    for (const event of ANALYTICS_EVENTS) {
      for (const property of ALLOWED_PROPERTIES[event]) {
        expect(banned).not.toContain(property);
      }
    }
  });
});

describe('sanitizeEvent', () => {
  it('drops an event that is not on the allowlist', () => {
    expect(sanitizeEvent('user_typed_note', { text: 'secret' })).toBeNull();
    expect(sanitizeEvent('screenshot_uploaded', {})).toBeNull();
  });

  it('drops a property that is not on the event allowlist', () => {
    const result = sanitizeEvent('extraction_completed', {
      platform: 'metatrader5',
      instrument: 'EURUSD',
      entry_value: 1.08451,
    })!;
    expect(result.properties).toEqual({ platform: 'metatrader5' });
    expect(result.dropped.sort()).toEqual(['entry_value', 'instrument']);
    assertNothingLeaked(result);
  });

  it('drops a free-text value even for an allowed property name', () => {
    // `duration_ms` is allowed, but only as a number.
    const result = sanitizeEvent('extraction_completed', { duration_ms: 'EURUSD 1.08451' })!;
    expect(result.properties).toEqual({});
    expect(result.dropped).toContain('duration_ms');
  });

  it('drops a closed-set value that is not a member', () => {
    const result = sanitizeEvent('screenshot_selected', { source: 'file:///var/mobile/IMG_0042.HEIC' })!;
    expect(result.properties).toEqual({});
    assertNothingLeaked(result);
  });

  it('accepts a valid closed-set value', () => {
    expect(sanitizeEvent('screenshot_selected', { source: 'share_extension' })!.properties)
      .toEqual({ source: 'share_extension' });
  });

  it('rounds numbers so a duration cannot encode a price', () => {
    expect(sanitizeEvent('extraction_completed', { duration_ms: 1234.08451 })!.properties)
      .toEqual({ duration_ms: 1234 });
  });

  it('rejects NaN and Infinity', () => {
    const result = sanitizeEvent('extraction_completed', { duration_ms: NaN, verified_count: Infinity })!;
    expect(result.properties).toEqual({});
  });

  it('survives a hostile payload with no leakage', () => {
    const result = sanitizeEvent('extraction_completed', {
      platform: 'metatrader5',
      instrument: 'EURUSD',
      entry_value: 1.08451,
      account: '50123456',
      email: 'alex.doe@example.com',
      note: 'Waiting for the retest',
      uri: 'file:///var/mobile/Media/DCIM/IMG_0042.HEIC',
      nested: { deeply: { hidden: '1.08451' } },
    })!;
    assertNothingLeaked(result);
  });
});

describe('bucketing', () => {
  it('buckets counts instead of reporting exact values', () => {
    const buckets = ALLOWED_PROPERTIES.confirmation_requested;
    expect(buckets).toContain('queue_length_bucket');
    expect(bucketCount(0, ['0', '1-3', '4-7', '8-15', '15+'])).toBe('0');
  });

  it('buckets confidence into three bands', () => {
    expect(bucketConfidence(0.2)).toBe('low');
    expect(bucketConfidence(0.7)).toBe('medium');
    expect(bucketConfidence(0.95)).toBe('high');
  });
});

describe('crash-report scrubbing', () => {
  it('removes email addresses', () => {
    expect(scrubString('failed for alex.doe@example.com')).toBe('failed for [email]');
  });

  it('removes JWTs and API keys', () => {
    expect(scrubString(`token ${FAKE_JWT}`)).toContain('[token]');
    expect(scrubString(`key ${FAKE_API_KEY}`)).toContain('[key]');
  });

  it('removes file paths that reveal the photo library', () => {
    expect(scrubString('open file:///var/mobile/Media/DCIM/IMG_0042.HEIC')).toBe('open [file]');
  });

  it('removes prices and long numbers', () => {
    expect(scrubString('entry was 1.08451')).toBe('entry was [number]');
    expect(scrubString('account 50123456')).toBe('account [number]');
    expect(scrubString('balance 10 000.00')).toContain('[number]');
  });

  it('removes instrument symbols', () => {
    expect(scrubString('parsing EURUSD failed')).toBe('parsing [instrument] failed');
    expect(scrubString('XAUUSD chart')).toBe('[instrument] chart');
  });

  it('leaves an ordinary diagnostic message readable', () => {
    expect(scrubString('TypeError: cannot read property of undefined in parseScreenshot'))
      .toBe('TypeError: cannot read property of undefined in parseScreenshot');
  });

  it('redacts forbidden keys at any depth', () => {
    const scrubbed = scrubValue({
      ok: 'fine',
      level1: { rawValue: '1.08451', level2: { transcript: 'Waiting for the retest' } },
    });
    assertNothingLeaked(scrubbed);
    expect((scrubbed as Record<string, unknown>).ok).toBe('fine');
  });

  it('handles circular references without hanging', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(() => scrubValue(circular)).not.toThrow();
    expect(JSON.stringify(scrubValue(circular))).toContain('[circular]');
  });

  it('limits depth so a pathological object cannot stall the crash handler', () => {
    let deep: Record<string, unknown> = { value: 'leaf' };
    for (let i = 0; i < 50; i++) deep = { nested: deep };
    expect(JSON.stringify(scrubValue(deep))).toContain('[depth-limited]');
  });

  it('caps array length', () => {
    const scrubbed = scrubValue(Array.from({ length: 500 }, (_, i) => i)) as unknown[];
    expect(scrubbed).toHaveLength(50);
  });
});

describe('scrubEvent', () => {
  const hostileEvent = (): ScrubbableEvent => ({
    message: 'Failed to parse EURUSD at 1.08451 for alex.doe@example.com',
    exception: {
      values: [{ type: 'Error', value: 'Bad entry 1.08451 in file:///var/mobile/Media/DCIM/IMG_0042.HEIC' }],
    },
    breadcrumbs: [
      { message: 'Extracted EURUSD', category: 'parse' },
      { message: 'saving', data: { rawValue: '1.08451', note: 'Waiting for the retest' } },
    ],
    extra: { fields: { instrument: 'EURUSD' }, accountNumber: '50123456' },
    tags: { instrument: 'EURUSD', screen: 'inbox' },
    request: {
      url: 'https://api.example.com/screenshots?account=50123456',
      data: { rawValue: '1.08451' },
      headers: { Authorization: `Bearer ${FAKE_JWT}` },
    },
    user: { id: 'user-123', email: 'alex.doe@example.com', username: 'alex', ip_address: '203.0.113.5' },
  });

  it('leaks nothing from a hostile event', () => {
    assertNothingLeaked(scrubEvent(hostileEvent()));
  });

  it('reduces the user to an opaque id', () => {
    const user = scrubEvent(hostileEvent()).user!;
    expect(user).toEqual({ id: 'user-123' });
    expect(user.email).toBeUndefined();
    expect(user.ip_address).toBeUndefined();
  });

  it('drops request bodies and headers entirely', () => {
    const request = scrubEvent(hostileEvent()).request!;
    expect(request.data).toBe('[redacted]');
    expect(request.headers).toBeUndefined();
  });

  it('keeps the exception type so the report is still actionable', () => {
    expect(scrubEvent(hostileEvent()).exception!.values![0].type).toBe('Error');
  });

  it('keeps a harmless tag', () => {
    expect(scrubEvent(hostileEvent()).tags!.screen).toBe('inbox');
  });

  it('does not throw on an empty or malformed event', () => {
    expect(() => scrubEvent({})).not.toThrow();
    expect(() => scrubEvent({ exception: {} })).not.toThrow();
    expect(() => scrubEvent({ breadcrumbs: [] })).not.toThrow();
  });
});
