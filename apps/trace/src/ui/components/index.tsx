import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { STATUS_PRESENTATION, TOUCH_TARGET_MIN, type StatusKind, type TypeToken } from '../theme';
import { useTheme, useTypography } from '../theme/context';

/**
 * Trace UI primitives.
 *
 * Every component here bakes in the accessibility behaviour that would
 * otherwise have to be remembered on each use: minimum touch targets, screen
 * reader labels, and status that is never communicated by colour alone.
 */

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

export function Text({
  token = 'body',
  color = 'text',
  style,
  children,
  ...props
}: {
  token?: TypeToken;
  color?: 'text' | 'textSecondary' | 'textInverse' | 'textDisabled' | 'accent' | 'verified' | 'needsConfirmation' | 'missing' | 'conflict';
  style?: StyleProp<TextStyle>;
  children: ReactNode;
} & Omit<React.ComponentProps<typeof RNText>, 'style' | 'children'>) {
  const { colors } = useTheme();
  const typography = useTypography(token);
  return (
    <RNText
      // Never cap scaling: Dynamic Type is already clamped in the provider, and
      // a second cap here would silently ignore a user's setting.
      style={[typography, { color: colors[color] }, style]}
      {...props}
    >
      {children}
    </RNText>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

export function Screen({
  children,
  scroll = true,
  padded = true,
  testID,
}: {
  children: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  testID?: string;
}) {
  const { colors, spacing } = useTheme();
  const content = (
    <View style={padded ? { padding: spacing.lg, gap: spacing.lg } : undefined}>{children}</View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']} testID={testID}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={{ paddingBottom: spacing.xxxl }}
          keyboardShouldPersistTaps="handled"
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'destructive';

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled,
  loading,
  accessibilityHint,
  testID,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, spacing, radius } = useTheme();
  const typography = useTypography('bodyStrong');

  const palette: Record<ButtonVariant, { bg: string; fg: string; border: string }> = {
    primary: { bg: colors.accent, fg: colors.textInverse, border: colors.accent },
    secondary: { bg: colors.surface, fg: colors.text, border: colors.borderStrong },
    quiet: { bg: 'transparent', fg: colors.accent, border: 'transparent' },
    destructive: { bg: colors.conflictSubtle, fg: colors.conflict, border: colors.conflict },
  };
  const { bg, fg, border } = palette[variant];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!loading }}
      testID={testID}
      style={({ pressed }) => [
        {
          minHeight: TOUCH_TARGET_MIN,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: pressed && variant !== 'quiet' ? colors.surfacePressed : bg,
          opacity: disabled ? 0.5 : 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: spacing.sm,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={typography.fontSize + 2} color={fg} /> : null}
          <RNText style={[typography, { color: fg, textAlign: 'center', flexShrink: 1 }]}>{label}</RNText>
        </>
      )}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

export function Card({
  children,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
}: {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  const { colors, spacing, radius } = useTheme();
  const base: ViewStyle = {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.sm,
  };

  if (!onPress) return <View style={base} testID={testID}>{children}</View>;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      testID={testID}
      style={({ pressed }) => [base, { backgroundColor: pressed ? colors.surfacePressed : colors.surface }]}
    >
      {children}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// StatusPill
// ---------------------------------------------------------------------------

/**
 * A status indicator carrying an icon, a word and a colour — in that order of
 * importance. Readable in greyscale and by a screen reader.
 */
export function StatusPill({ status, testID }: { status: StatusKind; testID?: string }) {
  const { colors, spacing, radius } = useTheme();
  const typography = useTypography('caption');
  const presentation = STATUS_PRESENTATION[status];

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={presentation.accessibilityLabel}
      testID={testID}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.xs,
        paddingHorizontal: spacing.sm,
        paddingVertical: spacing.xs,
        borderRadius: radius.pill,
        backgroundColor: colors[presentation.background],
        alignSelf: 'flex-start',
      }}
    >
      <Ionicons name={presentation.icon} size={typography.fontSize} color={colors[presentation.color]} />
      <RNText style={[typography, { color: colors[presentation.color] }]}>{presentation.label}</RNText>
    </View>
  );
}

// ---------------------------------------------------------------------------
// FieldRow
// ---------------------------------------------------------------------------

/**
 * One extracted field. The value and its status always appear together — there
 * is no rendering path that shows a number without saying where it came from.
 */
export function FieldRow({
  label,
  value,
  status,
  evidence,
  onPress,
  testID,
}: {
  label: string;
  value: string;
  status: StatusKind;
  evidence?: string;
  onPress?: () => void;
  testID?: string;
}) {
  const { colors, spacing } = useTheme();
  const presentation = STATUS_PRESENTATION[status];

  const body = (
    <View style={{ gap: spacing.xs, paddingVertical: spacing.sm, minHeight: TOUCH_TARGET_MIN, justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md }}>
        <Text token="callout" color="textSecondary" style={{ flexShrink: 1 }}>{label}</Text>
        <Text
          token="mono"
          color={status === 'missing' ? 'missing' : 'text'}
          style={{ flexShrink: 1, textAlign: 'right' }}
        >
          {value}
        </Text>
      </View>
      <StatusPill status={status} />
      {evidence ? (
        <Text token="caption" color="textSecondary">{evidence}</Text>
      ) : null}
    </View>
  );

  if (!onPress) {
    return (
      <View
        accessible
        accessibilityLabel={`${label}: ${value}. ${presentation.accessibilityLabel}.`}
        testID={testID}
      >
        {body}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}. ${presentation.accessibilityLabel}.`}
      accessibilityHint="Opens this field so you can change it"
      testID={testID}
      style={({ pressed }) => ({ backgroundColor: pressed ? colors.surfacePressed : 'transparent' })}
    >
      {body}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

/**
 * An empty state is a destination, not a failure.
 *
 * "Nothing needs you right now" is the single most important sentence in Trace
 * for its intended users: it ends the loop instead of implying more work.
 */
export function EmptyState({
  icon = 'checkmark-circle-outline',
  title,
  body,
  action,
  testID,
}: {
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  title: string;
  body: string;
  action?: { label: string; onPress: () => void };
  testID?: string;
}) {
  const { colors, spacing } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${title}. ${body}`}
      testID={testID}
      style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xxxl, paddingHorizontal: spacing.lg }}
    >
      <Ionicons name={icon} size={40} color={colors.textSecondary} />
      <Text token="title" style={{ textAlign: 'center' }}>{title}</Text>
      <Text token="body" color="textSecondary" style={{ textAlign: 'center' }}>{body}</Text>
      {action ? <Button label={action.label} onPress={action.onPress} variant="secondary" /> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

/**
 * An inline message. Every banner must name what happened AND the safest next
 * action, which is why `body` and `action` are both part of the contract.
 */
export function Banner({
  tone = 'info',
  title,
  body,
  action,
  testID,
}: {
  tone?: 'info' | 'attention' | 'problem';
  title: string;
  body: string;
  action?: { label: string; onPress: () => void };
  testID?: string;
}) {
  const { colors, spacing, radius } = useTheme();
  const toneMap = {
    info: { bg: colors.accentSubtle, fg: colors.accent, icon: 'information-circle-outline' as const },
    attention: { bg: colors.needsConfirmationSubtle, fg: colors.needsConfirmation, icon: 'help-circle-outline' as const },
    problem: { bg: colors.conflictSubtle, fg: colors.conflict, icon: 'alert-circle-outline' as const },
  };
  const { bg, fg, icon } = toneMap[tone];

  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLabel={`${title}. ${body}`}
      testID={testID}
      style={{ backgroundColor: bg, borderRadius: radius.md, padding: spacing.lg, gap: spacing.sm }}
    >
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
        <Ionicons name={icon} size={20} color={fg} />
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Text token="bodyStrong">{title}</Text>
          <Text token="callout" color="textSecondary">{body}</Text>
        </View>
      </View>
      {action ? <Button label={action.label} onPress={action.onPress} variant="secondary" /> : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// SectionHeader
// ---------------------------------------------------------------------------

export function SectionHeader({ title, count }: { title: string; count?: number }) {
  const { spacing } = useTheme();
  return (
    <View
      accessibilityRole="header"
      style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, marginTop: spacing.sm }}
    >
      <Text token="heading">{title}</Text>
      {typeof count === 'number' ? (
        <Text token="caption" color="textSecondary">{count}</Text>
      ) : null}
    </View>
  );
}

/**
 * Progress through a bounded review burst.
 *
 * Shown as "3 of 7", never as a percentage and never as a bar that fills
 * indefinitely: the point is that the end is visible from the start.
 */
export function BurstProgress({ index, total }: { index: number; total: number }) {
  const { colors, spacing, radius } = useTheme();
  const safeTotal = Math.max(total, 1);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Item ${Math.min(index + 1, total)} of ${total}`}
      accessibilityValue={{ min: 0, max: total, now: index }}
      style={{ gap: spacing.xs }}
    >
      <Text token="caption" color="textSecondary">{`${Math.min(index + 1, total)} of ${total}`}</Text>
      <View style={{ flexDirection: 'row', gap: spacing.xxs }}>
        {Array.from({ length: total }).map((_, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: 4,
              borderRadius: radius.pill,
              backgroundColor: i < index ? colors.accent : colors.border,
            }}
          />
        ))}
      </View>
      {safeTotal > 0 ? null : null}
    </View>
  );
}
