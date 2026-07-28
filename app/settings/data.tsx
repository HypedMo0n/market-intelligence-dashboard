import { useState } from 'react';
import { TextInput } from 'react-native';
import { DELETION_STORAGE_PREFIXES, DELETION_TARGETS } from '@core/export';
import { Banner, Button, Card, Screen, SectionHeader, Text } from '@/ui/components';
import { TOUCH_TARGET_MIN } from '@/ui/theme';
import { useTheme } from '@/ui/theme/context';

/**
 * Export and deletion.
 *
 * Deletion uses a typed confirmation rather than a two-button dialog. That is a
 * deliberate exception to Trace's usual "undo instead of confirm" rule: this is
 * the one action that genuinely cannot be undone, and it is exactly the action
 * an impulsive tap should not be able to complete.
 */
export default function DataSettingsScreen() {
  const { colors, radius, spacing } = useTheme();
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Screen testID="data-screen">
      <Text token="display">Your data</Text>

      <SectionHeader title="Export" />
      <Card testID="data-export-card">
        <Text token="body">
          Your export is a single file containing every record Trace holds for you: screenshots,
          the original extraction for each one, every correction you made, sessions, timelines,
          voice notes and transcripts, your rules, your consent history, and your audit trail.
        </Text>
        <Text token="caption" color="textSecondary">
          It includes a plain-text README explaining what each field means, so the data is readable
          without Trace.
        </Text>
        <Button
          label="Export everything"
          icon="download-outline"
          onPress={() => setBusy(true)}
          loading={busy}
          testID="data-export-button"
        />
      </Card>

      <SectionHeader title="Delete everything" />
      <Banner
        tone="problem"
        title="This cannot be undone"
        body="Deleting removes your account, every screenshot, every session, every correction, and all stored images. Export first if you want to keep a copy."
        testID="data-delete-warning"
      />

      <Card testID="data-delete-card">
        <Text token="bodyStrong">What gets deleted</Text>
        <Text token="caption" color="textSecondary">
          {`${DELETION_TARGETS.length} database tables and ${DELETION_STORAGE_PREFIXES.length} storage locations: ${DELETION_STORAGE_PREFIXES.join(', ')}.`}
        </Text>
        <Text token="caption" color="textSecondary">
          One thing is kept: an anonymised record that a deletion happened, with no link to you. That
          is what lets us prove the deletion actually ran.
        </Text>

        <Text token="body">Type DELETE to confirm.</Text>
        <TextInput
          value={confirmation}
          onChangeText={setConfirmation}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="DELETE"
          placeholderTextColor={colors.textDisabled}
          accessibilityLabel="Type DELETE to confirm account deletion"
          accessibilityHint="The delete button stays disabled until this matches exactly"
          testID="data-delete-confirmation"
          style={{
            minHeight: TOUCH_TARGET_MIN,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
            color: colors.text,
            fontSize: 16,
          }}
        />
        <Button
          label="Delete my account and all data"
          variant="destructive"
          disabled={confirmation !== 'DELETE'}
          onPress={() => setBusy(true)}
          accessibilityHint="Permanently removes your account and everything in it"
          testID="data-delete-button"
        />
      </Card>
    </Screen>
  );
}
