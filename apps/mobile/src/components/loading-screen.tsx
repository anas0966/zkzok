/**
 * A screen waiting for its first answer: a spinner in the theme's colours.
 * @module mobile
 */
import { ActivityIndicator, View } from 'react-native';
import { useTheme } from '../theme/theme.tsx';

/**
 * Renders the waiting screen.
 *
 * @returns The screen.
 */
export function LoadingScreen(): React.JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.background,
      }}
    >
      <ActivityIndicator color={theme.colors.foreground} />
    </View>
  );
}
