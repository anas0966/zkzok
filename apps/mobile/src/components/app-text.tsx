/**
 * Text in a Figma text style and a semantic colour; headings are announced as headings.
 * @module mobile
 */
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { useTheme, type ColorName, type TextStyleName } from '../theme/theme.tsx';

/** Props of `AppText`. */
export interface AppTextProps {
  /** The text style (default `body-default`). */
  readonly variant?: TextStyleName;
  /** The colour (default `foreground`). */
  readonly tone?: ColorName;
  /** The text. */
  readonly children: ReactNode;
}

/**
 * Renders text in the current language's style. It aligns to the start of the line, so it
 * follows the layout's direction.
 *
 * @param props - Style, colour and text.
 * @returns The text.
 * @see useTheme - the style and colour.
 */
export function AppText({
  variant = 'body-default',
  tone = 'foreground',
  children,
}: AppTextProps): React.JSX.Element {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole={variant.startsWith('heading') ? 'header' : 'text'}
      style={[theme.text(variant), { color: theme.colors[tone], textAlign: 'auto' }]}
    >
      {children}
    </Text>
  );
}
