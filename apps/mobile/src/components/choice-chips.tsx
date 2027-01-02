/**
 * A row of chips that filters a list, one chosen, each with its count (P6-04: the orders'
 * tabs). It scrolls sideways when the chips do not fit.
 * @module mobile
 */
import { Pressable, ScrollView, View } from 'react-native';
import { useTheme } from '../theme/theme.tsx';
import { AppText } from './app-text.tsx';

/** Props of `ChoiceChips`. */
export interface ChoiceChipsProps<Value extends string> {
  readonly options: readonly {
    readonly value: Value;
    readonly label: string;
    readonly count?: number;
  }[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
}

/**
 * Renders the chips; the chosen one is filled. Screen readers hear tabs.
 *
 * @param props - The options, their counts and the choice.
 * @returns The chips.
 */
export function ChoiceChips<Value extends string>({
  options,
  value,
  onChange,
}: ChoiceChipsProps<Value>): React.JSX.Element {
  const theme = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: theme.space['2'] }}>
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
                minHeight: 36,
                flexDirection: 'row',
                alignItems: 'center',
                gap: theme.space['1'],
                paddingHorizontal: theme.space['3'],
                borderRadius: theme.radius.full,
                borderWidth: 1,
                borderColor: selected ? theme.colors.primary : theme.colors.border,
                backgroundColor: selected ? theme.colors.primary : theme.colors.background,
              }}
            >
              <AppText
                variant="body-small-medium"
                tone={selected ? 'primary-foreground' : 'foreground'}
              >
                {option.label}
              </AppText>
              {option.count === undefined || selected ? null : (
                <AppText variant="body-small" tone="muted-foreground">
                  {String(option.count)}
                </AppText>
              )}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
