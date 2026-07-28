/**
 * On-device OCR abstraction.
 *
 * Two real implementations sit behind this interface:
 *   iOS      Apple Vision (VNRecognizeTextRequest)
 *   Android  Google ML Kit Text Recognition v2
 *
 * Both run entirely on device. Nothing here ever sends an image anywhere — that
 * is the whole point: OCR must complete before we can decide what to redact,
 * and redaction must complete before anything may leave the device.
 *
 * A third `stub` implementation exists for simulators and tests.
 */

import type { OcrResult } from '@core/types';

export interface OcrOptions {
  /**
   * BCP-47 language hints. Both engines improve noticeably with a hint, and
   * trading UIs are overwhelmingly Latin-script, so we default to English plus
   * the device locale.
   */
  languages?: string[];
  /**
   * `accurate` is slower but reads small axis labels far better, which is where
   * prices live. `fast` is used only for the live camera preview.
   */
  level?: 'fast' | 'accurate';
  /** Abort if recognition exceeds this. A hung OCR must not hang the app. */
  timeoutMs?: number;
}

export const DEFAULT_OCR_OPTIONS: Required<OcrOptions> = {
  languages: ['en-US'],
  level: 'accurate',
  timeoutMs: 8000,
};

export class OcrUnavailableError extends Error {
  constructor(public readonly reason: 'no_native_module' | 'unsupported_platform' | 'engine_error') {
    super(`On-device text recognition is unavailable (${reason}).`);
    this.name = 'OcrUnavailableError';
  }
}

export class OcrTimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`Text recognition did not finish within ${timeoutMs}ms.`);
    this.name = 'OcrTimeoutError';
  }
}

export interface OcrEngine {
  readonly id: OcrResult['engine'];
  readonly displayName: string;
  /** False on simulators without the native module, so the UI can explain why. */
  isAvailable(): boolean;
  /**
   * Recognise text in a local image file.
   * @param uri A `file://` URI. Remote URLs are rejected — OCR is on-device only.
   */
  recognize(uri: string, options?: OcrOptions): Promise<OcrResult>;
}
