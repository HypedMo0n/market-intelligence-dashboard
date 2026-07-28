/**
 * Trace core domain types.
 *
 * This module is intentionally free of React Native / Expo imports so the whole
 * domain layer runs under plain Node in tests and can be reused by server-side
 * jobs (Supabase Edge Functions) without a bundler.
 */

// ---------------------------------------------------------------------------
// Platforms and screenshot classification
// ---------------------------------------------------------------------------

/** Charting platforms Trace can parse in V1. */
export const PLATFORMS = ['metatrader4', 'metatrader5', 'tradingview', 'generic', 'unknown'] as const;
export type Platform = (typeof PLATFORMS)[number];

/**
 * Screenshot kinds Trace recognises. `unknown` is a first-class result: never
 * downgrade an unrecognised screen into a supported one just to produce output.
 */
export const SCREENSHOT_TYPES = [
  'chart_pre_decision',
  'chart_with_open_position',
  'position_list',
  'account_history',
  'closed_result',
  'economic_calendar',
  'unknown',
] as const;
export type ScreenshotType = (typeof SCREENSHOT_TYPES)[number];

/** Screenshot processing lifecycle states. */
export const SCREENSHOT_STATES = [
  'selected',
  'processing_local',
  'redaction_review',
  'ready_for_upload',
  'processing_cloud',
  'needs_confirmation',
  'matched',
  'unmatched',
  'failed',
  'deleted',
] as const;
export type ScreenshotState = (typeof SCREENSHOT_STATES)[number];

// ---------------------------------------------------------------------------
// Field model
// ---------------------------------------------------------------------------

/** Every extracted field carries an explicit verification state. */
export const VERIFICATION_STATES = [
  'verified_visible',
  'user_confirmed',
  'inferred',
  'missing',
  'conflicting',
] as const;
export type VerificationState = (typeof VERIFICATION_STATES)[number];

/** How a value came to exist. Used for audit and for confidence weighting. */
export const EXTRACTION_METHODS = [
  'ocr_pattern',
  'ocr_region',
  'ai_fallback',
  'user_input',
  'derived',
  'none',
] as const;
export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

/** Canonical field keys Trace extracts. Nothing outside this list is stored. */
export const FIELD_KEYS = [
  'platform',
  'instrument',
  'timeframe',
  'direction',
  'entry_value',
  'current_price',
  'target_price',
  'stop_price',
  'size',
  'position_state',
  'displayed_pl',
  'screenshot_timestamp',
  'broker_label',
  'account_currency',
] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];

export interface BoundingBox {
  /** Normalized 0..1 coordinates relative to the source image. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Evidence describing where a value came from. `source` is a short machine
 * token; `detail` is a human-readable explanation shown in the UI.
 */
export interface FieldEvidence {
  source: 'ocr_line' | 'ocr_region' | 'ai_candidate' | 'user' | 'derivation';
  detail: string;
  /** Index into the OCR block list, when applicable. */
  ocrBlockIndex?: number;
}

export interface ExtractedField<T = unknown> {
  key: FieldKey;
  /** Exact text as it appeared on screen. Never rewritten. */
  rawValue: string | null;
  /** Parsed, canonical value. `null` when the field is missing. */
  normalizedValue: T | null;
  /** 0..1. Missing fields are confidence 0 but are NOT value 0. */
  confidence: number;
  evidence: FieldEvidence[];
  boundingBox?: BoundingBox;
  verificationState: VerificationState;
  extractionMethod: ExtractionMethod;
  parserVersion: string;
  /**
   * Populated when two independent sources disagreed. Preserved so the user can
   * pick, and so we never silently drop one of the readings.
   */
  conflictingCandidates?: { rawValue: string; normalizedValue: T | null; confidence: number }[];
}

export type FieldMap = Partial<Record<FieldKey, ExtractedField>>;

// ---------------------------------------------------------------------------
// Normalized value shapes
// ---------------------------------------------------------------------------

export type Direction = 'long' | 'short';
export type PositionState = 'open' | 'closed';

export interface NormalizedInstrument {
  /** Canonical symbol, e.g. `XAUUSD`. */
  symbol: string;
  /** Base/quote when the instrument is a recognised FX or metal pair. */
  base?: string;
  quote?: string;
  assetClass: 'fx' | 'metal' | 'index' | 'crypto' | 'equity' | 'commodity' | 'unknown';
}

export interface NormalizedTimeframe {
  /** Canonical label, e.g. `M15`, `H4`, `D1`. */
  label: string;
  minutes: number;
}

export interface NormalizedMoney {
  amount: number;
  currency: string | null;
}

// ---------------------------------------------------------------------------
// OCR
// ---------------------------------------------------------------------------

export interface OcrBlock {
  text: string;
  boundingBox: BoundingBox;
  /** Engine-reported confidence, 0..1. Some engines do not provide it. */
  confidence?: number;
}

export interface OcrResult {
  blocks: OcrBlock[];
  /** Full concatenated text, line separated, in reading order. */
  fullText: string;
  imageWidth: number;
  imageHeight: number;
  engine: 'apple_vision' | 'mlkit' | 'stub';
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

export const REDACTION_CATEGORIES = [
  'account_number',
  'account_balance',
  'equity',
  'free_margin',
  'person_name',
  'broker_identity',
  'notification_banner',
  'email_address',
  'phone_number',
  'server_name',
] as const;
export type RedactionCategory = (typeof REDACTION_CATEGORIES)[number];

export interface RedactionRegion {
  category: RedactionCategory;
  boundingBox: BoundingBox;
  /** The OCR text that triggered the match. Never leaves the device. */
  matchedText: string;
  /** 0..1 — how sure we are this is sensitive. */
  confidence: number;
  /** User can toggle individual regions off in redaction review. */
  enabled: boolean;
  /** Human-readable reason shown in the redaction review screen. */
  reason: string;
}

export interface RedactionPlan {
  regions: RedactionRegion[];
  /** Regions the user manually added by dragging. */
  manualRegions: RedactionRegion[];
  patternVersion: string;
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------

export interface DuplicateSignals {
  sha256Match: boolean;
  /** Hamming distance between 64-bit perceptual hashes, 0..64. */
  perceptualDistance: number | null;
  /** 0..1 — Jaccard-style overlap of normalized field values. */
  fieldOverlap: number;
  /** Absolute difference in capture time, milliseconds. */
  captureTimeDeltaMs: number | null;
}

export type DuplicateVerdict = 'exact_duplicate' | 'probable_duplicate' | 'possible_duplicate' | 'distinct';

export interface DuplicateAssessment {
  verdict: DuplicateVerdict;
  confidence: number;
  signals: DuplicateSignals;
  reasons: string[];
}

// ---------------------------------------------------------------------------
// Session matching
// ---------------------------------------------------------------------------

export interface MatchReason {
  code: string;
  detail: string;
  weight: number;
}

export interface MatchAssessment {
  confidence: number;
  decision: 'auto_group' | 'needs_confirmation' | 'no_match';
  reasonsFor: MatchReason[];
  reasonsAgainst: MatchReason[];
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export interface SessionCompletionStatus {
  complete: boolean;
  /** Ordered checklist so the UI can show exactly what is still missing. */
  requirements: {
    key: 'initial_capture' | 'instrument_confirmed' | 'subsequent_state' | 'final_status_confirmed';
    label: string;
    met: boolean;
    detail: string;
  }[];
}

export const SESSION_EVENT_TYPES = [
  'screenshot_added',
  'field_corrected',
  'voice_note_added',
  'match_confirmed',
  'match_rejected',
  'session_reviewed',
  'scheduled_context_attached',
  'session_completed',
] as const;
export type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

export interface SessionEvent {
  id: string;
  sessionId: string;
  type: SessionEventType;
  occurredAt: string;
  /** Immutable payload. Corrections append; they never rewrite prior events. */
  payload: Record<string, unknown>;
  actor: 'user' | 'system';
}

// ---------------------------------------------------------------------------
// Parsing pipeline
// ---------------------------------------------------------------------------

export interface ParseContext {
  ocr: OcrResult;
  /** Device-local capture time, ISO string, when known from image metadata. */
  captureTimestamp?: string;
  /** IANA timezone of the user, used for timestamp normalization. */
  timezone: string;
  /** Locale hint used to disambiguate `1.234,56` vs `1,234.56`. */
  locale?: string;
}

export interface PlatformDetection {
  platform: Platform;
  confidence: number;
  reasons: string[];
}

export interface TypeDetection {
  type: ScreenshotType;
  confidence: number;
  reasons: string[];
}

export interface ParseResult {
  platform: PlatformDetection;
  screenshotType: TypeDetection;
  fields: FieldMap;
  parserVersion: string;
  /** Things this adapter is known not to handle, surfaced to the user. */
  limitations: string[];
}

/**
 * A platform adapter. Adding a new charting platform means implementing this
 * interface and registering it — the pipeline itself does not change.
 */
export interface PlatformAdapter {
  id: Platform;
  displayName: string;
  parserVersion: string;
  /** Documented gaps, shown in Settings → Supported platforms. */
  knownLimitations: string[];
  detectPlatform(ctx: ParseContext): PlatformDetection;
  detectScreenshotType(ctx: ParseContext): TypeDetection;
  extractFields(ctx: ParseContext, type: ScreenshotType): FieldMap;
}
