import { router } from 'expo-router';
import { FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionsQuery, type SessionCard } from '@/data/queries/sessions';
import { Card, EmptyState, StatusPill, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme/context';

/**
 * Sessions list.
 *
 * Virtualised with FlatList because a journal grows without bound and a
 * ScrollView of 800 cards is the fastest way to make an old phone feel broken.
 */
export default function SessionsScreen() {
  const { colors, spacing } = useTheme();
  const { data, isLoading } = useSessionsQuery();
  const sessions = data ?? [];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }} edges={['top']} testID="sessions-screen">
      <FlatList
        data={sessions}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, flexGrow: 1 }}
        // Sized for the card below, so the list can jump without measuring.
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        removeClippedSubviews
        ListEmptyComponent={
          isLoading ? (
            <Text token="body" color="textSecondary">Loading…</Text>
          ) : (
            <EmptyState
              icon="albums-outline"
              title="No sessions yet"
              body="When you add two related screenshots, Trace groups them into a session with a timeline."
              action={{ label: 'Add a screenshot', onPress: () => router.push('/capture') }}
              testID="sessions-empty"
            />
          )
        }
        renderItem={({ item }) => <SessionRow session={item} />}
      />
    </SafeAreaView>
  );
}

function SessionRow({ session }: { session: SessionCard }) {
  const { spacing } = useTheme();

  return (
    <Card
      onPress={() => router.push(`/session/${session.id}`)}
      accessibilityLabel={`${session.instrument ?? 'Instrument not confirmed'}, ${session.date}, ${session.screenshotCount} screenshots, ${session.complete ? 'final state recorded' : 'still open'}`}
      accessibilityHint="Opens the session timeline"
      testID={`session-card-${session.id}`}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.md }}>
        <Text token="heading" style={{ flexShrink: 1 }}>
          {session.instrument ?? 'Instrument not confirmed'}
        </Text>
        <Text token="caption" color="textSecondary">{session.date}</Text>
      </View>

      <Text token="callout" color="textSecondary">
        {session.screenshotCount === 1 ? '1 screenshot' : `${session.screenshotCount} screenshots`}
      </Text>

      {/* Data confidence, stated as counts rather than a score. */}
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        <StatusPill status="verified" />
        {session.needsConfirmationCount > 0 ? <StatusPill status="needs_confirmation" /> : null}
        {session.missingCount > 0 ? <StatusPill status="missing" /> : null}
      </View>

      {session.planCapturedAt ? (
        <Text token="caption" color="textSecondary">{`First capture ${session.planCapturedAt}`}</Text>
      ) : null}

      {/*
        Completion is stated plainly. "Still open" is not a failure state and is
        not styled as one — many sessions legitimately never close.
      */}
      <Text token="caption" color={session.complete ? 'verified' : 'textSecondary'}>
        {session.complete ? 'Final state recorded' : session.nextStep ?? 'Still open'}
      </Text>
    </Card>
  );
}
