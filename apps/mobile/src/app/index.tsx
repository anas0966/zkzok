/**
 * The first screen until sign-in arrives (P6-02): what the app is for, in the phone's language.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import { AppText } from '../components/app-text.tsx';
import { Screen } from '../components/screen.tsx';
import type { MobileCatalog } from '../i18n/catalog.ts';

/**
 * Shows the app's promise and that sign-in comes next.
 *
 * @returns The screen.
 */
export default function WelcomeScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  return (
    <Screen>
      <AppText variant="heading-h3">{t('mobile.welcome.title')}</AppText>
      <AppText variant="body-large" tone="muted-foreground">
        {t('mobile.welcome.body')}
      </AppText>
      <AppText tone="muted-foreground">{t('mobile.welcome.soon')}</AppText>
    </Screen>
  );
}
