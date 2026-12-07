/**
 * Text and footer classes shared by the surfaces (Card, Dialog, Empty state), so their
 * titles, descriptions and action bars match Figma and each other.
 * @module ui
 */

/** Surface title: Heading/H5 in the foreground colour. */
export const SURFACE_TITLE_CLASSES = 'text-heading-h5 text-foreground';

/** Surface description: Body/Default, muted. */
export const SURFACE_DESCRIPTION_CLASSES = 'text-body-default text-muted-foreground';

/** Action bar: 40% muted fill, top border, 16px/24px padding, 8px gap, actions at the inline end. */
export const SURFACE_FOOTER_CLASSES =
  'flex items-center justify-end gap-2 border-t border-border bg-muted/40 px-6 py-4';
