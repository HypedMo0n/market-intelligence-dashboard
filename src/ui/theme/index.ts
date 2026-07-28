/**
 * Trace design tokens.
 *
 * Deliberate absences, all of them product decisions rather than oversights:
 *
 *   - No green-means-good. Green is not in the palette at all, because Trace
 *     records outcomes it must not editorialise about.
 *   - Red appears once, muted, and only for an extraction conflict or an error.
 *     Never for a losing trade, never for an overdue item.
 *   - No gradients, no glow, no neon. A journal read at 2am should be calm.
 *   - Status is never carried by colour alone: every state has an icon and a
 *     word, so it survives colour-blindness and greyscale.
 *
 * All contrast pairs below are checked by `theme.test.ts` against WCAG AA.
 */

export type ColorScheme = 'light' | 'dark';

export interface Palette {
  /** Page background. */
  background: string;
  /** Cards and raised surfaces. */
  surface: string;
  /** Pressed / hovered surface. */
  surfacePressed: string;
  /** Subtle fills: input backgrounds, chips. */
  subtle: string;
  border: string;
  borderStrong: string;

  text: string;
  textSecondary: string;
  /** Only for text on a filled accent surface. */
  textInverse: string;
  textDisabled: string;

  /** Primary action. A restrained slate blue, never a "buy" colour. */
  accent: string;
  accentPressed: string;
  accentSubtle: string;

  /** Semantic status colours. */
  verified: string;
  verifiedSubtle: string;
  needsConfirmation: string;
  needsConfirmationSubtle: string;
  missing: string;
  missingSubtle: string;
  conflict: string;
  conflictSubtle: string;

  /** Focus ring, for keyboard and switch-control navigation. */
  focus: string;
  /** Scrim behind modals. */
  scrim: string;
}

const light: Palette = {
  background: '#F7F7F5',
  surface: '#FFFFFF',
  surfacePressed: '#F0F0EE',
  subtle: '#F2F2F0',
  border: '#E2E2DE',
  borderStrong: '#C9C9C3',

  text: '#1A1A18',
  textSecondary: '#5C5C57',
  textInverse: '#FFFFFF',
  textDisabled: '#8A8A83',

  accent: '#3A5A7A',
  accentPressed: '#2E4763',
  accentSubtle: '#EAF0F6',

  // Neutral blue: "we read this and we are confident", not "this went well".
  verified: '#2F5D8A',
  verifiedSubtle: '#E9F0F7',
  // Amber: "this needs you", not "warning, something is wrong".
  needsConfirmation: '#8A6100',
  needsConfirmationSubtle: '#FBF3E0',
  // Grey: genuinely absent. Never styled as a problem.
  missing: '#6B6B66',
  missingSubtle: '#F0F0EE',
  // Muted red, reserved for conflicts and errors only.
  conflict: '#8C3A34',
  conflictSubtle: '#F9ECEB',

  focus: '#3A5A7A',
  scrim: 'rgba(26, 26, 24, 0.45)',
};

const dark: Palette = {
  background: '#131312',
  surface: '#1C1C1B',
  surfacePressed: '#252523',
  subtle: '#222221',
  border: '#32322F',
  borderStrong: '#4A4A46',

  text: '#F2F2EF',
  textSecondary: '#A8A8A1',
  textInverse: '#131312',
  textDisabled: '#6E6E68',

  accent: '#8FB4D9',
  accentPressed: '#A5C4E3',
  accentSubtle: '#1E2A36',

  verified: '#8FB4D9',
  verifiedSubtle: '#1B2733',
  needsConfirmation: '#E0B355',
  needsConfirmationSubtle: '#2E2617',
  missing: '#9A9A93',
  missingSubtle: '#242422',
  conflict: '#E09189',
  conflictSubtle: '#301E1C',

  focus: '#8FB4D9',
  scrim: 'rgba(0, 0, 0, 0.6)',
};

export const palettes: Record<ColorScheme, Palette> = { light, dark };

/**
 * Spacing scale. A 4pt base, with names rather than numbers so a layout
 * decision is legible in review.
 */
export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 20,
  pill: 999,
} as const;

/**
 * Minimum interactive size.
 *
 * 48pt rather than Apple's 44pt minimum: Trace is used one-handed, often while
 * distracted, and a missed tap in a confirmation queue costs an undo.
 */
export const TOUCH_TARGET_MIN = 48;

/**
 * Type scale in points at the default Dynamic Type setting.
 *
 * Sizes are multiplied by the OS font scale at render time (see `useTypography`),
 * and every one of them is allowed to grow — nothing in Trace is a fixed-height
 * text container.
 */
export const typeScale = {
  display: { size: 30, lineHeight: 36, weight: '600' as const, letterSpacing: -0.4 },
  title: { size: 22, lineHeight: 28, weight: '600' as const, letterSpacing: -0.2 },
  heading: { size: 17, lineHeight: 23, weight: '600' as const, letterSpacing: 0 },
  body: { size: 16, lineHeight: 24, weight: '400' as const, letterSpacing: 0 },
  bodyStrong: { size: 16, lineHeight: 24, weight: '600' as const, letterSpacing: 0 },
  callout: { size: 15, lineHeight: 21, weight: '400' as const, letterSpacing: 0 },
  caption: { size: 13, lineHeight: 18, weight: '400' as const, letterSpacing: 0.1 },
  /** Prices and raw extracted values, so digits align between rows. */
  mono: { size: 15, lineHeight: 21, weight: '500' as const, letterSpacing: 0 },
} as const;

export type TypeToken = keyof typeof typeScale;

/**
 * Motion durations. Every one of these collapses to 0 under reduced motion —
 * see `useMotion`.
 */
export interface MotionDurations {
  instant: number;
  fast: number;
  base: number;
  slow: number;
}

export const motion: MotionDurations = {
  instant: 0,
  fast: 120,
  base: 200,
  slow: 320,
};

/** Every duration collapsed to zero. Returned when reduced motion is on. */
export const noMotion: MotionDurations = { instant: 0, fast: 0, base: 0, slow: 0 };

// ---------------------------------------------------------------------------
// Status presentation
// ---------------------------------------------------------------------------

export type StatusKind = 'verified' | 'needs_confirmation' | 'missing' | 'conflict';

export interface StatusPresentation {
  /** Always shown. Colour is never the only signal. */
  label: string;
  /** Ionicons name. Distinct shapes, not just distinct colours. */
  icon: 'checkmark-circle-outline' | 'help-circle-outline' | 'remove-circle-outline' | 'alert-circle-outline';
  color: keyof Palette;
  background: keyof Palette;
  /** Read by VoiceOver/TalkBack in place of the visual treatment. */
  accessibilityLabel: string;
}

export const STATUS_PRESENTATION: Record<StatusKind, StatusPresentation> = {
  verified: {
    label: 'Read from screen',
    icon: 'checkmark-circle-outline',
    color: 'verified',
    background: 'verifiedSubtle',
    accessibilityLabel: 'Read from the screenshot',
  },
  needs_confirmation: {
    label: 'Check this',
    icon: 'help-circle-outline',
    color: 'needsConfirmation',
    background: 'needsConfirmationSubtle',
    accessibilityLabel: 'Needs your confirmation',
  },
  missing: {
    label: 'Not visible',
    icon: 'remove-circle-outline',
    color: 'missing',
    background: 'missingSubtle',
    accessibilityLabel: 'Not visible in the screenshot',
  },
  conflict: {
    label: 'Two readings',
    icon: 'alert-circle-outline',
    color: 'conflict',
    background: 'conflictSubtle',
    accessibilityLabel: 'Two different readings, please choose',
  },
};

// ---------------------------------------------------------------------------
// Contrast
// ---------------------------------------------------------------------------

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '');
  const full = normalized.length === 3
    ? normalized.split('').map((c) => c + c).join('')
    : normalized;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.1 contrast ratio, 1..21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

export const WCAG_AA_NORMAL = 4.5;
export const WCAG_AA_LARGE = 3;
