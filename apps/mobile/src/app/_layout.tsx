/**
 * The app's root route: the phone's language and direction, the request cache, the
 * providers, and the stack of screens (expo-router).
 * @module mobile
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { createPhoneQueryClient } from '../api/query-client.ts';
import { AppProviders } from '../components/app-providers.tsx';
import { applyLayoutDirection, resolveDeviceLocale } from '../i18n/device-locale.ts';
import { useAppFonts } from '../theme/fonts.ts';

/**
 * Starts the app in the phone's language, with the layout mirrored for Arabic, once the
 * design's fonts are loaded.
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
  const [queryClient] = useState(createPhoneQueryClient);
  const fontsReady = useAppFonts();
  // The splash screen stays until the fonts are in, so no text is drawn twice.
  if (!fontsReady) return <></>;
  return (
    <QueryClientProvider client={queryClient}>
      <AppProviders locale={locale}>
        <Stack screenOptions={{ headerShown: false }} />
      </AppProviders>
    </QueryClientProvider>
  );
}
