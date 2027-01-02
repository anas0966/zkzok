/**
 * The frame of a sign-in step (P6-02): its title and explanation, the error when there is one,
 * then the step's fields and actions.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import type { ReactNode } from 'react';
import type { MobileCatalog } from '../i18n/catalog.ts';
import { AppText } from './app-text.tsx';
import { ErrorNotice } from './notice.tsx';
import { Screen } from './screen.tsx';

/** Props of `AuthFormScreen`. */
export interface AuthFormScreenProps {
  /** The step's title. */
  readonly title: string;
  /** What to do. */
  readonly description: string;
  /** What went wrong, when something did. */
  readonly error: string | null;
  /** The fields and actions. */
  readonly children: ReactNode;
}

/**
 * Renders the step's frame.
 *
 * @param props - Title, explanation, error and content.
 * @returns The screen.
 * @see ErrorNotice - the error.
 */
export function AuthFormScreen({
  title,
  description,
  error,
  children,
}: AuthFormScreenProps): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  return (
    <Screen>
      <AppText variant="heading-h3">{title}</AppText>
      <AppText tone="muted-foreground">{description}</AppText>
      {error === null ? null : <ErrorNotice title={t('mobile.auth.error.title')} message={error} />}
      {children}
    </Screen>
  );
}
