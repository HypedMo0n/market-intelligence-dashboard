/**
 * Accessibility guarantees of the design system.
 *
 * These are not style opinions — they are the things that break the app for
 * real people if they regress, so they are asserted rather than reviewed.
 */

import {
  contrastRatio,
  palettes,
  STATUS_PRESENTATION,
  TOUCH_TARGET_MIN,
  typeScale,
  WCAG_AA_LARGE,
  WCAG_AA_NORMAL,
  type ColorScheme,
} from '@/ui/theme';

const SCHEMES: ColorScheme[] = ['light', 'dark'];

describe.each(SCHEMES)('%s theme contrast', (scheme) => {
  const p = palettes[scheme];

  it('body text on the page background meets AA', () => {
    expect(contrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
  });

  it('body text on a card meets AA', () => {
    expect(contrastRatio(p.text, p.surface)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
  });

  it('secondary text meets AA on both surfaces', () => {
    expect(contrastRatio(p.textSecondary, p.background)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
    expect(contrastRatio(p.textSecondary, p.surface)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
  });

  it('text on the accent colour meets AA', () => {
    expect(contrastRatio(p.textInverse, p.accent)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
  });

  it.each(['verified', 'needsConfirmation', 'missing', 'conflict'] as const)(
    '%s status text meets AA on its own subtle background',
    (key) => {
      const subtle = `${key}Subtle` as keyof typeof p;
      expect(contrastRatio(p[key], p[subtle] as string)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
    },
  );

  it.each(['verified', 'needsConfirmation', 'missing', 'conflict'] as const)(
    '%s status text meets AA on a card',
    (key) => {
      expect(contrastRatio(p[key], p.surface)).toBeGreaterThanOrEqual(WCAG_AA_NORMAL);
    },
  );

  it('borders are distinguishable from their surface', () => {
    // Not a text ratio, but a border below 1.4:1 is invisible to many users.
    expect(contrastRatio(p.border, p.surface)).toBeGreaterThan(1.1);
    expect(contrastRatio(p.borderStrong, p.surface)).toBeGreaterThan(1.4);
  });

  it('the focus ring is visible against every surface', () => {
    expect(contrastRatio(p.focus, p.background)).toBeGreaterThanOrEqual(WCAG_AA_LARGE);
    expect(contrastRatio(p.focus, p.surface)).toBeGreaterThanOrEqual(WCAG_AA_LARGE);
  });
});

describe('palette content rules', () => {
  it('contains no green, so an outcome is never coloured as good', () => {
    // A green hue is roughly 75–165 degrees. Nothing in the palette may sit there.
    for (const scheme of SCHEMES) {
      for (const [name, value] of Object.entries(palettes[scheme])) {
        if (!value.startsWith('#')) continue;
        const hue = hueOf(value);
        const isGreen = hue >= 75 && hue <= 165 && saturationOf(value) > 0.15;
        expect(`${scheme}.${name} hue=${Math.round(hue)} green=${isGreen}`).toContain('green=false');
      }
    }
  });

  it('uses red only for conflict', () => {
    for (const scheme of SCHEMES) {
      for (const [name, value] of Object.entries(palettes[scheme])) {
        if (!value.startsWith('#')) continue;
        const hue = hueOf(value);
        const isRed = (hue <= 20 || hue >= 340) && saturationOf(value) > 0.25;
        if (isRed) expect(name.toLowerCase()).toContain('conflict');
      }
    }
  });
});

describe('status presentation', () => {
  it('gives every status a word and an icon, not just a colour', () => {
    for (const status of Object.values(STATUS_PRESENTATION)) {
      expect(status.label.length).toBeGreaterThan(0);
      expect(status.icon.length).toBeGreaterThan(0);
      expect(status.accessibilityLabel.length).toBeGreaterThan(0);
    }
  });

  it('gives every status a distinct icon', () => {
    const icons = Object.values(STATUS_PRESENTATION).map((s) => s.icon);
    expect(new Set(icons).size).toBe(icons.length);
  });

  it('gives every status a distinct label', () => {
    const labels = Object.values(STATUS_PRESENTATION).map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('never describes a status in terms of good or bad', () => {
    for (const status of Object.values(STATUS_PRESENTATION)) {
      const text = `${status.label} ${status.accessibilityLabel}`.toLowerCase();
      for (const word of ['good', 'bad', 'success', 'fail', 'error', 'win', 'loss', 'profit']) {
        expect(text).not.toContain(word);
      }
    }
  });

  it('describes "missing" neutrally rather than as a problem', () => {
    expect(STATUS_PRESENTATION.missing.label).toBe('Not visible');
    expect(STATUS_PRESENTATION.missing.color).toBe('missing');
  });
});

describe('sizing', () => {
  it('sets a touch target at or above the platform minimum', () => {
    expect(TOUCH_TARGET_MIN).toBeGreaterThanOrEqual(44);
  });

  it('gives every type token a line height with room to breathe', () => {
    for (const [name, token] of Object.entries(typeScale)) {
      expect(`${name}:${token.lineHeight >= token.size * 1.2}`).toContain('true');
    }
  });

  it('keeps body text at 16pt or larger', () => {
    expect(typeScale.body.size).toBeGreaterThanOrEqual(16);
  });
});

// --- helpers ---------------------------------------------------------------

function rgb(hex: string): [number, number, number] {
  const n = hex.replace('#', '');
  const full = n.length === 3 ? n.split('').map((c) => c + c).join('') : n;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function hueOf(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let hue: number;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  hue *= 60;
  return hue < 0 ? hue + 360 : hue;
}

function saturationOf(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === 0) return 0;
  return (max - min) / max;
}
