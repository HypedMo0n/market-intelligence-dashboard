import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system';
import * as Localization from 'expo-localization';
import { planRedactions, redactOcrResult, assertSafeForUpload } from '@core/redaction';
import { processScreenshot, type ProcessedScreenshot } from '@core/adapters/registry';
import { applyRules, type UserRule } from '@core/focus/rules';
import type { FieldKey, OcrResult, ParseContext, RedactionPlan } from '@core/types';
import { recognizeText } from '../ocr';
import { applyRedactions, securelyDiscard } from '../redaction/apply';

/**
 * The on-device capture pipeline.
 *
 * Order is the whole security model, and it is enforced by this function being
 * the only way into processing:
 *
 *   1. hash the original (for duplicate detection)
 *   2. OCR on device
 *   3. plan redactions from the OCR text
 *   4. scrub the OCR text itself
 *   5. parse the SCRUBBED text
 *   6. only then produce a redacted image for upload
 *
 * Step 4 is the one that is easy to forget and expensive to miss: without it,
 * the account number is blacked out in the image but still travels as text in
 * the extraction payload.
 */

export interface LocalProcessingResult {
  sha256: string;
  ocr: OcrResult;
  /** The plan, for the redaction review screen. */
  plan: RedactionPlan;
  /** Parse result computed from the REDACTED text. */
  parsed: ProcessedScreenshot;
  /** Field keys answered automatically by a learned rule. */
  autoAppliedKeys: FieldKey[];
  ruleIdsApplied: string[];
  durationMs: number;
  /** Set when OCR is unavailable, so the UI can explain rather than mislead. */
  ocrUnavailable: boolean;
}

export interface LocalProcessingInput {
  uri: string;
  imageWidth: number;
  imageHeight: number;
  capturedAt?: string;
  rules?: UserRule[];
  timezone?: string;
  locale?: string;
}

export async function processLocally(input: LocalProcessingInput): Promise<LocalProcessingResult> {
  const started = Date.now();

  // 1. Hash the original bytes. Used for exact-duplicate detection and as the
  //    database's uniqueness key, so a double share is a no-op.
  const sha256 = await hashFile(input.uri);

  // 2. On-device OCR.
  const timezone = input.timezone ?? Localization.getCalendars()[0]?.timeZone ?? 'UTC';
  const locale = input.locale ?? Localization.getLocales()[0]?.languageTag;
  const ocr = await recognizeText(input.uri, { languages: languagesFor(locale) });
  const ocrUnavailable = ocr.engine === 'stub';

  // 3. Plan redactions from what was actually read.
  const plan = planRedactions(ocr);

  // 4. Scrub the TEXT, not just the pixels. Everything downstream — parsing,
  //    the cloud request, analytics, crash reports — sees only this.
  const redactedOcr = redactOcrResult(ocr, plan);

  // 5. Parse the scrubbed text.
  const context: ParseContext = {
    ocr: redactedOcr,
    captureTimestamp: input.capturedAt,
    timezone,
    locale,
  };
  const parsed = processScreenshot(context);

  // 6. Apply the user's learned corrections so we never ask the same thing
  //    twice for the same parser pattern.
  const autoAppliedKeys: FieldKey[] = [];
  const ruleIdsApplied: string[] = [];
  if (input.rules?.length) {
    for (const key of Object.keys(parsed.fields) as FieldKey[]) {
      const field = parsed.fields[key];
      if (!field) continue;
      const { field: updated, appliedRuleId } = applyRules(field, parsed.platform.platform, input.rules);
      if (appliedRuleId) {
        parsed.fields[key] = updated;
        autoAppliedKeys.push(key);
        ruleIdsApplied.push(appliedRuleId);
      }
    }
  }

  return {
    sha256,
    ocr,
    plan,
    parsed,
    autoAppliedKeys,
    ruleIdsApplied,
    durationMs: Date.now() - started,
    ocrUnavailable,
  };
}

/**
 * Produce the image that may be uploaded.
 *
 * Refuses to return anything when the plan leaves a high-confidence sensitive
 * region uncovered. This is the last check before the network boundary, and it
 * runs regardless of which UI path led here.
 */
export async function prepareForUpload(input: {
  sourceUri: string;
  plan: RedactionPlan;
  imageWidth: number;
  imageHeight: number;
  deleteOriginalAfter: boolean;
}): Promise<{ uri: string; width: number; height: number; regionCount: number }> {
  const output = await applyRedactions(input.sourceUri, input.plan, input.imageWidth, input.imageHeight);

  const problem = assertSafeForUpload(input.plan, Boolean(output.uri));
  if (problem) {
    await securelyDiscard(output.uri);
    throw new UnsafeUploadError(problem);
  }

  if (input.deleteOriginalAfter) {
    await securelyDiscard(input.sourceUri);
  }

  return output;
}

export class UnsafeUploadError extends Error {
  constructor(public readonly reason: string) {
    super(`This image was not uploaded: ${reason}`);
    this.name = 'UnsafeUploadError';
  }
}

async function hashFile(uri: string): Promise<string> {
  // Read as base64 and hash. For a mobile screenshot (typically < 3 MB) this is
  // fast enough to stay inside the capture budget, and it avoids a native
  // dependency purely for hashing.
  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, base64);
}

function languagesFor(locale?: string): string[] {
  const languages = new Set(['en-US']);
  if (locale) languages.add(locale);
  return [...languages];
}

/**
 * Perceptual hash: a 64-bit average hash over an 8x8 greyscale reduction.
 *
 * Computed from the already-downscaled derivative rather than the original, so
 * it is cheap and stable across the re-encodes that messaging apps apply.
 */
export function averageHash(greyscale8x8: number[]): string {
  if (greyscale8x8.length !== 64) {
    throw new Error('A perceptual hash needs exactly 64 samples.');
  }
  const mean = greyscale8x8.reduce((sum, v) => sum + v, 0) / 64;

  let hex = '';
  for (let nibble = 0; nibble < 16; nibble++) {
    let value = 0;
    for (let bit = 0; bit < 4; bit++) {
      const sample = greyscale8x8[nibble * 4 + bit];
      value = (value << 1) | (sample >= mean ? 1 : 0);
    }
    hex += value.toString(16);
  }
  return hex;
}
