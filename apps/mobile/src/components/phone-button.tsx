/**
 * A button: primary (filled) or secondary (outlined), 44 points tall, busy while its action runs.
 * @module mobile
 */
import { ActivityIndicator, Pressable, Text } from 'react-native';
import { useTheme } from '../theme/theme.tsx';

/** Props of `PhoneButton`. */
export interface PhoneButtonProps {
  /** The label. */
  readonly label: string;
  /** What it does. */
  readonly onPress: () => void;
  /** Filled or outlined (default filled). */
  readonly variant?: 'primary' | 'secondary';
  /** Its action is running: shows a spinner and ignores presses. */
  readonly busy?: boolean;
  /** Cannot be pressed. */
  readonly disabled?: boolean;
}

/**
 * Renders the button, announced as a button with its busy or disabled state.
 *
 * @param props - Label, action, variant and state.
 * @returns The button.
 * @see useTheme - colours and radius.
 */
export function PhoneButton({
  label,
  onPress,
  variant = 'primary',
  busy = false,
  disabled = false,
}: PhoneButtonProps): React.JSX.Element {
  const theme = useTheme();
  const primary = variant === 'primary';
  const inactive = busy || disabled;
  const foreground = primary ? theme.colors['primary-foreground'] : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: theme.space['4'],
        borderRadius: theme.radius.md,
        borderWidth: primary ? 0 : 1,
        borderColor: theme.colors.border,
        backgroundColor: primary ? theme.colors.primary : theme.colors.background,
        opacity: inactive ? 0.6 : pressed ? 0.85 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <Text style={[theme.text('label-default'), { color: foreground }]}>{label}</Text>
      )}
    </Pressable>
  );
}
