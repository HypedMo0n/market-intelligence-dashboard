/**
 * Crash-report scrubbing.
 *
 * Sentry is genuinely useful and genuinely dangerous: breadcrumbs, request
 * bodies and exception messages happily carry whatever string was nearby. This
 * module is the single choke point every outbound event passes through.
 *
 * The approach is deny-by-default on *values*: rather than trying to enumerate
 * every place a price could appear, we redact anything that looks like
 * sensitive content wherever it appears in the event tree.
 */

/** Keys whose values are removed entirely, wherever they appear. */
const FORBIDDEN_KEYS = [
  // Extracted content
  'rawvalue', 'normalizedvalue', 'correctedrawvalue', 'correctednormalizedvalue',
  'previousrawvalue', 'previousnormalizedvalue', 'instrument', 'entry', 'entryvalue',
  'currentprice', 'targetprice', 'stopprice', 'displayedpl', 'price', 'size', 'volume',
  'fields', 'extractedfields', 'ocr', 'blocks', 'fulltext', 'matchedtext',
  // Identity and account
  'email', 'password', 'accountnumber', 'account', 'balance', 'equity', 'margin',
  'broker', 'brokerlabel', 'servername', 'displayname', 'name', 'phone',
  // Free text
  'note', 'notes', 'transcript', 'text', 'body', 'reviewnote', 'comment',
  // Credentials
  'token', 'accesstoken', 'refreshtoken', 'apikey', 'authorization', 'cookie',
  'jwt', 'secret', 'servicerolekey', 'anonkey',
  // File locations that reveal library contents
  'uri', 'fileuri', 'sourceuri', 'path', 'localpath', 'storagepath',
] as const;

const FORBIDDEN_KEY_SET = new Set<string>(FORBIDDEN_KEYS);

/** Value patterns scrubbed from any string, even inside a longer message. */
const VALUE_PATTERNS: { pattern: RegExp; replacement: string }[] = [
  { pattern: /\b[\w.+-]+@[\w.-]+\.\w{2,}\b/g, replacement: '[email]' },
  { pattern: /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/g, replacement: '[token]' },
  { pattern: /\bsk-[A-Za-z0-9_-]{16,}/g, replacement: '[key]' },
  { pattern: /\bBearer\s+[A-Za-z0-9._-]+/gi, replacement: 'Bearer [token]' },
  // File paths — these leak photo library structure and sometimes usernames.
  { pattern: /\bfile:\/\/\S+/g, replacement: '[file]' },
  { pattern: /\/(?:var|Users|data|storage)\/\S+/g, replacement: '[path]' },
  // Anything price-shaped: 4+ significant digits with a decimal, or a long
  // digit run. Over-broad on purpose — a scrubbed stack trace is still useful,
  // a leaked account number is not recoverable.
  { pattern: /\b\d{1,3}(?:[ ,]\d{3})+(?:[.,]\d+)?\b/g, replacement: '[number]' },
  { pattern: /\b\d+\.\d{4,}\b/g, replacement: '[number]' },
  { pattern: /\b\d{7,}\b/g, replacement: '[number]' },
];

/** Instrument symbols, which are user content even though they look generic. */
const INSTRUMENT_PATTERN = /\b(?:XAU|XAG|XPT|XPD|BTC|ETH|EUR|USD|GBP|JPY|CHF|AUD|NZD|CAD)(?:USD|EUR|GBP|JPY|CHF|AUD|NZD|CAD)\b/g;

export function scrubString(input: string): string {
  let out = input;
  for (const { pattern, replacement } of VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  out = out.replace(INSTRUMENT_PATTERN, '[instrument]');
  return out;
}

function isForbiddenKey(key: string): boolean {
  return FORBIDDEN_KEY_SET.has(key.toLowerCase().replace(/[_-]/g, ''));
}

/**
 * Recursively scrub an arbitrary value.
 *
 * Depth-limited and cycle-safe: a crash handler that itself throws or hangs is
 * worse than no crash reporting at all.
 */
export function scrubValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (depth > 8) return '[depth-limited]';
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') return scrubString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;

  if (Array.isArray(value)) {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    // Cap array length; a 10k-element breadcrumb array helps nobody.
    return value.slice(0, 50).map((v) => scrubValue(v, depth + 1, seen));
  }

  if (typeof value === 'object') {
    if (seen.has(value as object)) return '[circular]';
    seen.add(value as object);
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (isForbiddenKey(key)) {
        out[key] = '[redacted]';
        continue;
      }
      out[key] = scrubValue(v, depth + 1, seen);
    }
    return out;
  }

  return '[unserialisable]';
}

/** Minimal shape of a Sentry event, so this module needs no Sentry import. */
export interface ScrubbableEvent {
  message?: string;
  exception?: { values?: { type?: string; value?: string; stacktrace?: unknown }[] };
  breadcrumbs?: { message?: string; data?: Record<string, unknown>; category?: string }[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, string>;
  request?: { url?: string; data?: unknown; headers?: Record<string, string> };
  user?: { id?: string; email?: string; username?: string; ip_address?: string };
  [key: string]: unknown;
}

/**
 * Scrub a whole Sentry event.
 *
 * The user object is reduced to an opaque id: enough to see "this crash hit
 * three people, not three hundred", with no way to identify them.
 */
export function scrubEvent(event: ScrubbableEvent): ScrubbableEvent {
  const scrubbed: ScrubbableEvent = { ...event };

  if (typeof scrubbed.message === 'string') scrubbed.message = scrubString(scrubbed.message);

  if (scrubbed.exception?.values) {
    scrubbed.exception = {
      values: scrubbed.exception.values.map((v) => ({
        ...v,
        value: typeof v.value === 'string' ? scrubString(v.value) : v.value,
      })),
    };
  }

  if (scrubbed.breadcrumbs) {
    scrubbed.breadcrumbs = scrubbed.breadcrumbs.map((b) => ({
      ...b,
      message: typeof b.message === 'string' ? scrubString(b.message) : b.message,
      data: b.data ? (scrubValue(b.data) as Record<string, unknown>) : undefined,
    }));
  }

  if (scrubbed.extra) scrubbed.extra = scrubValue(scrubbed.extra) as Record<string, unknown>;
  if (scrubbed.contexts) scrubbed.contexts = scrubValue(scrubbed.contexts) as Record<string, unknown>;

  if (scrubbed.tags) {
    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(scrubbed.tags)) {
      tags[k] = isForbiddenKey(k) ? '[redacted]' : scrubString(String(v));
    }
    scrubbed.tags = tags;
  }

  if (scrubbed.request) {
    scrubbed.request = {
      url: scrubbed.request.url ? scrubString(scrubbed.request.url) : undefined,
      // Request bodies routinely contain the entire record being saved.
      data: '[redacted]',
      headers: undefined,
    };
  }

  if (scrubbed.user) {
    scrubbed.user = { id: scrubbed.user.id };
  }

  return scrubbed;
}
