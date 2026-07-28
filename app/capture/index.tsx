import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { useCaptureStore } from '@/stores';
import { Banner, Button, Screen, Text } from '@/ui/components';
import { useTheme } from '@/ui/theme/context';
import { View } from 'react-native';

/**
 * Capture entry point.
 *
 * One screen, two buttons, no form. The whole design constraint is that this
 * takes under ten seconds and asks at most one blocking question — so there is
 * nothing here to fill in, and nothing to choose beyond where the image comes
 * from.
 */
export default function CaptureScreen() {
  const { spacing } = useTheme();
  const begin = useCaptureStore((s) => s.begin);
  const [permissionProblem, setPermissionProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pickFromLibrary = useCallback(async () => {
    setBusy(true);
    setPermissionProblem(null);
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        // `limited` on iOS is a perfectly good outcome — it is in fact the
        // access level Trace prefers — so it is not treated as a denial.
        setPermissionProblem(
          permission.canAskAgain
            ? 'Trace needs access to the screenshots you pick. Nothing else in your library is read.'
            : 'Photo access is turned off for Trace. You can turn it back on in your device settings, or use the camera instead.',
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 10,
        // No editing step: cropping before extraction removes the toolbar that
        // platform detection depends on.
        allowsEditing: false,
        exif: true,
        quality: 1,
      });

      if (result.canceled || result.assets.length === 0) return;

      const asset = result.assets[0];
      begin(asset.uri, asset.width, asset.height);
      router.replace('/capture/redaction');
    } finally {
      setBusy(false);
    }
  }, [begin]);

  const useCamera = useCallback(async () => {
    setBusy(true);
    setPermissionProblem(null);
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setPermissionProblem(
          'Camera access is off for Trace. You can turn it on in your device settings, or pick a screenshot from your library instead.',
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({ quality: 1, exif: true });
      if (result.canceled || result.assets.length === 0) return;

      const asset = result.assets[0];
      begin(asset.uri, asset.width, asset.height);
      router.replace('/capture/redaction');
    } finally {
      setBusy(false);
    }
  }, [begin]);

  return (
    <Screen testID="capture-screen">
      <Text token="display">Add a screenshot</Text>
      <Text token="body" color="textSecondary">
        Trace reads it on this device first, shows you what it will hide, and only then does anything else.
      </Text>

      {permissionProblem ? (
        <Banner
          tone="attention"
          title="Cannot open your library"
          body={permissionProblem}
          testID="capture-permission-banner"
        />
      ) : null}

      <View style={{ gap: spacing.md }}>
        <Button
          label="Choose a screenshot"
          icon="images-outline"
          onPress={pickFromLibrary}
          loading={busy}
          accessibilityHint="Opens your photo library so you can pick one or more screenshots"
          testID="capture-pick-library"
        />
        <Button
          label="Take a photo instead"
          icon="camera-outline"
          variant="secondary"
          onPress={useCamera}
          loading={busy}
          accessibilityHint="Opens the camera to photograph a screen"
          testID="capture-use-camera"
        />
      </View>

      <Text token="caption" color="textSecondary">
        You can also share a screenshot into Trace from any app. That path skips this screen entirely.
      </Text>
    </Screen>
  );
}
