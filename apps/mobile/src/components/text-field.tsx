/**
 * A labelled text field: the label above, the input in the theme's colours.
 * @module mobile
 */
import { useId } from 'react';
import { Text, TextInput, View, type TextInputProps } from 'react-native';
import { useTheme } from '../theme/theme.tsx';

/** Props of `TextField`. */
export interface TextFieldProps {
  /** The label, also the input's accessible name. */
  readonly label: string;
  /** The value. */
  readonly value: string;
  /** Called with each change. */
  readonly onChangeText: (value: string) => void;
  /** Hidden characters (passwords). */
  readonly secret?: boolean;
  /** What the keyboard and autofill expect. */
  readonly kind?: 'email' | 'password' | 'code' | 'text';
  /** Called on the keyboard's return key. */
  readonly onSubmitEditing?: () => void;
}

/** Keyboard and autofill settings for each kind of field. */
const KIND_PROPS: Readonly<Record<NonNullable<TextFieldProps['kind']>, TextInputProps>> = {
  email: { keyboardType: 'email-address', autoComplete: 'email', textContentType: 'username' },
  password: { autoComplete: 'current-password', textContentType: 'password' },
  code: {
    keyboardType: 'number-pad',
    autoComplete: 'one-time-code',
    textContentType: 'oneTimeCode',
  },
  text: {},
};

/**
 * Renders the field. It writes in the layout's direction; email and codes stay left to right.
 *
 * @param props - Label, value, change handler and kind.
 * @returns The field.
 * @see useTheme - colours, radius and spacing.
 */
export function TextField({
  label,
  value,
  onChangeText,
  secret = false,
  kind = 'text',
  onSubmitEditing,
}: TextFieldProps): React.JSX.Element {
  const theme = useTheme();
  const labelId = useId();
  return (
    <View style={{ gap: theme.space['1-5'] }}>
      <Text
        nativeID={labelId}
        style={[theme.text('label-default'), { color: theme.colors.foreground }]}
      >
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        aria-labelledby={labelId}
        value={value}
        onChangeText={onChangeText}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        {...KIND_PROPS[kind]}
        {...(onSubmitEditing ? { onSubmitEditing } : {})}
        placeholderTextColor={theme.colors['muted-foreground']}
        style={[
          theme.text('body-large'),
          {
            minHeight: 44,
            paddingHorizontal: theme.space['3'],
            borderWidth: 1,
            borderColor: theme.colors.input,
            borderRadius: theme.radius.md,
            color: theme.colors.foreground,
            backgroundColor: theme.colors.background,
            writingDirection: kind === 'email' || kind === 'code' ? 'ltr' : 'auto',
          },
        ]}
      />
    </View>
  );
}
