import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';
import { completionMessage } from '@core/focus/queue';
import { useInboxQuery } from '@/data/queries/inbox';
import { useReviewStore } from '@/stores';
import { Banner, BurstProgress, Button, Card, EmptyState, Screen, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme/context';

/**
 * Batch confirmation — one question at a time, in a bounded burst.
 *
 * Everything about this screen is designed against the failure mode where
 * someone opens a list of 40 items and closes the app:
 *
 *   - Only one item is on screen. There is no list to scroll.
 *   - Progress is "3 of 7", so the end is visible from the first tap.
 *   - "Not visible" and "Skip" are equal-weight buttons, not buried options.
 *   - Undo is always present, so a mis-tap costs nothing and needs no dialog.
 *   - Finishing says you are done, and does not suggest starting another burst.
 */
export default function ConfirmScreen() {
  const { spacing } = useTheme();
  const { data } = useInboxQuery();
  const { burst, progress, start, answer, undoLast, currentItem, finish, lastAnswered } = useReviewStore();

  useEffect(() => {
    if (!burst && data?.backlog) start(data.backlog);
  }, [burst, data?.backlog, start]);

  if (!burst || !progress) {
    return (
      <Screen testID="confirm-screen">
        <Text token="body" color="textSecondary">Preparing…</Text>
      </Screen>
    );
  }

  if (burst.items.length === 0) {
    return (
      <Screen testID="confirm-screen">
        <EmptyState
          icon="checkmark-circle-outline"
          title="Nothing needs you right now"
          body="Your screenshots are organised. Come back whenever."
          action={{ label: 'Done', onPress: () => { finish(); router.dismissAll(); } }}
          testID="confirm-empty"
        />
      </Screen>
    );
  }

  const item = currentItem();

  if (!item) {
    const message = completionMessage(progress, burst.remainingAfter);
    return (
      <Screen testID="confirm-screen">
        <EmptyState
          icon="checkmark-done-outline"
          title={message.title}
          body={message.body}
          action={{ label: 'Done', onPress: () => { finish(); router.dismissAll(); } }}
          testID="confirm-finished"
        />
      </Screen>
    );
  }

  return (
    <Screen testID="confirm-screen">
      <BurstProgress index={progress.index} total={progress.total} />

      <Card testID="confirm-question">
        <Text token="title">{item.prompt}</Text>

        {item.suggestion ? (
          <>
            <Text token="mono" style={{ marginVertical: spacing.sm }}>{item.suggestion.display}</Text>
            <Text token="caption" color="textSecondary">Read from your screenshot.</Text>
          </>
        ) : (
          <Text token="callout" color="textSecondary">
            Trace could not read this. You can add it, or leave it out — a record with a missing
            field is still a complete record of what was on screen.
          </Text>
        )}
      </Card>

      <View style={{ gap: spacing.md }}>
        {item.suggestion ? (
          <Button
            label="Yes, that's right"
            icon="checkmark"
            onPress={() => answer('completed')}
            testID="confirm-accept"
          />
        ) : null}

        {/*
          "Not visible" is a first-class answer, not a fallback. Confirming an
          absence is real information and is recorded as such.
        */}
        <Button
          label="Not visible in this screenshot"
          variant="secondary"
          onPress={() => answer('completed')}
          accessibilityHint="Records that this field was not on screen"
          testID="confirm-not-visible"
        />

        <Button
          label="Skip for now"
          variant="quiet"
          onPress={() => answer('skipped')}
          accessibilityHint="Moves on without answering. Nothing is lost and nothing is marked wrong."
          testID="confirm-skip"
        />
      </View>

      {lastAnswered ? (
        <Button
          label="Undo last answer"
          variant="quiet"
          icon="arrow-undo-outline"
          onPress={undoLast}
          testID="confirm-undo"
        />
      ) : null}

      <Banner
        tone="info"
        title="You can stop whenever"
        body="Everything you have answered is already saved. Closing this screen loses nothing."
        testID="confirm-reassurance"
      />
    </Screen>
  );
}
