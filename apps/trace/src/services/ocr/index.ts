/**
 * OCR engine selection.
 *
 * Picks the native engine when the local Expo module is present, and falls back
 * to a stub that returns no text rather than throwing. That fallback matters:
 * on a simulator without the native module, the app must still be navigable and
 * must say clearly that text recognition is unavailable — not crash, and not
 * silently produce empty extractions that look like real "nothing was visible"
 * results.
 */

import { Platform } from 'react-native';
import type { OcrResult } from '@core/types';
import { nativeOcrEngine } from './native';
import { stubOcrEngine } from './stub';
import { DEFAULT_OCR_OPTIONS, OcrTimeoutError, type OcrEngine, type OcrOptions } from './types';

export * from './types';

let cached: OcrEngine | null = null;

export function getOcrEngine(): OcrEngine {
  if (cached) return cached;
  cached = nativeOcrEngine.isAvailable() ? nativeOcrEngine : stubOcrEngine;
  return cached;
}

/** Test seam. Pass `null` to restore automatic selection. */
export function __setOcrEngine(engine: OcrEngine | null): void {
  cached = engine;
}

/** Default language hints: English plus whatever the device is set to. */
export function defaultLanguages(deviceLocale?: string): string[] {
  const languages = new Set(['en-US']);
  if (deviceLocale) languages.add(deviceLocale);
  return [...languages];
}

/**
 * Run OCR with a hard timeout.
 *
 * The timeout is enforced here rather than in native code so both platforms
 * behave identically, and so a native hang can never block the capture flow.
 */
export async function recognizeText(uri: string, options: OcrOptions = {}): Promise<OcrResult> {
  const engine = getOcrEngine();
  const merged = { ...DEFAULT_OCR_OPTIONS, ...options };

  if (!uri.startsWith('file://') && !uri.startsWith('/') && !uri.startsWith('content://')) {
    throw new Error('Text recognition only accepts a local file. Remote URLs are never fetched.');
  }

  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const result = await Promise.race([
      engine.recognize(uri, merged),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new OcrTimeoutError(merged.timeoutMs)), merged.timeoutMs);
      }),
    ]);
    return { ...result, durationMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** What Settings shows about text recognition on this device. */
export function ocrStatus(): { available: boolean; engine: string; explanation: string } {
  const engine = getOcrEngine();
  if (engine.id === 'stub') {
    return {
      available: false,
      engine: 'None',
      explanation:
        Platform.OS === 'web'
          ? 'On-device text recognition is not available in a browser. Use the iOS or Android app.'
          : 'On-device text recognition needs a development build. It does not work in Expo Go or on a simulator without the native module.',
    };
  }
  return {
    available: true,
    engine: engine.displayName,
    explanation: 'Text is read entirely on this device. The image is not sent anywhere for this step.',
  };
}
