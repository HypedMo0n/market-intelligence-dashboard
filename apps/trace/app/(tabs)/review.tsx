import { useReviewQuery } from '@/data/queries/review';
import { Card, EmptyState, Screen, SectionHeader, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme/context';
import { View } from 'react-native';

/**
 * Review — evidence-backed observations about the user's own process.
 *
 * Every line on this screen is a count of the user's own records, shown next to
 * the count it came from. There are no scores, no comparisons to other users,
 * no streaks, and nothing about profit. Those are not omissions to be filled in
 * later; they are the product.
 */
export default function ReviewScreen() {
  const { spacing } = useTheme();
  const { data, isLoading } = useReviewQuery();

  if (isLoading) {
    return (
      <Screen testID="review-screen">
        <Text token="body" color="textSecondary">Loading…</Text>
      </Screen>
    );
  }

  const review = data;

  if (!review || !review.hasEnoughData) {
    return (
      <Screen testID="review-screen">
        <EmptyState
          icon="stats-chart-outline"
          title="Not enough recorded yet"
          body="Once you have a few sessions, Trace will describe patterns in how you record them — using only your own data, and always showing the numbers behind each one."
          testID="review-empty"
        />
      </Screen>
    );
  }

  return (
    <Screen testID="review-screen">
      <Text token="display">This week</Text>

      <Card testID="review-counts">
        <Row label="Captures processed" value={String(review.capturesProcessed)} />
        <Row label="Sessions with a final state" value={String(review.completeSessions)} />
        <Row label="Sessions still open" value={String(review.incompleteSessions)} />
        <Row label="Corrections you made" value={String(review.correctionsRequired)} />
        {review.mostCommonMissingField ? (
          <Row
            label="Most often not visible"
            value={`${review.mostCommonMissingField.label} (${review.mostCommonMissingField.count})`}
          />
        ) : null}
      </Card>

      {review.observation ? (
        <View style={{ gap: spacing.sm }}>
          <SectionHeader title="One thing worth noticing" />
          <Card testID="review-observation">
            <Text token="body">{review.observation.text}</Text>
            {/* The basis is always shown, so the claim is checkable. */}
            <Text token="caption" color="textSecondary">{review.observation.basis}</Text>
          </Card>
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <SectionHeader title="Something to think about" />
        <Card testID="review-question">
          <Text token="body">{review.question}</Text>
          <Text token="caption" color="textSecondary">
            There is no right answer and nothing to fill in. Trace does not record a response.
          </Text>
        </Card>
      </View>

      <Text token="caption" color="textSecondary">
        Trace is an educational journaling and record-organization tool. It does not execute
        transactions or provide financial, investment, legal or tax advice. Extracted information may
        be incomplete or inaccurate and must be reviewed by you.
      </Text>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const { spacing } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingVertical: spacing.xs }}
    >
      <Text token="callout" color="textSecondary" style={{ flexShrink: 1 }}>{label}</Text>
      <Text token="mono">{value}</Text>
    </View>
  );
}
