/**
 * A notice above a form: an error, in the design's destructive colours, announced at once.
 * @module mobile
 */
import { View } from 'react-native';
import { useTheme } from '../theme/theme.tsx';
import { AppText } from './app-text.tsx';

/** Props of `ErrorNotice`. */
export interface ErrorNoticeProps {
  /** The title. */
  readonly title: string;
  /** What went wrong and what to do. */
  readonly message: string;
}

/**
 * Renders the error, as an alert screen readers read when it appears.
 *
 * @param props - Title and message.
 * @returns The notice.
 * @see useTheme - the destructive colours.
 */
export function ErrorNotice({ title, message }: ErrorNoticeProps): React.JSX.Element {
  const theme = useTheme();
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      style={{
        gap: theme.space['1'],
        padding: theme.space['3'],
        borderWidth: 1,
        borderRadius: theme.radius.md,
        borderColor: theme.colors['destructive-border'],
        backgroundColor: theme.colors['destructive-subtle'],
      }}
    >
      <AppText variant="label-default" tone="destructive">
        {title}
      </AppText>
      <AppText tone="destructive">{message}</AppText>
    </View>
  );
}
