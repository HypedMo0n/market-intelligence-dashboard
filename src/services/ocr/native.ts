/**
 * Bridge to the local `trace-ocr` Expo module.
 *
 * The module is loaded lazily and defensively: `requireNativeModule` throws when
 * the native code is not linked (Expo Go, a simulator built before the module
 * existed, web). We catch that and report unavailability rather than crashing
 * the app on import.
 */

import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';
import type { BoundingBox, OcrBlock, OcrResult } from '@core/types';
import { DEFAULT_OCR_OPTIONS, OcrUnavailableError, type OcrEngine, type OcrOptions } from './types';

/** Shape returned by the native module on both platforms. */
interface NativeTextBlock {
  text: string;
  /** Pixel coordinates in the source image. */
  x: number;
  y: number;
  width: number;
  height: number;
  confidence?: number;
}

interface NativeOcrResult {
  blocks: NativeTextBlock[];
  imageWidth: number;
  imageHeight: number;
  engine: 'apple_vision' | 'mlkit';
}

interface TraceOcrModule {
  isAvailable(): boolean;
  recognizeTextAsync(uri: string, options: { languages: string[]; level: string }): Promise<NativeOcrResult>;
}

const nativeModule = requireOptionalNativeModule<TraceOcrModule>('TraceOcr');

/** Convert pixel coordinates to the normalized 0..1 space the core layer uses. */
function toBoundingBox(block: NativeTextBlock, width: number, height: number): BoundingBox {
  if (width <= 0 || height <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  return {
    x: clamp(block.x / width),
    y: clamp(block.y / height),
    width: clamp(block.width / width),
    height: clamp(block.height / height),
  };
}

function clamp(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export const nativeOcrEngine: OcrEngine = {
  id: Platform.OS === 'ios' ? 'apple_vision' : 'mlkit',
  displayName: Platform.OS === 'ios' ? 'Apple Vision' : 'Google ML Kit',

  isAvailable() {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return false;
    if (!nativeModule) return false;
    try {
      return nativeModule.isAvailable();
    } catch {
      return false;
    }
  },

  async recognize(uri: string, options: OcrOptions = {}): Promise<OcrResult> {
    if (!nativeModule) throw new OcrUnavailableError('no_native_module');
    const merged = { ...DEFAULT_OCR_OPTIONS, ...options };

    let native: NativeOcrResult;
    try {
      native = await nativeModule.recognizeTextAsync(uri, {
        languages: merged.languages,
        level: merged.level,
      });
    } catch (cause) {
      // The native message is useful in a crash report (after scrubbing), so it
      // is attached rather than dropped.
      const wrapped = new OcrUnavailableError('engine_error');
      wrapped.cause = cause;
      throw wrapped;
    }

    const blocks: OcrBlock[] = native.blocks
      // A block with no text is noise from the engine, not evidence.
      .filter((b) => b.text.trim().length > 0)
      .map((b) => ({
        text: b.text,
        boundingBox: toBoundingBox(b, native.imageWidth, native.imageHeight),
        confidence: typeof b.confidence === 'number' ? clamp(b.confidence) : undefined,
      }));

    return {
      blocks,
      fullText: blocks.map((b) => b.text).join('\n'),
      imageWidth: native.imageWidth,
      imageHeight: native.imageHeight,
      engine: native.engine,
      durationMs: 0, // set by the caller, which owns the timeout
    };
  },
};
