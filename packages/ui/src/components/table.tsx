/**
 * Table (Figma: Patterns › Table cell): structural table parts with the Figma cell styles.
 * Sorting and paging belong to the Data table, built with its screens in phase 1.
 * @module ui
 */
import type { ComponentProps } from 'react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Props of `Table`. */
export interface TableProps extends ComponentProps<'table'> {
  /** Names the scrolling area for screen readers (usually the section title). */
  readonly label?: string;
}

/**
 * The table inside a bordered, rounded (radius 10) wrapper that scrolls horizontally on
 * narrow screens. The wrapper takes keyboard focus so the hidden columns can be scrolled
 * into view without a pointer (WCAG 2.1.1; axe `scrollable-region-focusable`), and with a
 * `label` it is a named region. It is `relative` so positioned content in the rows (such as
 * screen-reader-only text) scrolls with it instead of widening the page on phones.
 *
 * @param props - Native table props and the optional `label`.
 * @returns The wrapped table.
 * @see TableHead - header cells.
 * @see TableCell - body cells.
 */
export function Table({ className, label, ...props }: TableProps): React.JSX.Element {
  return (
    <div
      // A scrollable region must be reachable by keyboard.
      tabIndex={0}
      {...(label ? { role: 'region', 'aria-label': label } : {})}
      className="relative w-full overflow-x-auto rounded-lg border border-border bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <table
        className={mergeClassNames('w-full border-collapse text-foreground', className)}
        {...props}
      />
    </div>
  );
}

/**
 * The table head section.
 *
 * @param props - Native thead props.
 * @returns The thead.
 */
export function TableHeader(props: ComponentProps<'thead'>): React.JSX.Element {
  return <thead {...props} />;
}

/**
 * The table body section.
 *
 * @param props - Native tbody props.
 * @returns The tbody.
 */
export function TableBody(props: ComponentProps<'tbody'>): React.JSX.Element {
  return <tbody {...props} />;
}

/**
 * A row with a bottom border (none on the last body row, the wrapper border closes it).
 *
 * @param props - Native tr props.
 * @returns The row.
 */
export function TableRow({ className, ...props }: ComponentProps<'tr'>): React.JSX.Element {
  return (
    <tr
      className={mergeClassNames(
        'border-b border-border [tbody>&:last-child]:border-b-0',
        className,
      )}
      {...props}
    />
  );
}

/**
 * A header cell: 40px, 16px inline padding, 50% muted fill, Label/Default muted, start-aligned.
 *
 * @param props - Native th props.
 * @returns The header cell.
 */
export function TableHead({ className, ...props }: ComponentProps<'th'>): React.JSX.Element {
  return (
    <th
      className={mergeClassNames(
        'h-10 bg-muted/50 px-4 text-start align-middle text-label-default text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}

/**
 * A body cell: 52px, 16px inline padding, Body/Default.
 *
 * @param props - Native td props.
 * @returns The cell.
 */
export function TableCell({ className, ...props }: ComponentProps<'td'>): React.JSX.Element {
  return (
    <td
      className={mergeClassNames('h-13 px-4 align-middle text-body-default', className)}
      {...props}
    />
  );
}
