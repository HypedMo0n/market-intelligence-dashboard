import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import { ThemeProvider, useTheme } from '@/ui/theme/context';
import { useConnectivityStore } from '@/stores';

/**
 * Root layout.
 *
 * Nothing that could transmit data is initialised here. Sentry and analytics
 * are started only after consent, from the settings/consent flow — starting
 * them at boot and disabling them afterwards would leave a window in which the
 * first events of a session escape.
 */

function useQueryClient() {
  return useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // The journal is not real-time. Refetching aggressively costs
            // battery and shows spinners for data that has not changed.
            staleTime: 30_000,
            retry: 2,
            refetchOnWindowFocus: false,
          },
          mutations: { retry: 0 },
        },
      }),
    [],
  );
}

function RootNavigator() {
  const { colors, scheme } = useTheme();

  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="capture/index" options={{ title: 'Capture', presentation: 'modal' }} />
        <Stack.Screen name="capture/redaction" options={{ title: 'Before this leaves your device' }} />
        <Stack.Screen name="capture/confirm" options={{ title: 'Quick check' }} />
        <Stack.Screen name="session/[id]" options={{ title: 'Session' }} />
        <Stack.Screen name="settings/privacy" options={{ title: 'Privacy' }} />
        <Stack.Screen name="settings/data" options={{ title: 'Your data' }} />
        <Stack.Screen name="settings/platforms" options={{ title: 'Supported platforms' }} />
        <Stack.Screen name="settings/notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="settings/legal" options={{ title: 'About Trace' }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const queryClient = useQueryClient();
  const setOnline = useConnectivityStore((s) => s.setOnline);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      setOnline(Boolean(state.isConnected && state.isInternetReachable !== false));
    });
    return unsubscribe;
  }, [setOnline]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <RootNavigator />
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
