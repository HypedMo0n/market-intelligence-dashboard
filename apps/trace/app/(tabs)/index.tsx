import { router } from 'expo-router';
import { View } from 'react-native';
import { useInboxQuery } from '@/data/queries/inbox';
import { useConnectivityStore } from '@/stores';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  Screen,
  SectionHeader,
  StatusPill,
  Text,
} from '@/ui/components';
import { useTheme } from '@/ui/theme/context';

/**
 * Inbox — everything that needs the user, and nothing that does not.
 *
 * The design goal is that this screen can reach zero and *say so*. A list that
 * never empties trains people to stop looking at it.
 */
export default function InboxScreen() {
  const { spacing } = useTheme();
  const online = useConnectivityStore((s) => s.online);
  const { data, isLoading, refetch } = useInboxQuery();

  if (isLoading) {
    return (
      <Screen testID="inbox-screen">
        <Text token="body" color="textSecondary">Loading…</Text>
      </Screen>
    );
  }

  const inbox = data ?? {
    needsConfirmation: [],
    probableMatches: [],
    unsupported: [],
    failed: [],
    duplicates: [],
    totalActionable: 0,
    estimatedSeconds: 0,
  };

  const nothingToDo = inbox.totalActionable === 0;

  return (
    <Screen testID="inbox-screen">
      {!online ? (
        <Banner
          tone="info"
          title="Working offline"
          body="You can still add screenshots and read them on this device. Anything waiting will sync when you are back online."
          testID="inbox-offline-banner"
        />
      ) : null}

      {nothingToDo ? (
        <EmptyState
          icon="checkmark-circle-outline"
          title="Nothing needs you right now"
          body="Your screenshots are organised. Come back whenever you capture something new."
          action={{ label: 'Add a screenshot', onPress: () => router.push('/capture') }}
          testID="inbox-empty"
        />
      ) : (
        <>
          {/*
            One primary action, with an honest time estimate. Showing "about 40
            seconds" before someone starts is the difference between a task that
            gets done and a list that gets avoided.
          */}
          <Card testID="inbox-start-card">
            <Text token="title">
              {inbox.totalActionable === 1 ? '1 thing to check' : `${inbox.totalActionable} things to check`}
            </Text>
            <Text token="body" color="textSecondary">
              {`About ${formatSeconds(inbox.estimatedSeconds)}. You can stop at any point — nothing is lost.`}
            </Text>
            <Button
              label="Start"
              icon="play-outline"
              onPress={() => router.push('/capture/confirm')}
              accessibilityHint="Goes through each item one at a time"
              testID="inbox-start-button"
            />
          </Card>

          {inbox.needsConfirmation.length > 0 ? (
            <View style={{ gap: spacing.sm }}>
              <SectionHeader title="Needs confirmation" count={inbox.needsConfirmation.length} />
              {inbox.needsConfirmation.slice(0, 5).map((item) => (
                <Card
                  key={item.screenshotId}
                  onPress={() => router.push(`/capture/confirm?screenshotId=${item.screenshotId}`)}
                  accessibilityLabel={`${item.instrument ?? 'Unknown instrument'}, ${item.fieldCount} fields to check`}
                  testID={`inbox-confirm-${item.screenshotId}`}
                >
                  <Text token="bodyStrong">{item.instrument ?? 'Instrument not read'}</Text>
                  <Text token="caption" color="textSecondary">
                    {item.fieldCount === 1 ? '1 field to check' : `${item.fieldCount} fields to check`}
                  </Text>
                  <StatusPill status="needs_confirmation" />
                </Card>
              ))}
            </View>
          ) : null}

          {inbox.probableMatches.length > 0 ? (
            <View style={{ gap: spacing.sm }}>
              <SectionHeader title="Probable session matches" count={inbox.probableMatches.length} />
              {inbox.probableMatches.slice(0, 5).map((match) => (
                <Card key={match.id} testID={`inbox-match-${match.id}`}>
                  <Text token="bodyStrong">
                    {match.instrument ? `Part of your ${match.instrument} session?` : 'Part of the same session?'}
                  </Text>
                  {/* Reasons both ways, always. The user decides, not the score. */}
                  {match.reasonsFor.slice(0, 2).map((reason) => (
                    <Text key={reason} token="caption" color="textSecondary">{`• ${reason}`}</Text>
                  ))}
                  {match.reasonsAgainst.slice(0, 1).map((reason) => (
                    <Text key={reason} token="caption" color="needsConfirmation">{`• ${reason}`}</Text>
                  ))}
                </Card>
              ))}
            </View>
          ) : null}

          {inbox.duplicates.length > 0 ? (
            <View style={{ gap: spacing.sm }}>
              <SectionHeader title="Possible duplicates" count={inbox.duplicates.length} />
              <Card>
                <Text token="body" color="textSecondary">
                  These look like the same image. Nothing has been deleted — Trace never removes a screenshot on its own.
                </Text>
              </Card>
            </View>
          ) : null}

          {inbox.unsupported.length > 0 ? (
            <View style={{ gap: spacing.sm }}>
              <SectionHeader title="Not a supported screen" count={inbox.unsupported.length} />
              <Card>
                <Text token="body" color="textSecondary">
                  Trace could not identify these screens, so it did not read anything from them. They are kept as-is, and you can add details by hand.
                </Text>
              </Card>
            </View>
          ) : null}

          {inbox.failed.length > 0 ? (
            <View style={{ gap: spacing.sm }}>
              <SectionHeader title="Did not finish" count={inbox.failed.length} />
              {inbox.failed.slice(0, 3).map((item) => (
                <Banner
                  key={item.screenshotId}
                  tone="attention"
                  title="This screenshot did not finish processing"
                  body={item.reason}
                  action={{ label: 'Try again', onPress: () => refetch() }}
                  testID={`inbox-failed-${item.screenshotId}`}
                />
              ))}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${Math.max(seconds, 5)} seconds`;
  const minutes = Math.round(seconds / 60);
  return minutes === 1 ? 'a minute' : `${minutes} minutes`;
}
