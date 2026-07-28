import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { supportedPlatforms } from '@core/adapters/registry';
import { ocrStatus } from '@/services/ocr';
import { isSupabaseConfigured } from '@/data/supabase';
import { Banner, Card, Screen, SectionHeader, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme/context';
import { Ionicons } from '@expo/vector-icons';
import { TOUCH_TARGET_MIN } from '@/ui/theme';

export default function SettingsScreen() {
  const { spacing } = useTheme();
  const ocr = ocrStatus();

  return (
    <Screen testID="settings-screen">
      {!isSupabaseConfigured() ? (
        <Banner
          tone="problem"
          title="Supabase is not configured"
          body="Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env.local, then restart the dev server. See the README."
          testID="settings-not-configured"
        />
      ) : null}

      <SectionHeader title="Privacy" />
      <View style={{ gap: spacing.sm }}>
        <Row
          icon="lock-closed-outline"
          label="Privacy mode"
          detail="Choose what leaves your device"
          onPress={() => router.push('/settings/privacy')}
          testID="settings-privacy"
        />
        <Row
          icon="analytics-outline"
          label="Analytics"
          detail="Off until you turn it on"
          onPress={() => router.push('/settings/privacy')}
          testID="settings-analytics"
        />
      </View>

      <SectionHeader title="Your data" />
      <View style={{ gap: spacing.sm }}>
        <Row
          icon="download-outline"
          label="Export everything"
          detail="A single file with every record Trace holds"
          onPress={() => router.push('/settings/data')}
          testID="settings-export"
        />
        <Row
          icon="trash-outline"
          label="Delete account and data"
          detail="Permanent, and it removes the images too"
          onPress={() => router.push('/settings/data')}
          testID="settings-delete"
        />
      </View>

      <SectionHeader title="On this device" />
      <Card testID="settings-ocr-status">
        <Text token="bodyStrong">Text recognition</Text>
        <Text token="callout" color="textSecondary">{ocr.engine}</Text>
        <Text token="caption" color="textSecondary">{ocr.explanation}</Text>
      </Card>

      <SectionHeader title="Supported platforms" />
      {supportedPlatforms().map((platform) => (
        <Card key={platform.id} testID={`settings-platform-${platform.id}`}>
          <Text token="bodyStrong">{platform.displayName}</Text>
          <Text token="caption" color="textSecondary">{`Parser ${platform.parserVersion}`}</Text>
          {/*
            Limitations are shown up front rather than buried in a help page.
            A user who knows the parser cannot see their broker's size column
            will not spend a week wondering why the field is always empty.
          */}
          {platform.knownLimitations.slice(0, 3).map((limitation) => (
            <Text key={limitation} token="caption" color="textSecondary">{`• ${limitation}`}</Text>
          ))}
        </Card>
      ))}

      <SectionHeader title="Other" />
      <View style={{ gap: spacing.sm }}>
        <Row
          icon="notifications-outline"
          label="Notifications"
          detail="Only useful confirmations. No reminders to come back."
          onPress={() => router.push('/settings/notifications')}
          testID="settings-notifications"
        />
        <Row
          icon="information-circle-outline"
          label="About Trace"
          detail="What this app is and is not"
          onPress={() => router.push('/settings/legal')}
          testID="settings-legal"
        />
      </View>

      <Text token="caption" color="textSecondary">
        Trace is an educational journaling and record-organization tool. It does not execute
        transactions or provide financial, investment, legal or tax advice. Extracted information may
        be incomplete or inaccurate and must be reviewed by you.
      </Text>
    </Screen>
  );
}

function Row({
  icon,
  label,
  detail,
  onPress,
  testID,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  detail: string;
  onPress: () => void;
  testID?: string;
}) {
  const { colors, spacing, radius } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={detail}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: TOUCH_TARGET_MIN,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        padding: spacing.lg,
        borderRadius: radius.md,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}
    >
      <Ionicons name={icon} size={22} color={colors.textSecondary} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text token="body">{label}</Text>
        <Text token="caption" color="textSecondary">{detail}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}
