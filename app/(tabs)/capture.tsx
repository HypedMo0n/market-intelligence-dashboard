import { Redirect } from 'expo-router';

/**
 * Placeholder route for the centre tab button.
 *
 * The tab bar intercepts the press and pushes the capture modal, so this is
 * only reached by a deep link. Redirecting keeps that path working.
 */
export default function CaptureTab() {
  return <Redirect href="/capture" />;
}
