import { supportedPlatforms } from '@core/adapters/registry';
import { Card, Screen, SectionHeader, Text } from '@/ui/components';

/**
 * Supported platforms and their documented gaps.
 *
 * The limitations are the point of this screen. A user who reads that
 * TradingView charts carry no broker size will stop wondering why the size field
 * is always empty, and will not conclude the app is broken.
 */
export default function PlatformsScreen() {
  return (
    <Screen testID="platforms-screen">
      <Text token="display">Supported platforms</Text>
      <Text token="body" color="textSecondary">
        Trace only claims to read these. Anything else is kept as a low-confidence capture with
        nothing extracted from it.
      </Text>

      {supportedPlatforms().map((platform) => (
        <Card key={platform.id} testID={`platform-${platform.id}`}>
          <Text token="heading">{platform.displayName}</Text>
          <Text token="caption" color="textSecondary">{`Parser ${platform.parserVersion}`}</Text>
          <SectionHeader title="Known limitations" />
          {platform.knownLimitations.map((limitation) => (
            <Text key={limitation} token="callout" color="textSecondary">{`• ${limitation}`}</Text>
          ))}
        </Card>
      ))}
    </Screen>
  );
}
