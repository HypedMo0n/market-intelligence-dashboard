import { Card, Screen, SectionHeader, Text } from '@/ui/components';

/**
 * Notification preferences.
 *
 * Every default is off except "processing finished", which is the only
 * notification that tells the user something they asked for has completed.
 *
 * Trace deliberately has no re-engagement notification, no streak reminder and
 * no "you have items waiting" nudge. For the people this app is built for, an
 * unprompted reminder about unfinished work is not a prompt to do it — it is a
 * reason to stop opening the app.
 */
export default function NotificationSettingsScreen() {
  return (
    <Screen testID="notifications-screen">
      <Text token="display">Notifications</Text>

      <SectionHeader title="What Trace will send" />
      <Card>
        <Text token="bodyStrong">A screenshot finished processing</Text>
        <Text token="caption" color="textSecondary">
          On by default. Only when you shared something in and left the app before it finished.
        </Text>
      </Card>
      <Card>
        <Text token="bodyStrong">Items are ready to confirm</Text>
        <Text token="caption" color="textSecondary">
          Off by default. Sends at most one notification per day, never with a count.
        </Text>
      </Card>
      <Card>
        <Text token="bodyStrong">Your weekly review is ready</Text>
        <Text token="caption" color="textSecondary">
          Off by default. Once a week, only if you captured something that week.
        </Text>
      </Card>

      <SectionHeader title="What Trace will never send" />
      <Card>
        <Text token="callout" color="textSecondary">
          • Reminders to come back{'\n'}
          • Streak or consistency notifications{'\n'}
          • Counts of unfinished items{'\n'}
          • Anything about market movements or prices{'\n'}
          • Anything at all during your quiet hours
        </Text>
      </Card>
    </Screen>
  );
}
