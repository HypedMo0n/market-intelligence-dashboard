import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { AccessibilityInfo, useColorScheme, useWindowDimensions } from 'react-native';
import { useEffect, useState } from 'react';
import { motion, noMotion, palettes, radius, spacing, typeScale, type ColorScheme, type MotionDurations, type Palette, type TypeToken } from './index';

/**
 * Theme, type scaling and motion preferences.
 *
 * Three accessibility behaviours are wired in here rather than left to each
 * screen, because a screen that forgets one is indistinguishable from a screen
 * that chose not to have it:
 *
 *   - Dynamic Type: `useTypography` multiplies by the OS font scale, capped so
 *     a 3x setting does not push a button label off screen entirely.
 *   - Reduced motion: `useMotion` returns zero durations, so animation code
 *     needs no conditionals at the call site.
 *   - Colour scheme: follows the system, including live changes.
 */

interface ThemeValue {
  scheme: ColorScheme;
  colors: Palette;
  spacing: typeof spacing;
  radius: typeof radius;
  /** True when the user asked for reduced motion. */
  reduceMotion: boolean;
  /** True when a screen reader is running; some affordances change. */
  screenReaderEnabled: boolean;
  /** OS text scale, clamped to a range the layouts can actually accommodate. */
  fontScale: number;
}

const ThemeContext = createContext<ThemeValue | null>(null);

/**
 * Font scale is clamped rather than followed exactly.
 *
 * Below 0.85 the app becomes hard to hit; above 2.0 a two-line button label
 * becomes six lines and the layout stops being usable at all. Users who need
 * more than 2x are better served by the system zoom, which scales everything.
 */
const MIN_FONT_SCALE = 0.85;
const MAX_FONT_SCALE = 2.0;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const { fontScale } = useWindowDimensions();
  const [reduceMotion, setReduceMotion] = useState(false);
  const [screenReaderEnabled, setScreenReaderEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;

    AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (!cancelled) setReduceMotion(value);
    });
    AccessibilityInfo.isScreenReaderEnabled().then((value) => {
      if (!cancelled) setScreenReaderEnabled(value);
    });

    const motionSub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    const readerSub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReaderEnabled);

    return () => {
      cancelled = true;
      motionSub.remove();
      readerSub.remove();
    };
  }, []);

  const value = useMemo<ThemeValue>(() => {
    const scheme: ColorScheme = systemScheme === 'dark' ? 'dark' : 'light';
    return {
      scheme,
      colors: palettes[scheme],
      spacing,
      radius,
      reduceMotion,
      screenReaderEnabled,
      fontScale: Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, fontScale || 1)),
    };
  }, [systemScheme, reduceMotion, screenReaderEnabled, fontScale]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>.');
  return value;
}

/** Type token scaled by the user's Dynamic Type setting. */
export function useTypography(token: TypeToken) {
  const { fontScale } = useTheme();
  const base = typeScale[token];
  return {
    fontSize: Math.round(base.size * fontScale),
    lineHeight: Math.round(base.lineHeight * fontScale),
    fontWeight: base.weight,
    letterSpacing: base.letterSpacing,
  };
}

/**
 * Motion durations that collapse to zero under reduced motion.
 *
 * Returning zero rather than skipping the animation keeps the same code path in
 * both cases, so a reduced-motion user cannot hit a state transition that only
 * the animated path performs.
 */
export function useMotion(): MotionDurations {
  const { reduceMotion } = useTheme();
  return useMemo(() => (reduceMotion ? noMotion : motion), [reduceMotion]);
}
