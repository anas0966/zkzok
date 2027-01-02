/**
 * A text action: a link to the web admin or a quiet choice on a form.
 * @module mobile
 */
import { Pressable } from 'react-native';
import { AppText } from './app-text.tsx';

/** Props of `TextLink`. */
export interface TextLinkProps {
  /** The text. */
  readonly label: string;
  /** What it does. */
  readonly onPress: () => void;
  /** Announced as a link (leaves the app) rather than a button. */
  readonly external?: boolean;
}

/**
 * Renders the action, 44 points tall so a thumb finds it.
 *
 * @param props - Text, action and kind.
 * @returns The action.
 */
export function TextLink({ label, onPress, external = false }: TextLinkProps): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole={external ? 'link' : 'button'}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center' }}
    >
      <AppText variant="label-default" tone="brand">
        {label}
      </AppText>
    </Pressable>
  );
}
