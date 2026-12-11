/**
 * Avatar (Figma: Design System › Avatar): a round picture with initials as fallback.
 * @module ui
 */
import { Avatar as AvatarPrimitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Box and initials text per Figma `Size`: sm 24px, md 32px, lg 40px. */
const AVATAR_SIZE_CLASSES = {
  sm: { box: 'size-6', text: 'text-label-small' },
  md: { box: 'size-8', text: 'text-label-small' },
  lg: { box: 'size-10', text: 'text-label-default' },
} as const;

/** Props of `Avatar`. */
export interface AvatarProps extends ComponentProps<typeof AvatarPrimitive.Root> {
  /** Initials shown while the image loads, when it fails, or when there is none. */
  readonly initials: string;
  /** Picture URL. */
  readonly src?: string;
  /** Text alternative of the picture, usually the person's name. */
  readonly alt?: string;
  /** Figma size; defaults to `md`. */
  readonly size?: keyof typeof AVATAR_SIZE_CLASSES;
}

/**
 * Shows a person's or store's picture in a circle on the muted fill, falling back to the
 * initials if the picture is missing or fails to load.
 *
 * @param props - Initials, optional picture and size.
 * @returns The avatar.
 */
export function Avatar({
  initials,
  src,
  alt = '',
  size = 'md',
  className,
  ...props
}: AvatarProps): React.JSX.Element {
  const classes = AVATAR_SIZE_CLASSES[size];
  return (
    <AvatarPrimitive.Root
      className={mergeClassNames(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted',
        classes.box,
        className,
      )}
      {...props}
    >
      {src && <AvatarPrimitive.Image src={src} alt={alt} className="size-full object-cover" />}
      <AvatarPrimitive.Fallback className={mergeClassNames('text-foreground', classes.text)}>
        {initials}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

/** Splits words into user-perceived characters (a first letter may be several code points). */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Makes up to two initials from a name, for `Avatar`'s fallback.
 *
 * @param name - A person's or store's name.
 * @returns The initials, upper-cased.
 * @see Avatar - shows them when there is no picture.
 */
export function readInitials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => GRAPHEMES.segment(word)[Symbol.iterator]().next().value?.segment ?? '')
    .join('')
    .toUpperCase();
}
