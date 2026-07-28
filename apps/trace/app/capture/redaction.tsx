import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { summarisePlan, toggleRegion } from '@core/redaction';
import type { RedactionCategory } from '@core/types';
import { processLocally } from '@/services/capture/pipeline';
import { useCaptureStore } from '@/stores';
import { Banner, Button, Card, Screen, Text } from '@/ui/components';
import { TOUCH_TARGET_MIN } from '@/ui/theme';
import { useTheme } from '@/ui/theme/context';
import { Ionicons } from '@expo/vector-icons';

/**
 * Redaction review — the only screen between a screenshot and the network.
 *
 * The user sees exactly what will be hidden, region by region, before anything
 * is uploaded. This is the one blocking question the capture flow is allowed to
 * ask, so it has to earn its place: it shows the image with the covers applied,
 * names each thing it found, and lets any of them be turned off.
 */

const CATEGORY_LABELS: Record<RedactionCategory, string> = {
  account_number: 'Account number',
  account_balance: 'Balance',
  equity: 'Equity',
  free_margin: 'Margin',
  person_name: 'Name',
  broker_identity: 'Broker name',
  notification_banner: 'Notifications and status bar',
  email_address: 'Email address',
  phone_number: 'Phone number',
  server_name: 'Broker server',
};

export default function RedactionReviewScreen() {
  const { colors, spacing, radius } = useTheme();
  const { sourceUri, imageWidth, imageHeight, plan, setPlan, setStage, reset, ocrUnavailableReason, setOcrUnavailable } =
    useCaptureStore();
  const [working, setWorking] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!sourceUri) {
      router.replace('/capture');
      return;
    }

    (async () => {
      try {
        const result = await processLocally({ uri: sourceUri, imageWidth, imageHeight });
        if (cancelled) return;
        setPlan(result.plan);
        if (result.ocrUnavailable) {
          setOcrUnavailable(
            'Text recognition is not available on this device, so Trace could not read anything from this screenshot. It will be saved as-is and you can add details by hand.',
          );
        }
      } catch (error) {
        if (cancelled) return;
        setProblem(
          error instanceof Error
            ? `Trace could not read this image: ${error.message}`
            : 'Trace could not read this image.',
        );
      } finally {
        if (!cancelled) setWorking(false);
      }
    })();

    return () => { cancelled = true; };
  }, [sourceUri, imageWidth, imageHeight, setPlan, setOcrUnavailable]);

  if (working) {
    return (
      <Screen testID="redaction-screen">
        <Text token="title">Reading on your device…</Text>
        <Text token="body" color="textSecondary">
          Nothing has left your phone. Trace reads the text first so it knows what to hide.
        </Text>
      </Screen>
    );
  }

  if (problem) {
    return (
      <Screen testID="redaction-screen">
        <Banner
          tone="problem"
          title="Could not read this image"
          body={`${problem} Your original is untouched, and nothing was uploaded.`}
          action={{ label: 'Choose a different screenshot', onPress: () => { reset(); router.replace('/capture'); } }}
          testID="redaction-problem"
        />
      </Screen>
    );
  }

  const summary = plan ? summarisePlan(plan) : [];
  const enabledCount = summary.reduce((sum, s) => sum + s.enabled, 0);

  return (
    <Screen testID="redaction-screen">
      <Text token="display">Before this leaves your device</Text>
      <Text token="body" color="textSecondary">
        {enabledCount === 0
          ? 'Trace found nothing sensitive to hide. The status bar is always covered.'
          : `Trace will cover ${enabledCount} ${enabledCount === 1 ? 'area' : 'areas'}. Only the covered copy is used for processing — your original stays on this device.`}
      </Text>

      {ocrUnavailableReason ? (
        <Banner tone="attention" title="Text recognition unavailable" body={ocrUnavailableReason} testID="redaction-no-ocr" />
      ) : null}

      {/*
        The preview shows the source with opaque blocks over each enabled
        region, so what the user approves is literally what gets sent.
      */}
      {sourceUri ? (
        <View
          accessible
          accessibilityLabel={`Preview of your screenshot with ${enabledCount} areas covered`}
          style={{
            aspectRatio: imageWidth && imageHeight ? imageWidth / imageHeight : 0.46,
            borderRadius: radius.md,
            overflow: 'hidden',
            backgroundColor: colors.subtle,
          }}
        >
          <Image source={{ uri: sourceUri }} style={{ width: '100%', height: '100%' }} contentFit="contain" />
          {[...(plan?.regions ?? []), ...(plan?.manualRegions ?? [])]
            .filter((region) => region.enabled)
            .map((region, index) => (
              <View
                key={`${region.category}-${index}`}
                style={{
                  position: 'absolute',
                  left: `${region.boundingBox.x * 100}%`,
                  top: `${region.boundingBox.y * 100}%`,
                  width: `${region.boundingBox.width * 100}%`,
                  height: `${region.boundingBox.height * 100}%`,
                  backgroundColor: colors.text,
                }}
              />
            ))}
        </View>
      ) : null}

      <Card testID="redaction-list">
        <Text token="heading">What Trace will hide</Text>
        {summary.length === 0 ? (
          <Text token="callout" color="textSecondary">Nothing beyond the status bar.</Text>
        ) : (
          summary.map((entry) => (
            <Pressable
              key={entry.category}
              accessibilityRole="switch"
              accessibilityState={{ checked: entry.enabled > 0 }}
              accessibilityLabel={`${CATEGORY_LABELS[entry.category]}, ${entry.count} found`}
              accessibilityHint={entry.enabled > 0 ? 'Double tap to stop hiding this' : 'Double tap to hide this'}
              testID={`redaction-toggle-${entry.category}`}
              onPress={() => {
                if (!plan) return;
                const index = plan.regions.findIndex((r) => r.category === entry.category);
                if (index >= 0) setPlan(toggleRegion(plan, index, entry.enabled === 0));
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
                minHeight: TOUCH_TARGET_MIN,
                paddingVertical: spacing.sm,
              }}
            >
              <Ionicons
                name={entry.enabled > 0 ? 'eye-off-outline' : 'eye-outline'}
                size={20}
                color={entry.enabled > 0 ? colors.verified : colors.textSecondary}
              />
              <View style={{ flex: 1 }}>
                <Text token="body">{CATEGORY_LABELS[entry.category]}</Text>
                <Text token="caption" color="textSecondary">
                  {entry.enabled > 0
                    ? `${entry.count} found, hidden`
                    : `${entry.count} found, visible`}
                </Text>
              </View>
            </Pressable>
          ))
        )}
      </Card>

      <Button
        label="Looks right, continue"
        icon="checkmark"
        onPress={() => { setStage('saving'); router.replace('/capture/confirm'); }}
        accessibilityHint="Saves this screenshot using the covered copy"
        testID="redaction-continue"
      />
      <Button
        label="Cancel"
        variant="quiet"
        onPress={() => { reset(); router.dismissAll(); }}
        accessibilityHint="Discards this screenshot. Nothing is saved."
        testID="redaction-cancel"
      />

      <Text token="caption" color="textSecondary">
        Your original screenshot is never uploaded unless you turn on encrypted backup in Settings.
      </Text>
    </Screen>
  );
}
