/**
 * Surfaces of the store's screens (P6-03): a card, a row in a card, and a badge.
 * @module mobile
 */
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useTheme, type ColorName } from '../theme/theme.tsx';
import { AppText } from './app-text.tsx';

/** Props of `PhoneCard`. */
export interface PhoneCardProps {
  readonly children: ReactNode;
  /** Space inside; rows bring their own, so lists pass `false`. */
  readonly padded?: boolean;
}

/**
 * Renders a bordered card.
 *
 * @param props - The content.
 * @returns The card.
 */
export function PhoneCard({ children, padded = true }: PhoneCardProps): React.JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={{
        backgroundColor: theme.colors.card,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: theme.radius.xl,
        overflow: 'hidden',
        ...(padded ? { padding: theme.space['4'], gap: theme.space['2'] } : {}),
      }}
    >
      {children}
    </View>
  );
}

/** Props of `ListRow`. */
export interface ListRowProps {
  readonly title: string;
  readonly detail?: string;
  /** An icon or initials before the text. */
  readonly lead?: ReactNode;
  /** A badge or amount after the text. */
  readonly trailing?: ReactNode;
  /** Makes the row a button. */
  readonly onPress?: () => void;
  /** Draws the line above the row (every row but a card's first). */
  readonly divided?: boolean;
}

/**
 * Renders a row: a lead, a title with its detail, and what follows.
 *
 * @param props - The row's parts.
 * @returns The row.
 */
export function ListRow({
  title,
  detail,
  lead,
  trailing,
  onPress,
  divided = false,
}: ListRowProps): React.JSX.Element {
  const theme = useTheme();
  const content = (
    <View
      style={{
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.space['3'],
        paddingHorizontal: theme.space['4'],
        paddingVertical: theme.space['3'],
        borderTopWidth: divided ? 1 : 0,
        borderColor: theme.colors.border,
      }}
    >
      {lead}
      <View style={{ flex: 1, gap: theme.space['0-5'] }}>
        <AppText variant="body-medium">{title}</AppText>
        {detail === undefined ? null : (
          <AppText variant="body-small" tone="muted-foreground">
            {detail}
          </AppText>
        )}
      </View>
      {trailing}
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable accessibilityRole="button" onPress={onPress}>
      {content}
    </Pressable>
  );
}

/** Props of `IconTile`. */
export interface IconTileProps {
  readonly children: ReactNode;
}

/**
 * Renders the muted square behind a row's icon or initials.
 *
 * @param props - The icon.
 * @returns The tile.
 */
export function IconTile({ children }: IconTileProps): React.JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={{
        width: 36,
        height: 36,
        borderRadius: theme.radius.lg,
        backgroundColor: theme.colors.muted,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {children}
    </View>
  );
}

/** How a badge looks. */
export type BadgeTone = 'neutral' | 'highlight' | 'success' | 'warning' | 'destructive';

/** Each tone's background and text. */
const BADGE_COLORS: Readonly<Record<BadgeTone, { background: ColorName; text: ColorName }>> = {
  neutral: { background: 'secondary', text: 'secondary-foreground' },
  highlight: { background: 'info-subtle', text: 'info' },
  success: { background: 'success-subtle', text: 'success' },
  warning: { background: 'warning-subtle', text: 'warning' },
  destructive: { background: 'destructive-subtle', text: 'destructive' },
};

/** Props of `PhoneBadge`. */
export interface PhoneBadgeProps {
  readonly label: string;
  readonly tone?: BadgeTone;
}

/**
 * Renders a small label: a count, a status or a change.
 *
 * @param props - The label and its tone.
 * @returns The badge.
 */
export function PhoneBadge({ label, tone = 'neutral' }: PhoneBadgeProps): React.JSX.Element {
  const theme = useTheme();
  const colors = BADGE_COLORS[tone];
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        backgroundColor: theme.colors[colors.background],
        borderRadius: theme.radius.full,
        paddingHorizontal: theme.space['2'],
        paddingVertical: theme.space['0-5'],
      }}
    >
      <AppText variant="label-small" tone={colors.text}>
        {label}
      </AppText>
    </View>
  );
}
