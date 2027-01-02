/**
 * The app's root route: the phone's language and direction, the providers, and the stack
 * of screens (expo-router).
 * @module mobile
 */
import { Stack } from 'expo-router';
import { useState } from 'react';
import { AppProviders } from '../components/app-providers.tsx';
import { applyLayoutDirection, resolveDeviceLocale } from '../i18n/device-locale.ts';

/**
 * Starts the app in the phone's language, with the layout mirrored for Arabic.
 *
 * @returns The root layout.
 * @see AppProviders - the providers.
 */
export default function RootLayout(): React.JSX.Element {
  const [locale] = useState(() => {
    const resolved = resolveDeviceLocale();
    applyLayoutDirection(resolved);
    return resolved;
  });
  return (
    <AppProviders locale={locale}>
      <Stack screenOptions={{ headerShown: false }} />
    </AppProviders>
  );
}
