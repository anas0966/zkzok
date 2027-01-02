/**
 * Everything the screens sit in: the safe area, the language and the theme (P6-01).
 * @module mobile
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { I18nProvider } from '@zkzok/i18n/react';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MOBILE_CATALOGS } from '../i18n/catalog.ts';
import { ThemeProvider, useTheme, type ColorScheme } from '../theme/theme.tsx';

/** Props of `AppProviders`. */
export interface AppProvidersProps {
  /** The language to start in. */
  readonly locale: SupportedLocale;
  /** A fixed light or dark scheme (tests); the phone's setting otherwise. */
  readonly scheme?: ColorScheme;
  /** The screens. */
  readonly children: ReactNode;
}

/**
 * Sets the status bar's text to contrast with the theme's background.
 *
 * @returns The status bar.
 */
function ThemedStatusBar(): React.JSX.Element {
  const { scheme } = useTheme();
  return <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
}

/**
 * Wraps the app in its providers, with both languages' messages (`MOBILE_CATALOGS`). On the
 * web target the document takes the language and direction; on a phone the layout direction
 * is native.
 *
 * @param props - Language, optional scheme and screens.
 * @returns The wrapped app.
 * @see ThemeProvider - colours and text styles.
 */
export function AppProviders({ locale, scheme, children }: AppProvidersProps): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <I18nProvider
        initialLocale={locale}
        catalogs={MOBILE_CATALOGS}
        applyToDocument={Platform.OS === 'web'}
      >
        <ThemeProvider {...(scheme === undefined ? {} : { scheme })}>
          <ThemedStatusBar />
          {children}
        </ThemeProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
