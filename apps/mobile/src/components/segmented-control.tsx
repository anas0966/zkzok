/**
 * A switch between a few options, one chosen (P6-03: the home's period).
 * @module mobile
 */
import { Pressable, View } from 'react-native';
import { useTheme } from '../theme/theme.tsx';
import { AppText } from './app-text.tsx';

/** Props of `SegmentedControl`. */
export interface SegmentedControlProps<Value extends string> {
  /** The options, in order, with their labels. */
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
}

/**
 * Renders the options side by side; the chosen one is raised. Screen readers hear tabs.
 *
 * @param props - The options and the choice.
 * @returns The control.
 */
export function SegmentedControl<Value extends string>({
  options,
  value,
  onChange,
}: SegmentedControlProps<Value>): React.JSX.Element {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        backgroundColor: theme.colors.muted,
        borderRadius: theme.radius.lg,
        padding: theme.space['1'],
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            aria-selected={selected}
            onPress={() => {
              onChange(option.value);
            }}
            style={{
              flex: 1,
              minHeight: 36,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: theme.radius.md,
              backgroundColor: selected ? theme.colors.background : 'transparent',
            }}
          >
            <AppText
              variant="body-small-medium"
              tone={selected ? 'foreground' : 'muted-foreground'}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
