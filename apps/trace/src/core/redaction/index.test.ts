import { withNotification, mtDarkPositions, mtLightChart } from '../../../fixtures/screenshots';
import { ocrFromSpecs } from '../../../tests/helpers/ocr';
import type { RedactionPlan } from '../types';
import {
  addManualRegion,
  assertSafeForUpload,
  planRedactions,
  redactOcrResult,
  summarisePlan,
  toggleRegion,
} from './index';
import { PATTERN_VERSION, STATUS_BAR_FRACTION } from './patterns';

const ocrOf = (f: typeof mtLightChart) => ocrFromSpecs(f.blocks, { width: f.imageWidth, height: f.imageHeight });

function categories(plan: RedactionPlan): string[] {
  return [...new Set(plan.regions.map((r) => r.category))];
}

describe('planRedactions', () => {
  it('always covers the status bar and notification strip', () => {
    const plan = planRedactions(ocrOf(mtLightChart));
    const statusBar = plan.regions.find((r) => r.boundingBox.y === 0 && r.boundingBox.height === STATUS_BAR_FRACTION);
    expect(statusBar).toBeDefined();
    expect(statusBar!.enabled).toBe(true);
  });

  it('records the pattern version so a plan can be re-run when rules improve', () => {
    expect(planRedactions(ocrOf(mtLightChart)).patternVersion).toBe(PATTERN_VERSION);
  });

  it('detects an account number, balance, equity and margin on the Trade tab', () => {
    const found = categories(planRedactions(ocrOf(mtDarkPositions)));
    expect(found).toEqual(expect.arrayContaining(['account_number', 'account_balance', 'equity', 'free_margin']));
  });

  it('detects a notification banner, an email and an account number together', () => {
    const found = categories(planRedactions(ocrOf(withNotification)));
    expect(found).toEqual(expect.arrayContaining(['notification_banner', 'email_address', 'account_number', 'account_balance']));
  });

  it('enables the high-risk categories by default', () => {
    const plan = planRedactions(ocrOf(withNotification));
    for (const category of ['account_number', 'account_balance', 'email_address', 'notification_banner'] as const) {
      const regions = plan.regions.filter((r) => r.category === category);
      expect(regions.length).toBeGreaterThan(0);
      expect(regions.every((r) => r.enabled)).toBe(true);
    }
  });

  it('leaves the broker name off by default, since it is useful journal metadata', () => {
    const plan = planRedactions(
      ocrFromSpecs([['Pepperstone', 0.06, 0.1, 0.3, 0.02, 0.95]]),
    );
    const broker = plan.regions.find((r) => r.category === 'broker_identity');
    expect(broker).toBeDefined();
    expect(broker!.enabled).toBe(false);
  });

  it('does not redact ordinary chart prices', () => {
    const plan = planRedactions(
      ocrFromSpecs([
        ['1.08451', 0.8, 0.4, 0.14, 0.02, 0.95],
        ['1.08500', 0.8, 0.45, 0.14, 0.02, 0.95],
      ]),
    );
    // Only the mandatory status-bar strip should be present.
    expect(plan.regions).toHaveLength(1);
    expect(plan.regions[0].boundingBox.y).toBe(0);
  });

  it('does not redact a long number without account context', () => {
    // A bare 8-digit number on a chart is a timestamp or a volume, not a login.
    const plan = planRedactions(ocrFromSpecs([['20260517', 0.3, 0.8, 0.2, 0.02, 0.95]]));
    expect(plan.regions.filter((r) => r.category === 'account_number')).toHaveLength(0);
  });

  it('does redact a long number when account context is nearby', () => {
    const plan = planRedactions(
      ocrFromSpecs([
        ['Login', 0.06, 0.1, 0.14, 0.02, 0.95],
        ['50123456', 0.3, 0.1, 0.2, 0.02, 0.95],
      ]),
    );
    expect(plan.regions.some((r) => r.category === 'account_number')).toBe(true);
  });

  it('pads regions so glyph edges are fully covered', () => {
    const plan = planRedactions(ocrFromSpecs([['alex.doe@example.com', 0.2, 0.3, 0.3, 0.02, 0.95]]));
    const email = plan.regions.find((r) => r.category === 'email_address')!;
    expect(email.boundingBox.x).toBeLessThan(0.2);
    expect(email.boundingBox.height).toBeGreaterThan(0.02);
  });

  it('never produces a region outside the image bounds', () => {
    const plan = planRedactions(ocrOf(withNotification));
    for (const r of [...plan.regions, ...plan.manualRegions]) {
      expect(r.boundingBox.x).toBeGreaterThanOrEqual(0);
      expect(r.boundingBox.y).toBeGreaterThanOrEqual(0);
      expect(r.boundingBox.x + r.boundingBox.width).toBeLessThanOrEqual(1.0001);
      expect(r.boundingBox.y + r.boundingBox.height).toBeLessThanOrEqual(1.0001);
    }
  });

  it('handles an empty OCR result without throwing', () => {
    const plan = planRedactions(ocrFromSpecs([]));
    expect(plan.regions).toHaveLength(1); // status bar only
  });
});

describe('redactOcrResult', () => {
  it('removes sensitive lines from the text that leaves the device', () => {
    const ocr = ocrOf(withNotification);
    const plan = planRedactions(ocr);
    const redacted = redactOcrResult(ocr, plan);

    expect(redacted.fullText).not.toMatch(/50123456/);
    expect(redacted.fullText).not.toMatch(/alex\.doe@example\.com/);
    expect(redacted.fullText).not.toMatch(/are you free later/i);
    expect(redacted.fullText).not.toMatch(/10 000\.00/);
  });

  it('keeps the trading content that extraction actually needs', () => {
    const ocr = ocrOf(withNotification);
    const redacted = redactOcrResult(ocr, planRedactions(ocr));
    expect(redacted.fullText).toMatch(/EURUSD/);
    expect(redacted.fullText).toMatch(/buy 0\.10 at 1\.08451/);
  });

  it('removes balance and equity from the Trade tab', () => {
    const ocr = ocrOf(mtDarkPositions);
    const redacted = redactOcrResult(ocr, planRedactions(ocr));
    expect(redacted.fullText).not.toMatch(/Balance/i);
    expect(redacted.fullText).not.toMatch(/Equity/i);
    expect(redacted.fullText).not.toMatch(/Free Margin/i);
    // Position rows survive.
    expect(redacted.fullText).toMatch(/EURUSD/);
    expect(redacted.fullText).toMatch(/1\.08451/);
  });

  it('respects a disabled region', () => {
    const ocr = ocrFromSpecs([['Pepperstone', 0.06, 0.5, 0.3, 0.02, 0.95]]);
    const plan = planRedactions(ocr);
    // broker_identity is off by default, so the text stays.
    expect(redactOcrResult(ocr, plan).fullText).toMatch(/Pepperstone/);
  });

  it('applies a region the user turned on', () => {
    const ocr = ocrFromSpecs([['Pepperstone', 0.06, 0.5, 0.3, 0.02, 0.95]]);
    let plan = planRedactions(ocr);
    const index = plan.regions.findIndex((r) => r.category === 'broker_identity');
    plan = toggleRegion(plan, index, true);
    expect(redactOcrResult(ocr, plan).fullText).not.toMatch(/Pepperstone/);
  });

  it('applies a region the user drew by hand', () => {
    const ocr = ocrFromSpecs([['Something private', 0.1, 0.5, 0.4, 0.03, 0.95]]);
    let plan = planRedactions(ocr);
    plan = addManualRegion(plan, { x: 0.05, y: 0.48, width: 0.5, height: 0.07 });
    expect(redactOcrResult(ocr, plan).fullText).not.toMatch(/Something private/);
  });
});

describe('toggleRegion', () => {
  it('returns a new plan and does not mutate the original', () => {
    const plan = planRedactions(ocrOf(mtDarkPositions));
    const before = plan.regions[1].enabled;
    const next = toggleRegion(plan, 1, !before);
    expect(plan.regions[1].enabled).toBe(before);
    expect(next.regions[1].enabled).toBe(!before);
  });
});

describe('summarisePlan', () => {
  it('reports counts per category', () => {
    const summary = summarisePlan(planRedactions(ocrOf(withNotification)));
    const accountNumber = summary.find((s) => s.category === 'account_number');
    expect(accountNumber!.count).toBeGreaterThanOrEqual(1);
    expect(accountNumber!.enabled).toBe(accountNumber!.count);
  });
});

describe('assertSafeForUpload', () => {
  it('blocks upload when no derivative exists', () => {
    expect(assertSafeForUpload(planRedactions(ocrOf(mtLightChart)), false)).toMatch(/no redacted derivative/i);
  });

  it('blocks upload when a high-confidence region was turned off', () => {
    let plan = planRedactions(ocrOf(withNotification));
    const index = plan.regions.findIndex((r) => r.category === 'email_address');
    plan = toggleRegion(plan, index, false);
    expect(assertSafeForUpload(plan, true)).toMatch(/high-confidence sensitive region/i);
  });

  it('allows upload for a clean plan', () => {
    expect(assertSafeForUpload(planRedactions(ocrOf(mtLightChart)), true)).toBeNull();
  });

  it('does not block on the broker name, which is opt-in', () => {
    const ocr = ocrFromSpecs([['IC Markets', 0.06, 0.5, 0.3, 0.02, 0.95]]);
    expect(assertSafeForUpload(planRedactions(ocr), true)).toBeNull();
  });
});
