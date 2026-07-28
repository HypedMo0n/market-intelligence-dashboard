/**
 * Fallback OCR engine for environments with no native module.
 *
 * It returns **no blocks** and identifies itself as `stub`. That combination is
 * deliberate and important:
 *
 *   - Returning nothing means the pipeline classifies the screenshot as
 *     `unknown` and records every field as missing, which is truthful.
 *   - Identifying as `stub` lets the UI say "text recognition is unavailable on
 *     this device" instead of "nothing was visible in this screenshot" — two
 *     very different statements, and conflating them would be a lie about the
 *     user's data.
 */

import type { OcrResult } from '@core/types';
import type { OcrEngine } from './types';

export const stubOcrEngine: OcrEngine = {
  id: 'stub',
  displayName: 'Unavailable',

  isAvailable() {
    return false;
  },

  async recognize(): Promise<OcrResult> {
    return {
      blocks: [],
      fullText: '',
      imageWidth: 0,
      imageHeight: 0,
      engine: 'stub',
      durationMs: 0,
    };
  },
};

/**
 * Test double that replays a prepared result. Used by integration tests to
 * exercise the real pipeline without a native engine.
 */
export function createFakeOcrEngine(result: OcrResult): OcrEngine {
  return {
    id: result.engine,
    displayName: 'Test engine',
    isAvailable: () => true,
    recognize: async () => result,
  };
}
