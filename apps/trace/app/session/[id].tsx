import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useSessionDetailQuery } from '@/data/queries/sessions';
import { Card, EmptyState, Screen, SectionHeader, StatusPill, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme/context';
import type { StatusKind } from '@/ui/theme';
import type { VerificationState } from '@core/types';

/**
 * Session timeline.
 *
 * Vertical, chronological, and append-only. The most important property is that
 * an original extraction and a later correction both appear — in that order —
 * so the record shows what Trace read AND what the user said it should be.
 * Neither is ever replaced by the other.
 */
export default function SessionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { spacing } = useTheme();
  const { data, isLoading } = useSessionDetailQuery(id ?? '');

  if (isLoading) {
    return (
      <Screen testID="session-screen">
        <Text token="body" color="textSecondary">Loading…</Text>
      </Screen>
    );
  }

  if (!data) {
    return (
      <Screen testID="session-screen">
        <EmptyState
          icon="help-circle-outline"
          title="Session not found"
          body="This session may have been deleted, or it belongs to a different account."
          testID="session-missing"
        />
      </Screen>
    );
  }

  return (
    <Screen testID="session-screen">
      <Text token="display">{data.instrument ?? 'Instrument not confirmed'}</Text>

      <Card testID="session-completion">
        <Text token="heading">{data.complete ? 'Final state recorded' : 'Still open'}</Text>
        {data.requirements.map((requirement) => (
          <View
            key={requirement.key}
            accessible
            accessibilityLabel={`${requirement.label}: ${requirement.met ? 'done' : 'not yet'}. ${requirement.detail}`}
            style={{ paddingVertical: spacing.xs }}
          >
            <Text token="callout" color={requirement.met ? 'verified' : 'textSecondary'}>
              {`${requirement.met ? '✓' : '○'} ${requirement.label}`}
            </Text>
            <Text token="caption" color="textSecondary">{requirement.detail}</Text>
          </View>
        ))}
        {/* One next step, never a checklist of four things to do. */}
        {data.nextStep ? (
          <Text token="bodyStrong" color="needsConfirmation">{`Next: ${data.nextStep.label}`}</Text>
        ) : null}
      </Card>

      <SectionHeader title="Timeline" />

      {data.timeline.map((entry) => (
        <Card key={entry.id} testID={`timeline-${entry.kind}`}>
          <Text token="bodyStrong">{entry.title}</Text>
          {entry.body ? <Text token="callout" color="textSecondary">{entry.body}</Text> : null}

          {entry.fields?.map((field) => (
            <View
              key={field.key}
              accessible
              accessibilityLabel={`${field.label}: ${field.display}`}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xs }}
            >
              <Text token="caption" color="textSecondary" style={{ flexShrink: 1 }}>{field.label}</Text>
              <View style={{ alignItems: 'flex-end', gap: spacing.xxs }}>
                <Text token="mono" color={field.state === 'missing' ? 'missing' : 'text'}>{field.display}</Text>
                <StatusPill status={statusFor(field.state)} />
              </View>
            </View>
          ))}

          {entry.changes?.map((change) => (
            <View key={change.key} style={{ paddingVertical: spacing.xs }}>
              <Text token="caption" color="textSecondary">{change.label}</Text>
              {/*
                Both sides are always shown. A correction that only displayed the
                new value would erase the thing worth reviewing.
              */}
              <Text token="mono">{`${change.before}  →  ${change.after}`}</Text>
            </View>
          ))}
        </Card>
      ))}

      <Text token="caption" color="textSecondary">
        This timeline is append-only. Corrections are added, never written over the original reading.
      </Text>
    </Screen>
  );
}

function statusFor(state: VerificationState): StatusKind {
  switch (state) {
    case 'verified_visible':
    case 'user_confirmed':
      return 'verified';
    case 'conflicting':
      return 'conflict';
    case 'missing':
      return 'missing';
    default:
      return 'needs_confirmation';
  }
}
