/**
 * Skeleton (Figma: Design System › Skeleton): placeholders shown while content loads.
 * @module ui
 */
import type { ComponentProps } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Default size and radius per Figma `Shape`; pass a size class to override. */
const SKELETON_SHAPE_CLASSES = {
  line: 'h-3 w-full rounded-sm',
  circle: 'size-10 rounded-full',
  block: 'h-30 w-full rounded-lg',
} as const;

/** Props of `Skeleton`. */
export interface SkeletonProps extends ComponentProps<'div'> {
  /** Figma shape; defaults to `line`. */
  readonly shape?: keyof typeof SKELETON_SHAPE_CLASSES;
}

/**
 * Renders a pulsing placeholder (pulse only when motion is allowed). It is hidden from
 * screen readers; mark the loading region with `aria-busy` instead.
 *
 * @param props - Shape and native div props.
 * @returns The placeholder.
 */
export function Skeleton({
  shape = 'line',
  className,
  ...props
}: SkeletonProps): React.JSX.Element {
  return (
    <div
      aria-hidden="true"
      className={mergeClassNames(
        'bg-skeleton motion-safe:animate-pulse',
        SKELETON_SHAPE_CLASSES[shape],
        className,
      )}
      {...props}
    />
  );
}
