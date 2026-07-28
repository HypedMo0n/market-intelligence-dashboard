import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Trace app configuration.
 *
 * Identifiers come from the environment so a fork can build without editing
 * this file, and so the App Group id (which iOS requires to match exactly
 * between the app and its Share Extension) is defined in exactly one place.
 */

const BUNDLE_ID = process.env.APP_BUNDLE_IDENTIFIER ?? 'com.example.trace';
const ANDROID_PACKAGE = process.env.ANDROID_PACKAGE ?? 'com.example.trace';
const APP_GROUP = process.env.APP_GROUP_IDENTIFIER ?? `group.${BUNDLE_ID}`;
const SCHEME = process.env.EXPO_PUBLIC_APP_SCHEME ?? 'trace';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Trace',
  slug: 'trace',
  version: '1.0.0',
  orientation: 'portrait',
  scheme: SCHEME,
  userInterfaceStyle: 'automatic',
  // The New Architecture and Android edge-to-edge are both defaults in SDK 57,
  // so neither needs an explicit flag here.

  // Splash and icon assets ship with the template; replace before release.
  icon: './assets/icon.png',

  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    // The Share Extension and the app exchange files through this group.
    entitlements: {
      'com.apple.security.application-groups': [APP_GROUP],
    },
    infoPlist: {
      // Permission strings. Kept here so the store-copy document and the binary
      // can never drift apart — see docs/store-permissions.md.
      NSPhotoLibraryUsageDescription:
        'Trace reads the screenshots you choose so it can organise them into your private journal. It only opens the images you pick, and it never uploads anything without redacting it first.',
      NSPhotoLibraryAddUsageDescription:
        'Trace saves a redacted copy of a screenshot back to your library only when you ask it to.',
      NSCameraUsageDescription:
        'Use the camera to capture a chart when you cannot take a screenshot. The photo stays on your device unless you choose to process it.',
      NSMicrophoneUsageDescription:
        'Record an optional 15-second voice note about what you were thinking. Recording only starts when you press and hold, and you can delete a note at any time.',
      NSUserTrackingUsageDescription:
        'Trace does not track you across apps or websites and does not use an advertising identifier.',
      // Trace talks to one host over HTTPS and needs no ATS exceptions.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
      ITSAppUsesNonExemptEncryption: false,
      UIBackgroundModes: ['processing'],
    },
  },

  android: {
    package: ANDROID_PACKAGE,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#F7F7F5',
    },
    permissions: [
      'android.permission.CAMERA',
      'android.permission.RECORD_AUDIO',
      'android.permission.READ_MEDIA_IMAGES',
      // Android 14+: the user can grant access to selected photos only, which
      // is exactly the access model Trace wants.
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      'android.permission.POST_NOTIFICATIONS',
    ],
    // Declared here rather than in a plugin because the Android share target is
    // just an intent filter on the main activity.
    intentFilters: [
      {
        action: 'SEND',
        category: ['DEFAULT'],
        data: [{ mimeType: 'image/*' }],
      },
      {
        action: 'SEND_MULTIPLE',
        category: ['DEFAULT'],
        data: [{ mimeType: 'image/*' }],
      },
    ],
  },

  plugins: [
    'expo-router',
    './modules/trace-ocr',
    [
      'expo-share-intent',
      {
        iosActivationRules: {
          // Images only. Trace has nothing useful to do with a URL or a
          // text share, and accepting them would create empty records.
          NSExtensionActivationSupportsImageWithMaxCount: 10,
        },
        iosAppGroupIdentifier: APP_GROUP,
        androidIntentFilters: ['image/*'],
        androidMultiIntentFilters: ['image/*'],
        disableAndroidBrowserIntent: true,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'Trace reads the screenshots you choose so it can organise them into your private journal.',
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission: 'Use the camera to capture a chart when you cannot take a screenshot.',
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission:
          'Record an optional 15-second voice note about what you were thinking.',
      },
    ],
    [
      'expo-secure-store',
      {
        // Session tokens are only readable after the device has been unlocked
        // once since boot, and are never included in an iCloud/Google backup.
        configureAndroidBackup: false,
        faceIDPermission: 'Unlock Trace with Face ID.',
      },
    ],
    [
      'expo-build-properties',
      {
        ios: { deploymentTarget: '15.1', useFrameworks: 'static' },
        android: { minSdkVersion: 24, compileSdkVersion: 35, targetSdkVersion: 35 },
      },
    ],
    [
      '@sentry/react-native/expo',
      {
        // Source maps only; the DSN is supplied at runtime and Sentry is not
        // initialised at all until the user consents.
        organization: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
      },
    ],
    'expo-notifications',
    'expo-web-browser',
    'expo-localization',
  ],

  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },

  extra: {
    appGroupIdentifier: APP_GROUP,
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
});
