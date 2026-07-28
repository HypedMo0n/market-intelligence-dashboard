/**
 * Sensitive-region detection patterns.
 *
 * These run against on-device OCR output before any image is allowed to leave
 * the device. The bias is strongly toward over-redaction: a redacted price
 * costs the user one confirmation tap, a leaked account number cannot be
 * un-leaked.
 *
 * `PATTERN_VERSION` is stored on every redaction plan so we can tell which
 * ruleset produced a given derivative, and re-run review when rules improve.
 */

import type { RedactionCategory } from '../types';

export const PATTERN_VERSION = '2026.07.1';

export interface SensitivePattern {
  id: string;
  category: RedactionCategory;
  /** Matched against a single OCR line. */
  test: RegExp;
  /** 0..1 — how confident we are that a match is genuinely sensitive. */
  confidence: number;
  /** Shown to the user in redaction review. */
  reason: string;
  /**
   * When set, the region is only flagged if a nearby line also matches this.
   * Used to avoid redacting every number on a chart.
   */
  requiresContext?: RegExp;
  /** Redact the whole line, or only the matched substring. */
  scope: 'line' | 'match';
}

/**
 * Account identifiers. MetaTrader shows these in the drawer header and the
 * title bar, usually next to the broker and server name.
 */
const ACCOUNT_PATTERNS: SensitivePattern[] = [
  {
    id: 'mt_account_header',
    category: 'account_number',
    // e.g. "5301234 - MetaQuotes-Demo" / "Account: 41235678"
    test: /\b(?:account|acc|конто|konto|cuenta|compte)\s*[:#]?\s*\d{5,12}\b/i,
    confidence: 0.97,
    reason: 'Looks like an account number.',
    scope: 'line',
  },
  {
    id: 'mt_login_server',
    category: 'account_number',
    // e.g. "5301234 - ICMarketsSC-Demo" or "5301234: Standard"
    test: /\b\d{6,12}\s*[-–:]\s*[A-Za-z][A-Za-z0-9]{2,}[-–][A-Za-z0-9]{2,}\b/,
    confidence: 0.95,
    reason: 'Looks like a login paired with a broker server.',
    scope: 'line',
  },
  {
    id: 'bare_long_digits',
    category: 'account_number',
    test: /\b\d{8,12}\b/,
    confidence: 0.6,
    reason: 'Long digit sequence that may be an account number.',
    // Only flag when the surrounding screen looks account-related, otherwise
    // every timestamp and volume figure would be redacted.
    requiresContext: /\b(account|login|balance|equity|margin|server|broker|deposit)\b/i,
    scope: 'match',
  },
  {
    id: 'server_name',
    category: 'server_name',
    test: /\b[A-Za-z][A-Za-z0-9]{2,}[-–](?:Demo|Live|Real|Server|MT4|MT5)\d*\b/i,
    confidence: 0.9,
    reason: 'Broker server name.',
    scope: 'match',
  },
];

/**
 * Monetary account state. These are the numbers that reveal how much money
 * someone has, which is the most sensitive thing on a trading screen.
 */
const BALANCE_PATTERNS: SensitivePattern[] = [
  {
    id: 'balance_line',
    category: 'account_balance',
    test: /\b(balance|saldo|solde|kontostand|баланс)\b\s*[:.]?\s*[-−+(]?[\d.,\s]{2,}/i,
    confidence: 0.96,
    reason: 'Account balance.',
    scope: 'line',
  },
  {
    id: 'equity_line',
    category: 'equity',
    test: /\b(equity|equidad|capital|kapital|средства)\b\s*[:.]?\s*[-−+(]?[\d.,\s]{2,}/i,
    confidence: 0.96,
    reason: 'Account equity.',
    scope: 'line',
  },
  {
    id: 'margin_line',
    category: 'free_margin',
    test: /\b(free margin|margin free|margin level|marge libre|freie margin|свободно)\b\s*[:.]?\s*[-−+(]?[\d.,\s%]{2,}/i,
    confidence: 0.94,
    reason: 'Margin information.',
    scope: 'line',
  },
  {
    id: 'deposit_withdrawal',
    category: 'account_balance',
    test: /\b(deposit|withdrawal|credit|bonus)\b\s*[:.]?\s*[-−+(]?[\d.,\s]{2,}/i,
    confidence: 0.85,
    reason: 'Deposit or withdrawal amount.',
    scope: 'line',
  },
];

/** Personal identity appearing in headers, drawers and notification banners. */
const IDENTITY_PATTERNS: SensitivePattern[] = [
  {
    id: 'email',
    category: 'email_address',
    test: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
    confidence: 0.99,
    reason: 'Email address.',
    scope: 'match',
  },
  {
    id: 'phone',
    category: 'phone_number',
    test: /(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,4}\)[\s-]?)?\d{3,4}[\s-]\d{3,4}[\s-]?\d{0,4}/,
    confidence: 0.7,
    reason: 'Possible phone number.',
    requiresContext: /\b(phone|tel|mobile|contact|call|whatsapp)\b/i,
    scope: 'match',
  },
  {
    id: 'named_account_holder',
    category: 'person_name',
    // "John Smith" style two-token capitalised names near account context.
    test: /\b[A-Z][a-z]{1,15}\s+[A-Z][a-z]{1,15}\b/,
    confidence: 0.55,
    reason: 'Possible personal name.',
    requiresContext: /\b(account|holder|client|welcome|hello|hi|profile|name)\b/i,
    scope: 'match',
  },
];

/**
 * Notification banners. A screenshot taken while a message arrives leaks the
 * sender and the message body, which has nothing to do with trading and is
 * often the most personal content on the image.
 */
const NOTIFICATION_PATTERNS: SensitivePattern[] = [
  {
    id: 'messaging_app_banner',
    category: 'notification_banner',
    test: /\b(whatsapp|telegram|signal|imessage|messages|messenger|instagram|snapchat|discord|slack|gmail|outlook)\b/i,
    confidence: 0.9,
    reason: 'Notification from a messaging app.',
    scope: 'line',
  },
  {
    id: 'notification_verb',
    category: 'notification_banner',
    test: /\b(\d+\s+new messages?|missed call|now|just now|sent you|shared a|mentioned you|replied to)\b/i,
    confidence: 0.75,
    reason: 'Looks like a notification banner.',
    scope: 'line',
  },
];

const BROKER_PATTERNS: SensitivePattern[] = [
  {
    id: 'broker_identity',
    category: 'broker_identity',
    test: /\b(ic ?markets|pepperstone|xm ?global|fxtm|exness|oanda|fxpro|admiral ?markets|roboforex|hotforex|hfm|tickmill|vantage|blueberry|eightcap|fusion ?markets|metaquotes|alpari|instaforex|octafx|fbs)\b/i,
    confidence: 0.8,
    reason: 'Broker name.',
    scope: 'match',
  },
];

export const SENSITIVE_PATTERNS: SensitivePattern[] = [
  ...ACCOUNT_PATTERNS,
  ...BALANCE_PATTERNS,
  ...IDENTITY_PATTERNS,
  ...NOTIFICATION_PATTERNS,
  ...BROKER_PATTERNS,
];

/**
 * The top strip of a mobile screenshot holds the OS status bar (carrier, time,
 * battery) and any notification banner. Always covered.
 */
export const STATUS_BAR_FRACTION = 0.055;

/** Categories that are on by default. Others are proposed but user-toggleable. */
export const DEFAULT_ENABLED: Record<RedactionCategory, boolean> = {
  account_number: true,
  account_balance: true,
  equity: true,
  free_margin: true,
  person_name: true,
  broker_identity: false, // useful journal metadata; user opts in to hiding it
  notification_banner: true,
  email_address: true,
  phone_number: true,
  server_name: true,
};
