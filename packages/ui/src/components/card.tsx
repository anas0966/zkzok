/**
 * Card (Figma: Patterns › Card): a bordered container with header, content and footer.
 * @module ui
 */
import type { ComponentProps, ReactNode } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';
import {
  SURFACE_DESCRIPTION_CLASSES,
  SURFACE_FOOTER_CLASSES,
  SURFACE_TITLE_CLASSES,
} from '../lib/surfaces.ts';

/**
 * The card container: radius 12, card fill, border, xs shadow.
 *
 * @param props - Native div props.
 * @returns The card.
 * @see CardHeader - its title area.
 */
export function Card({ className, ...props }: ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      className={mergeClassNames(
        'flex flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs',
        className,
      )}
      {...props}
    />
  );
}

/** Props of `CardHeader`. */
export interface CardHeaderProps extends Omit<ComponentProps<'div'>, 'title'> {
  /** Title (Heading/H5), rendered as an `h3`. */
  readonly title: ReactNode;
  /** Optional description (Body/Default, muted). */
  readonly description?: ReactNode;
}

/**
 * The card's title area: 24px padding without the bottom, 4px gap. Extra children (e.g. an
 * action button) follow the description.
 *
 * Uses the surface classes from `lib/surfaces.ts` (title style shared with Dialog and Empty state).
 *
 * @param props - Title, description and native div props.
 * @returns The header.
 */
export function CardHeader({
  title,
  description,
  className,
  children,
  ...props
}: CardHeaderProps): React.JSX.Element {
  return (
    <div className={mergeClassNames('flex flex-col gap-1 px-6 pt-6', className)} {...props}>
      <h3 className={SURFACE_TITLE_CLASSES}>{title}</h3>
      {description !== undefined && <p className={SURFACE_DESCRIPTION_CLASSES}>{description}</p>}
      {children}
    </div>
  );
}

/**
 * The card body: 24px padding.
 *
 * @param props - Native div props.
 * @returns The content area.
 */
export function CardContent({ className, ...props }: ComponentProps<'div'>): React.JSX.Element {
  return <div className={mergeClassNames('p-6', className)} {...props} />;
}

/**
 * The card's action bar, actions at the inline end. It stays at the bottom when the card is
 * stretched (e.g. in a grid row with a taller neighbour).
 *
 * Uses the surface classes from `lib/surfaces.ts` (footer shared with Dialog).
 *
 * @param props - Native div props, usually buttons as children.
 * @returns The footer.
 */
export function CardFooter({ className, ...props }: ComponentProps<'div'>): React.JSX.Element {
  return (
    <div className={mergeClassNames(SURFACE_FOOTER_CLASSES, 'mt-auto', className)} {...props} />
  );
}
