import * as AppleAuthentication from 'expo-apple-authentication';
import { useEffect, useState } from 'react';
import { Platform, TextInput, View } from 'react-native';
import { getSupabase, isSupabaseConfigured } from '@/data/supabase';
import { Banner, Button, Card, Screen, Text } from '@/ui/components';
import { TOUCH_TARGET_MIN } from '@/ui/theme';
import { useTheme } from '@/ui/theme/context';

/**
 * Sign in.
 *
 * Two methods, both passwordless: an email magic link, and Sign in with Apple
 * on iOS. There is no password field anywhere in Trace — a password is one more
 * thing to remember and one more thing to leak.
 */
export default function SignInScreen() {
  const { colors, spacing, radius } = useTheme();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => setAppleAvailable(false));
  }, []);

  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  async function sendMagicLink() {
    const supabase = getSupabase();
    if (!supabase) return;

    setBusy(true);
    setProblem(null);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { shouldCreateUser: true },
      });
      if (error) {
        // Rate limiting is the common case and deserves a specific message —
        // "something went wrong" would have the user tapping repeatedly.
        setProblem(
          error.status === 429
            ? 'Too many sign-in emails were requested. Wait a minute and try again.'
            : 'Trace could not send the sign-in email. Check your connection and try again.',
        );
        return;
      }
      setSent(true);
    } finally {
      setBusy(false);
    }
  }

  async function signInWithApple() {
    const supabase = getSupabase();
    if (!supabase) return;

    setBusy(true);
    setProblem(null);
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      if (!credential.identityToken) {
        setProblem('Apple did not return a sign-in token. Try again, or use an email link instead.');
        return;
      }
      const { error } = await supabase.auth.signInWithIdToken({
        provider: 'apple',
        token: credential.identityToken,
      });
      if (error) setProblem('Trace could not complete Apple sign-in. Try an email link instead.');
    } catch (error) {
      // A cancel is not a failure and must not show an error.
      const code = (error as { code?: string }).code;
      if (code !== 'ERR_REQUEST_CANCELED') {
        setProblem('Apple sign-in did not complete. Try again, or use an email link instead.');
      }
    } finally {
      setBusy(false);
    }
  }

  if (!isSupabaseConfigured()) {
    return (
      <Screen testID="sign-in-screen">
        <Banner
          tone="problem"
          title="Trace is not configured"
          body="Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in .env.local, then restart the dev server. The README has the exact steps."
          testID="sign-in-not-configured"
        />
      </Screen>
    );
  }

  if (sent) {
    return (
      <Screen testID="sign-in-screen">
        <Text token="display">Check your email</Text>
        <Text token="body" color="textSecondary">
          {`A sign-in link is on its way to ${email.trim()}. Open it on this device and you are in — there is no password to set.`}
        </Text>
        <Button
          label="Use a different email"
          variant="quiet"
          onPress={() => { setSent(false); setEmail(''); }}
          testID="sign-in-change-email"
        />
      </Screen>
    );
  }

  return (
    <Screen testID="sign-in-screen">
      <Text token="display">Trace</Text>
      <Text token="body" color="textSecondary">
        Share your screenshots. Trace organises them into a private session journal.
      </Text>

      {problem ? <Banner tone="problem" title="Could not sign in" body={problem} testID="sign-in-problem" /> : null}

      <Card>
        <Text token="bodyStrong">Email sign-in link</Text>
        <TextInput
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          placeholderTextColor={colors.textDisabled}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          keyboardType="email-address"
          inputMode="email"
          textContentType="emailAddress"
          accessibilityLabel="Email address"
          accessibilityHint="Trace sends a sign-in link to this address"
          testID="sign-in-email"
          style={{
            minHeight: TOUCH_TARGET_MIN,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
            color: colors.text,
            fontSize: 16,
          }}
        />
        <Button
          label="Send me a link"
          onPress={sendMagicLink}
          disabled={!emailValid}
          loading={busy}
          testID="sign-in-send"
        />
      </Card>

      {appleAvailable ? (
        <View style={{ gap: spacing.sm }}>
          <Text token="caption" color="textSecondary">or</Text>
          <Button
            label="Sign in with Apple"
            icon="logo-apple"
            variant="secondary"
            onPress={signInWithApple}
            loading={busy}
            testID="sign-in-apple"
          />
        </View>
      ) : null}

      <Text token="caption" color="textSecondary">
        Trace is an educational journaling and record-organization tool. It does not execute
        transactions or provide financial, investment, legal or tax advice.
      </Text>
    </Screen>
  );
}
