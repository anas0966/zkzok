/**
 * A choice among a few buttons, one pressed, as a radio group (the editors' language switch,
 * the theme editor's preview size; P3-06).
 * @module admin
 */
import { mergeClassNames } from '@zkzok/ui';

/**
 * A choice among a few buttons, one pressed: the editing language (theme, pages, menus) or
 * the preview size.
 *
 * @param props - Its name, the options and the chosen one.
 * @param props.label - Its accessible name.
 * @param props.options - Values and their labels.
 * @param props.value - The chosen value.
 * @param props.onChange - Called with the new value.
 * @returns The choice.
 */
export function SegmentedChoice<V extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly { readonly value: V; readonly label: string }[];
  readonly value: V;
  readonly onChange: (value: V) => void;
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => {
            onChange(option.value);
          }}
          className={mergeClassNames(
            'rounded px-3 py-1 text-label-small outline-none focus-visible:ring-2 focus-visible:ring-ring',
            option.value === value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
