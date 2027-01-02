/**
 * A sheet over the screen from the bottom (P6-04: confirming an action, shipping an order),
 * closed by its backdrop or the phone's back.
 * @module mobile
 */
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../theme/theme.tsx';
import { AppText } from './app-text.tsx';

/** Props of `BottomSheet`. */
export interface BottomSheetProps {
  readonly open: boolean;
  readonly title: string;
  /** The backdrop's label for screen readers ("Close"). */
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/**
 * Renders the sheet when open.
 *
 * @param props - Whether it is open, its title and content, and how it closes.
 * @returns The sheet.
 */
export function BottomSheet({
  open,
  title,
  closeLabel,
  onClose,
  children,
}: BottomSheetProps): React.JSX.Element {
  const theme = useTheme();
  // A closed sheet renders nothing: on the web a mounted modal that is not the top one keeps
  // `aria-modal` without its dialog role.
  if (!open) return <></>;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={onClose}
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            start: 0,
            end: 0,
            backgroundColor: theme.colors.foreground,
            opacity: 0.4,
          }}
        />
        <SafeAreaView
          edges={['bottom']}
          style={{
            maxHeight: '85%',
            backgroundColor: theme.colors.background,
            borderTopStartRadius: theme.radius['2xl'],
            borderTopEndRadius: theme.radius['2xl'],
          }}
        >
          {/* The dialog's role on a plain view: the safe area's own view drops roles on the web. */}
          <View accessibilityViewIsModal aria-modal role="dialog" aria-label={title}>
            <ScrollView
              contentContainerStyle={{ padding: theme.space['4'], gap: theme.space['3'] }}
              keyboardShouldPersistTaps="handled"
            >
              <AppText variant="heading-h4">{title}</AppText>
              {children}
            </ScrollView>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
