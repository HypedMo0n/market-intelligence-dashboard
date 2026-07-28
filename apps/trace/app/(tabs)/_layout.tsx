import { Ionicons } from '@expo/vector-icons';
import { router, Tabs } from 'expo-router';
import { Platform, Pressable, View } from 'react-native';
import { TOUCH_TARGET_MIN } from '@/ui/theme';
import { useTheme } from '@/ui/theme/context';

/**
 * Four tabs and one central action.
 *
 * Capture is a raised centre button rather than a tab, because it is the only
 * thing in the app that is time-sensitive: the target is under ten seconds from
 * intent to done, and a button you aim at beats a tab you have to find.
 *
 * Deliberately absent: badge counts. A red "12" on the Inbox is a permanent
 * accusation, and for Trace's intended users it is the single most reliable way
 * to make someone stop opening the app. The Inbox shows its count in context,
 * on the screen, where it can be explained.
 */
export default function TabsLayout() {
  const { colors, spacing } = useTheme();

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: Platform.OS === 'ios' ? 88 : 68,
          paddingTop: spacing.sm,
        },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarItemStyle: { minHeight: TOUCH_TARGET_MIN },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Inbox',
          tabBarIcon: ({ color, size }) => <Ionicons name="file-tray-outline" size={size} color={color} />,
          tabBarAccessibilityLabel: 'Inbox. Newly processed screenshots and anything that needs you.',
        }}
      />
      <Tabs.Screen
        name="sessions"
        options={{
          title: 'Sessions',
          tabBarIcon: ({ color, size }) => <Ionicons name="albums-outline" size={size} color={color} />,
          tabBarAccessibilityLabel: 'Sessions. Your grouped screenshot timelines.',
        }}
      />
      <Tabs.Screen
        name="capture"
        options={{
          title: 'Capture',
          tabBarButton: (props) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Capture a screenshot"
              accessibilityHint="Choose a screenshot from your library or take a photo"
              testID="tab-capture"
              onPress={() => router.push('/capture')}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: TOUCH_TARGET_MIN }}
            >
              <View
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 26,
                  backgroundColor: colors.accent,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="add" size={28} color={colors.textInverse} />
              </View>
            </Pressable>
          ),
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: 'Review',
          tabBarIcon: ({ color, size }) => <Ionicons name="stats-chart-outline" size={size} color={color} />,
          tabBarAccessibilityLabel: 'Review. Observations about how you record, based on your own data.',
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }) => <Ionicons name="settings-outline" size={size} color={color} />,
          tabBarAccessibilityLabel: 'Settings. Privacy, storage, export and account.',
        }}
      />
    </Tabs>
  );
}
