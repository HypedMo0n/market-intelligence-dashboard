/**
 * Sanitized screenshot fixtures.
 *
 * These are OCR outputs, not images: every fixture is the block list a real
 * on-device OCR pass would produce for the described screen, in normalized
 * coordinates. Testing at this layer exercises the exact code path production
 * uses, without shipping binary images or anyone's real account data.
 *
 * NOTHING HERE IS REAL. Account numbers are obviously-fake sequences, names are
 * invented, balances are round numbers, and no fixture is derived from a real
 * person's screenshot. The `no-real-data.test.ts` suite asserts this.
 */

import type { BlockSpec } from '../tests/helpers/ocr';

export interface Fixture {
  id: string;
  description: string;
  /** What this fixture is meant to prove. */
  purpose: string;
  blocks: BlockSpec[];
  imageWidth: number;
  imageHeight: number;
  /** SHA-256 of the notional source image. Fake, fixed, used for dedupe tests. */
  sha256: string;
  /** 64-bit perceptual hash as 16 hex chars. */
  perceptualHash: string;
  capturedAt: string;
  locale?: string;
  timezone?: string;
}

// ---------------------------------------------------------------------------
// MetaTrader — light theme, chart with an open position
// ---------------------------------------------------------------------------

export const mtLightChart: Fixture = {
  id: 'mt-light-chart',
  description: 'MetaTrader 5, light theme, EURUSD M15 chart with an open buy position drawn on it.',
  purpose: 'Baseline MetaTrader chart extraction.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: 'a1'.repeat(32),
  perceptualHash: 'f0f0e1e1c3c38787',
  capturedAt: '2026-05-17T13:32:00.000Z',
  timezone: 'Europe/London',
  blocks: [
    ['09:41', 0.04, 0.01, 0.09, 0.02, 0.99],
    ['EURUSD', 0.06, 0.06, 0.18, 0.025, 0.97],
    ['M15', 0.28, 0.06, 0.07, 0.025, 0.96],
    ['1.08477', 0.82, 0.34, 0.14, 0.018, 0.95],
    ['1.08500', 0.82, 0.28, 0.14, 0.018, 0.94],
    ['1.08400', 0.82, 0.40, 0.14, 0.018, 0.94],
    ['buy 0.10 at 1.08451', 0.08, 0.45, 0.36, 0.02, 0.93],
    ['S/L 1.08200', 0.08, 0.48, 0.24, 0.018, 0.92],
    ['T/P 1.08900', 0.08, 0.51, 0.24, 0.018, 0.92],
    ['2026.05.17 14:32', 0.08, 0.72, 0.28, 0.018, 0.94],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.97],
    ['Charts', 0.23, 0.93, 0.13, 0.02, 0.97],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.97],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.97],
    ['Messages', 0.80, 0.93, 0.16, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// MetaTrader — dark theme, Trade tab position list
// ---------------------------------------------------------------------------

export const mtDarkPositions: Fixture = {
  id: 'mt-dark-positions',
  description: 'MetaTrader 5, dark theme, Trade tab showing two open positions and an account header.',
  purpose: 'Position-list detection, multiple rows, and redaction of the account header.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: 'b2'.repeat(32),
  perceptualHash: '0f0f1e1e3c3c7878',
  capturedAt: '2026-05-17T14:05:00.000Z',
  timezone: 'Europe/London',
  blocks: [
    // Dark-theme OCR confidence is typically a little lower.
    ['09:55', 0.04, 0.01, 0.09, 0.02, 0.96],
    ['Account: 50123456', 0.06, 0.09, 0.34, 0.022, 0.9],
    ['ExampleBroker-Demo', 0.06, 0.12, 0.36, 0.02, 0.88],
    ['Balance: 10 000.00', 0.06, 0.15, 0.34, 0.02, 0.89],
    ['Equity: 10 042.30', 0.06, 0.18, 0.32, 0.02, 0.89],
    ['Free Margin: 9 800.00', 0.06, 0.21, 0.38, 0.02, 0.88],
    ['EURUSD', 0.06, 0.28, 0.18, 0.022, 0.91],
    ['buy 0.10', 0.30, 0.28, 0.16, 0.022, 0.9],
    ['1.08451', 0.55, 0.28, 0.16, 0.022, 0.9],
    ['1.08477', 0.75, 0.28, 0.16, 0.022, 0.89],
    ['S/L 1.08200', 0.06, 0.31, 0.24, 0.018, 0.88],
    ['T/P 1.08900', 0.32, 0.31, 0.24, 0.018, 0.88],
    ['Profit 2.60', 0.70, 0.31, 0.22, 0.018, 0.89],
    ['XAUUSD', 0.06, 0.38, 0.18, 0.022, 0.9],
    ['sell 0.05', 0.30, 0.38, 0.16, 0.022, 0.89],
    ['2338.40', 0.55, 0.38, 0.16, 0.022, 0.89],
    ['2336.10', 0.75, 0.38, 0.16, 0.022, 0.88],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.95],
    ['Charts', 0.23, 0.93, 0.13, 0.02, 0.95],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.95],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.95],
  ],
};

// ---------------------------------------------------------------------------
// MetaTrader — history tab (final state evidence)
// ---------------------------------------------------------------------------

export const mtHistory: Fixture = {
  id: 'mt-history',
  description: 'MetaTrader 5 History tab with one closed deal.',
  purpose: 'Verified final-state evidence for session completion.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: 'c3'.repeat(32),
  perceptualHash: '1f1f2e2e4c4c8989',
  capturedAt: '2026-05-17T15:10:00.000Z',
  timezone: 'Europe/London',
  blocks: [
    ['History', 0.06, 0.07, 0.16, 0.025, 0.96],
    ['Profit: 24.50', 0.06, 0.11, 0.26, 0.02, 0.93],
    ['EURUSD', 0.06, 0.18, 0.18, 0.022, 0.94],
    ['buy 0.10', 0.30, 0.18, 0.16, 0.022, 0.93],
    ['1.08451', 0.55, 0.18, 0.16, 0.022, 0.93],
    ['1.08696', 0.75, 0.18, 0.16, 0.022, 0.92],
    ['Closed', 0.06, 0.21, 0.14, 0.018, 0.94],
    ['2026.05.17 16:08', 0.30, 0.21, 0.28, 0.018, 0.93],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
    ['Charts', 0.23, 0.93, 0.13, 0.02, 0.96],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// TradingView — light theme chart
// ---------------------------------------------------------------------------

export const tvLightChart: Fixture = {
  id: 'tv-light-chart',
  description: 'TradingView mobile, light theme, EURUSD 15-minute chart with the OHLC legend visible.',
  purpose: 'Baseline TradingView extraction; proves broker-only fields stay missing.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: 'd4'.repeat(32),
  perceptualHash: '3c3c5a5a96966969',
  capturedAt: '2026-05-17T13:30:00.000Z',
  timezone: 'Europe/London',
  blocks: [
    ['09:39', 0.04, 0.01, 0.09, 0.02, 0.99],
    ['EURUSD · 15 · OANDA', 0.06, 0.06, 0.42, 0.024, 0.96],
    ['O 1.08451 H 1.08502 L 1.08390 C 1.08477', 0.06, 0.13, 0.68, 0.02, 0.94],
    ['Vol 12.4K', 0.06, 0.16, 0.18, 0.018, 0.93],
    ['1.08500', 0.84, 0.30, 0.13, 0.017, 0.95],
    ['1.08450', 0.84, 0.36, 0.13, 0.017, 0.95],
    ['1.08400', 0.84, 0.42, 0.13, 0.017, 0.95],
    ['1.08350', 0.84, 0.48, 0.13, 0.017, 0.94],
    ['17 May 2026, 14:30', 0.30, 0.82, 0.32, 0.018, 0.93],
    ['Indicators', 0.08, 0.94, 0.18, 0.02, 0.96],
    ['Watchlist', 0.35, 0.94, 0.17, 0.02, 0.96],
    ['Replay', 0.62, 0.94, 0.14, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// TradingView — dark theme with a position drawing tool
// ---------------------------------------------------------------------------

export const tvDarkPosition: Fixture = {
  id: 'tv-dark-position',
  description: 'TradingView mobile, dark theme, XAUUSD 1-hour chart with a Long Position drawing tool.',
  purpose: 'Entry/target/stop extraction from a drawing tool, and dark-theme confidence.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: 'e5'.repeat(32),
  perceptualHash: '5a5a3c3c69699696',
  capturedAt: '2026-05-18T09:15:00.000Z',
  timezone: 'Europe/London',
  blocks: [
    ['XAUUSD · 60 · OANDA', 0.06, 0.06, 0.44, 0.024, 0.92],
    ['O 2334.10 H 2341.55 L 2331.20 C 2338.40', 0.06, 0.13, 0.70, 0.02, 0.9],
    ['Long Position', 0.10, 0.40, 0.24, 0.02, 0.91],
    ['Entry 2338.40', 0.10, 0.43, 0.26, 0.018, 0.9],
    ['Target 2352.00', 0.10, 0.46, 0.27, 0.018, 0.9],
    ['Stop 2330.00', 0.10, 0.49, 0.25, 0.018, 0.9],
    ['2350.00', 0.84, 0.30, 0.13, 0.017, 0.91],
    ['2340.00', 0.84, 0.38, 0.13, 0.017, 0.91],
    ['2330.00', 0.84, 0.46, 0.13, 0.017, 0.9],
    ['18 May 2026, 10:15', 0.30, 0.82, 0.32, 0.018, 0.89],
    ['Indicators', 0.08, 0.94, 0.18, 0.02, 0.93],
  ],
};

// ---------------------------------------------------------------------------
// Cropped screenshot — toolbar and tab bar removed
// ---------------------------------------------------------------------------

export const croppedChart: Fixture = {
  id: 'cropped-chart',
  description: 'MetaTrader chart cropped to the chart canvas only; toolbar and tab bar are gone.',
  purpose: 'Platform detection must degrade gracefully rather than guess.',
  imageWidth: 1170,
  imageHeight: 1400,
  sha256: 'f6'.repeat(32),
  // Close to mtLightChart — a crop, not a different image.
  perceptualHash: 'f0f0e1e1c3c38786',
  capturedAt: '2026-05-17T13:33:00.000Z',
  blocks: [
    ['buy 0.10 at 1.08451', 0.08, 0.30, 0.36, 0.03, 0.9],
    ['S/L 1.08200', 0.08, 0.36, 0.24, 0.025, 0.89],
    ['T/P 1.08900', 0.08, 0.42, 0.24, 0.025, 0.89],
    ['1.08477', 0.82, 0.20, 0.14, 0.024, 0.9],
  ],
};

// ---------------------------------------------------------------------------
// Multiple entries on one screen
// ---------------------------------------------------------------------------

export const multipleEntries: Fixture = {
  id: 'multiple-entries',
  description: 'MetaTrader Trade tab with three EURUSD positions opened at different prices.',
  purpose: 'The adapter must not silently merge several entries into one value.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: '17'.repeat(32),
  perceptualHash: '2b2b4d4d6e6e8f8f',
  capturedAt: '2026-05-19T11:00:00.000Z',
  blocks: [
    ['EURUSD', 0.06, 0.20, 0.18, 0.022, 0.94],
    ['buy 0.10', 0.30, 0.20, 0.16, 0.022, 0.93],
    ['1.08451', 0.55, 0.20, 0.16, 0.022, 0.93],
    ['S/L 1.08200', 0.06, 0.23, 0.24, 0.018, 0.92],
    ['EURUSD', 0.06, 0.30, 0.18, 0.022, 0.94],
    ['buy 0.20', 0.30, 0.30, 0.16, 0.022, 0.93],
    ['1.08380', 0.55, 0.30, 0.16, 0.022, 0.93],
    ['S/L 1.08200', 0.06, 0.33, 0.24, 0.018, 0.92],
    ['EURUSD', 0.06, 0.40, 0.18, 0.022, 0.94],
    ['buy 0.15', 0.30, 0.40, 0.16, 0.022, 0.93],
    ['1.08310', 0.55, 0.40, 0.16, 0.022, 0.93],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// Missing target
// ---------------------------------------------------------------------------

export const missingTarget: Fixture = {
  id: 'missing-target',
  description: 'MetaTrader position with a stop set but no take-profit.',
  purpose: 'target_price must be `missing`, never 0 and never inferred.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: '28'.repeat(32),
  perceptualHash: '3b3b5d5d7e7e9f9f',
  capturedAt: '2026-05-19T12:00:00.000Z',
  blocks: [
    ['GBPUSD', 0.06, 0.20, 0.18, 0.022, 0.94],
    ['sell 0.30', 0.30, 0.20, 0.16, 0.022, 0.93],
    ['1.26340', 0.55, 0.20, 0.16, 0.022, 0.93],
    ['S/L 1.26800', 0.06, 0.23, 0.24, 0.018, 0.92],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// Missing stop
// ---------------------------------------------------------------------------

export const missingStop: Fixture = {
  id: 'missing-stop',
  description: 'MetaTrader position with a take-profit but no stop-loss.',
  purpose: 'stop_price must be `missing`, and Trace must not suggest one.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: '39'.repeat(32),
  perceptualHash: '4b4b6d6d8e8eafaf',
  capturedAt: '2026-05-19T12:30:00.000Z',
  blocks: [
    ['USDJPY', 0.06, 0.20, 0.18, 0.022, 0.94],
    ['buy 0.10', 0.30, 0.20, 0.16, 0.022, 0.93],
    ['151.240', 0.55, 0.20, 0.16, 0.022, 0.93],
    ['T/P 152.500', 0.06, 0.23, 0.24, 0.018, 0.92],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// Localized decimal formatting (German build of MetaTrader)
// ---------------------------------------------------------------------------

export const localizedDecimals: Fixture = {
  id: 'localized-decimals',
  description: 'MetaTrader in a de-DE locale: comma decimal marks and space thousands separators.',
  purpose: 'Comma-decimal parsing must produce the same numbers as the dot-decimal build.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: '4a'.repeat(32),
  perceptualHash: '5b5b7d7d9e9ebfbf',
  capturedAt: '2026-05-19T13:00:00.000Z',
  locale: 'de-DE',
  blocks: [
    ['EURUSD', 0.06, 0.20, 0.18, 0.022, 0.94],
    ['buy 0,10', 0.30, 0.20, 0.16, 0.022, 0.93],
    ['1,08451', 0.55, 0.20, 0.16, 0.022, 0.93],
    ['S/L 1,08200', 0.06, 0.23, 0.24, 0.018, 0.92],
    ['T/P 1,08900', 0.32, 0.23, 0.24, 0.018, 0.92],
    ['Profit 2,60', 0.70, 0.23, 0.22, 0.018, 0.92],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
  ],
};

// ---------------------------------------------------------------------------
// Duplicate image (a re-save of mtLightChart)
// ---------------------------------------------------------------------------

export const duplicateOfMtLight: Fixture = {
  id: 'duplicate-of-mt-light',
  description: 'The MetaTrader light chart, re-saved by a messaging app: same pixels, different bytes.',
  purpose: 'Perceptual-hash duplicate detection with a different SHA-256.',
  imageWidth: 1080,
  imageHeight: 2337,
  sha256: '5b'.repeat(32),
  perceptualHash: 'f0f0e1e1c3c38787', // identical pHash, different sha
  capturedAt: '2026-05-17T13:32:01.000Z',
  timezone: 'Europe/London',
  blocks: mtLightChart.blocks,
};

// ---------------------------------------------------------------------------
// Low-quality photograph of a screen
// ---------------------------------------------------------------------------

export const lowQualityPhoto: Fixture = {
  id: 'low-quality-photo',
  description: 'A phone photo of a monitor showing MetaTrader: low resolution, poor OCR confidence.',
  purpose: 'Degraded-image handling must lower confidence, not fabricate values.',
  imageWidth: 480,
  imageHeight: 640,
  sha256: '6c'.repeat(32),
  perceptualHash: 'aaaa5555cccc3333',
  capturedAt: '2026-05-20T08:00:00.000Z',
  blocks: [
    ['EURUSD', 0.08, 0.10, 0.20, 0.03, 0.52],
    ['M15', 0.32, 0.10, 0.09, 0.03, 0.44],
    ['buy 0.10 at 1.08451', 0.10, 0.45, 0.40, 0.03, 0.41],
    ['Trade', 0.43, 0.92, 0.14, 0.03, 0.48],
    ['History', 0.61, 0.92, 0.16, 0.03, 0.46],
    ['Quotes', 0.05, 0.92, 0.15, 0.03, 0.47],
  ],
};

// ---------------------------------------------------------------------------
// Unsupported platform
// ---------------------------------------------------------------------------

export const unsupportedPlatform: Fixture = {
  id: 'unsupported-platform',
  description: 'A screenshot from an unsupported broker app with a completely different layout.',
  purpose: 'Must classify as unknown rather than force-fit a supported screen.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: '7d'.repeat(32),
  perceptualHash: '1234abcd5678ef90',
  capturedAt: '2026-05-20T10:00:00.000Z',
  blocks: [
    ['My Portfolio', 0.06, 0.08, 0.30, 0.026, 0.95],
    ['Today', 0.06, 0.14, 0.14, 0.02, 0.94],
    ['EUR/USD', 0.06, 0.22, 0.20, 0.022, 0.93],
    ['1.0847', 0.60, 0.22, 0.16, 0.022, 0.93],
    ['+0.12%', 0.80, 0.22, 0.14, 0.022, 0.92],
    ['Markets', 0.08, 0.94, 0.16, 0.02, 0.94],
    ['Portfolio', 0.35, 0.94, 0.18, 0.02, 0.94],
    ['Profile', 0.65, 0.94, 0.14, 0.02, 0.94],
  ],
};

// ---------------------------------------------------------------------------
// Personal notification text visible in the capture
// ---------------------------------------------------------------------------

export const withNotification: Fixture = {
  id: 'with-notification',
  description:
    'MetaTrader chart captured while a messaging notification and an account header were on screen.',
  purpose: 'Redaction must cover the banner, the account number, the balance and the email.',
  imageWidth: 1170,
  imageHeight: 2532,
  sha256: '8e'.repeat(32),
  perceptualHash: 'fedcba9876543210',
  capturedAt: '2026-05-20T11:00:00.000Z',
  blocks: [
    ['09:41', 0.04, 0.01, 0.09, 0.02, 0.99],
    ['WhatsApp', 0.08, 0.035, 0.18, 0.018, 0.96],
    ['Sam Rivers: are you free later?', 0.08, 0.055, 0.56, 0.02, 0.94],
    ['Account: 50123456', 0.06, 0.10, 0.34, 0.022, 0.93],
    ['Balance: 10 000.00', 0.06, 0.13, 0.34, 0.02, 0.93],
    ['alex.doe@example.com', 0.06, 0.16, 0.38, 0.02, 0.95],
    ['EURUSD', 0.06, 0.22, 0.18, 0.025, 0.96],
    ['M15', 0.28, 0.22, 0.07, 0.025, 0.95],
    ['buy 0.10 at 1.08451', 0.08, 0.45, 0.36, 0.02, 0.93],
    ['Trade', 0.43, 0.93, 0.12, 0.02, 0.96],
    ['History', 0.61, 0.93, 0.14, 0.02, 0.96],
    ['Quotes', 0.04, 0.93, 0.13, 0.02, 0.96],
  ],
};

export const ALL_FIXTURES: Fixture[] = [
  mtLightChart,
  mtDarkPositions,
  mtHistory,
  tvLightChart,
  tvDarkPosition,
  croppedChart,
  multipleEntries,
  missingTarget,
  missingStop,
  localizedDecimals,
  duplicateOfMtLight,
  lowQualityPhoto,
  unsupportedPlatform,
  withNotification,
];
