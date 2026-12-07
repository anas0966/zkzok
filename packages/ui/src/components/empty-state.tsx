/**
 * Empty state (Figma: Patterns › Empty state): shown when a list has nothing yet.
 * @module ui
 */
import type { ComponentProps, ReactNode } from 'react';
import { Icon, type IconName } from '../icons/icon.tsx';
import { mergeClassNames } from '../lib/class-names.ts';
import { SURFACE_DESCRIPTION_CLASSES, SURFACE_TITLE_CLASSES } from '../lib/surfaces.ts';

/** Props of `EmptyState`. */
export interface EmptyStateProps extends Omit<ComponentProps<'div'>, 'title'> {
  /** Icon in the 48px muted circle; defaults to `box`. */
  readonly icon?: IconName;
  /** Title (Heading/H5), rendered as an `h3`. */
  readonly title: ReactNode;
  /** What will appear here and how to start. */
  readonly description?: ReactNode;
  /** Optional buttons, e.g. Import and Create (Figma "Show actions"). */
  readonly actions?: ReactNode;
}

/**
 * Renders a centred, dashed-border block: 40px/32px padding, 12px gap, radius 12.
 *
 * Uses the surface classes from `lib/surfaces.ts` (title style shared with Card and Dialog).
 *
 * @param props - Icon, title, description, actions and native div props.
 * @returns The empty state.
 */
export function EmptyState({
  icon = 'box',
  title,
  description,
  actions,
  className,
  ...props
}: EmptyStateProps): React.JSX.Element {
  return (
    <div
      className={mergeClassNames(
        'flex w-full max-w-105 flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-background px-8 py-10 text-center',
        className,
      )}
      {...props}
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-foreground">
        <Icon name={icon} size={20} />
      </span>
      <h3 className={SURFACE_TITLE_CLASSES}>{title}</h3>
      {description !== undefined && <p className={SURFACE_DESCRIPTION_CLASSES}>{description}</p>}
      {actions !== undefined && (
        <div className="flex flex-wrap justify-center gap-2">{actions}</div>
      )}
    </div>
  );
}
