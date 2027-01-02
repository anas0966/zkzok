/**
 * A screen's frame: the theme's background, inside the phone's safe area, content scrolling.
 * @module mobile
 */
import type { ReactNode } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../theme/theme.tsx';

/** Props of `Screen`. */
export interface ScreenProps {
  /** The screen's content. */
  readonly children: ReactNode;
  /** Pull to refresh: what it runs, and whether it is running. */
  readonly refresh?: { readonly onRefresh: () => void; readonly refreshing: boolean };
}

/**
 * Frames a screen: the background colour edge to edge, the content clear of the notch and the
 * home indicator, with the design's 16-pixel margin and gap.
 *
 * @param props - The content, and pull to refresh when the screen has it.
 * @returns The screen.
 * @see useTheme - colours and spacing.
 */
export function Screen({ children, refresh }: ScreenProps): React.JSX.Element {
  const theme = useTheme();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <ScrollView
        contentContainerStyle={{ padding: theme.space['4'], gap: theme.space['4'] }}
        keyboardShouldPersistTaps="handled"
        {...(refresh
          ? {
              refreshControl: (
                <RefreshControl
                  refreshing={refresh.refreshing}
                  onRefresh={refresh.onRefresh}
                  tintColor={theme.colors['muted-foreground']}
                />
              ),
            }
          : {})}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
