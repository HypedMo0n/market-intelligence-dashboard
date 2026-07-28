import { Card, Screen, SectionHeader, Text } from '@/ui/components';
import { DISCLAIMER } from '@core/export';

export default function LegalScreen() {
  return (
    <Screen testID="legal-screen">
      <Text token="display">About Trace</Text>

      <Card testID="legal-disclaimer">
        <Text token="body">{DISCLAIMER}</Text>
      </Card>

      <SectionHeader title="What Trace does" />
      <Card>
        <Text token="callout" color="textSecondary">
          • Reads screenshots you give it, on your device{'\n'}
          • Hides sensitive areas before anything is uploaded{'\n'}
          • Records what was visible, and what was not{'\n'}
          • Groups related screenshots into a timeline{'\n'}
          • Keeps your original readings and your corrections separately
        </Text>
      </Card>

      <SectionHeader title="What Trace does not do" />
      <Card>
        <Text token="callout" color="textSecondary">
          • Execute transactions or connect to funds{'\n'}
          • Provide buy or sell signals{'\n'}
          • Recommend entries, exits, stops or position sizes{'\n'}
          • Predict price movements or promise profitability{'\n'}
          • Give financial, investment, legal or tax advice{'\n'}
          • Assess you psychologically{'\n'}
          • Claim an economic event caused a price movement
        </Text>
      </Card>

      <SectionHeader title="Accuracy" />
      <Card>
        <Text token="callout" color="textSecondary">
          Trace reads text from images, and that will sometimes be wrong. Every value it extracts is
          labelled with where it came from and how confident it is, and anything uncertain is shown to
          you rather than saved silently. Values you have not confirmed should be treated as
          unconfirmed. Review your records.
        </Text>
      </Card>

      <SectionHeader title="Support" />
      <Card>
        <Text token="callout" color="textSecondary">
          Include your device model, the app version, and what you were doing. Do not send
          screenshots containing your account number or balance — Trace support never needs them.
        </Text>
      </Card>
    </Screen>
  );
}
