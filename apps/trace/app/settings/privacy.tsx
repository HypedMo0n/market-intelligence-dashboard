import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ocrStatus } from '@/services/ocr';
import { Banner, Card, Screen, SectionHeader, Text } from '@/ui/components';
import { TOUCH_TARGET_MIN } from '@/ui/theme';
import { useTheme } from '@/ui/theme/context';

type PrivacyMode = 'on_device_only' | 'redacted_upload' | 'redacted_upload_with_encrypted_original';

const MODES: { id: PrivacyMode; label: string; body: string; tradeoff: string }[] = [
  {
    id: 'on_device_only',
    label: 'Stay on this device',
    body: 'Nothing is uploaded. Screenshots are read and organised entirely on your phone.',
    // Every option states its cost. A privacy choice presented without its
    // trade-off is not really a choice.
    tradeoff: 'Trace cannot help when a screen is hard to read, so more fields will be recorded as missing. Your journal does not sync to another device.',
  },
  {
    id: 'redacted_upload',
    label: 'Upload the covered copy only',
    body: 'The version with sensitive areas blacked out is uploaded. Your original never leaves this device.',
    tradeoff: 'Trace can help with unclear screens, and your journal syncs. The covered copy is stored on the server.',
  },
  {
    id: 'redacted_upload_with_encrypted_original',
    label: 'Also back up my originals, encrypted',
    body: 'The covered copy is used for processing, and your original is stored encrypted so you can restore it.',
    tradeoff: 'Uses more storage, and your original images exist on the server in encrypted form.',
  },
];

export default function PrivacySettingsScreen() {
  const { colors, spacing, radius } = useTheme();
  const [mode, setMode] = useState<PrivacyMode>('redacted_upload');
  const [deleteOriginal, setDeleteOriginal] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [crashReports, setCrashReports] = useState(false);
  const ocr = ocrStatus();

  return (
    <Screen testID="privacy-screen">
      <Text token="display">Privacy</Text>

      <SectionHeader title="What leaves your device" />
      {MODES.map((option) => (
        <Pressable
          key={option.id}
          accessibilityRole="radio"
          accessibilityState={{ selected: mode === option.id }}
          accessibilityLabel={option.label}
          accessibilityHint={`${option.body} ${option.tradeoff}`}
          testID={`privacy-mode-${option.id}`}
          onPress={() => setMode(option.id)}
          style={({ pressed }) => ({
            backgroundColor: pressed ? colors.surfacePressed : colors.surface,
            borderRadius: radius.lg,
            borderWidth: mode === option.id ? 2 : 1,
            borderColor: mode === option.id ? colors.accent : colors.border,
            padding: spacing.lg,
            gap: spacing.xs,
            minHeight: TOUCH_TARGET_MIN,
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons
              name={mode === option.id ? 'radio-button-on' : 'radio-button-off'}
              size={20}
              color={mode === option.id ? colors.accent : colors.textSecondary}
            />
            <Text token="bodyStrong" style={{ flex: 1 }}>{option.label}</Text>
          </View>
          <Text token="callout" color="textSecondary">{option.body}</Text>
          <Text token="caption" color="needsConfirmation">{option.tradeoff}</Text>
        </Pressable>
      ))}

      {mode === 'on_device_only' && !ocr.available ? (
        <Banner
          tone="attention"
          title="On-device only needs text recognition"
          body={`${ocr.explanation} Until then, screenshots are saved but nothing is read from them.`}
          testID="privacy-ocr-warning"
        />
      ) : null}

      <SectionHeader title="Originals on this device" />
      <Toggle
        label="Delete the original after reading it"
        detail="Trace removes its copy of the image once it has extracted what it can. Your photo library is untouched."
        value={deleteOriginal}
        onToggle={setDeleteOriginal}
        testID="privacy-delete-original"
      />

      <SectionHeader title="Optional sharing" />
      <Toggle
        label="Product analytics"
        detail="Sends a fixed list of events like 'a screenshot was processed'. Never prices, instruments, notes or image contents."
        value={analytics}
        onToggle={setAnalytics}
        testID="privacy-analytics"
      />
      <Toggle
        label="Crash reports"
        detail="Sends crash diagnostics with financial and personal details stripped out first."
        value={crashReports}
        onToggle={setCrashReports}
        testID="privacy-crash"
      />

      <Card testID="privacy-training">
        <Text token="bodyStrong">Model training</Text>
        <Text token="callout" color="textSecondary">
          Trace does not use your screenshots, voice recordings, extracted text or journal content to
          train models. If that ever changes, it will require a separate, explicit opt-in that you can
          withdraw at any time.
        </Text>
      </Card>

      <Text token="caption" color="textSecondary">
        Changing any of these is recorded in your audit trail, which you can see in your data export.
      </Text>
    </Screen>
  );
}

function Toggle({
  label,
  detail,
  value,
  onToggle,
  testID,
}: {
  label: string;
  detail: string;
  value: boolean;
  onToggle: (next: boolean) => void;
  testID?: string;
}) {
  const { colors, spacing, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      accessibilityHint={detail}
      testID={testID}
      onPress={() => onToggle(!value)}
      style={({ pressed }) => ({
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
        borderRadius: radius.md,
        padding: spacing.lg,
        gap: spacing.xs,
        minHeight: TOUCH_TARGET_MIN,
        flexDirection: 'row',
        alignItems: 'flex-start',
      })}
    >
      <Ionicons
        name={value ? 'checkbox-outline' : 'square-outline'}
        size={22}
        color={value ? colors.accent : colors.textSecondary}
        style={{ marginRight: spacing.md }}
      />
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <Text token="body">{label}</Text>
        <Text token="caption" color="textSecondary">{detail}</Text>
      </View>
    </Pressable>
  );
}
