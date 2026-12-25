/**
 * A list's search box and its settled text (orders 14, customers 20, the App Store 24): out
 * of the orders page, so a screen using them does not download that page (P5-02).
 * @module admin
 */
import { Icon, Input } from '@zkzok/ui';
import { useEffect, useState } from 'react';
import { useDebouncedValue } from './store-route.ts';

/** How long typing rests before the list searches. */
export const SEARCH_DELAY_MS = 300;

/**
 * The text typed in a list's search box (orders 14, customers 20): once typing rests, a
 * change is handed on (to the address's search).
 *
 * @param current - The search the list shows now.
 * @param onSettled - Takes the settled text (`undefined` when empty).
 * @returns The typed text and its setter.
 */
export function useSearchedText(
  current: string | undefined,
  onSettled: (text: string | undefined) => void,
): [string, (text: string) => void] {
  const [typed, setTyped] = useState(current ?? '');
  const settled = useDebouncedValue(typed, SEARCH_DELAY_MS);
  useEffect(() => {
    if (settled !== (current ?? '')) onSettled(settled || undefined);
    // Only a settled change of the typed text searches.
  }, [settled]);
  return [typed, setTyped];
}

/**
 * A list's search box (orders 14, customers 20): a search field with its icon.
 *
 * @param props - The field's name, placeholder, value and change handler.
 * @param props.label - Names the field.
 * @param props.placeholder - What it searches.
 * @param props.value - The typed text.
 * @param props.onChange - Takes the new text.
 * @returns The field.
 */
export function ListSearchField({
  label,
  placeholder,
  value,
  onChange,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <div className="relative min-w-56 flex-1 md:max-w-80">
      <Icon
        name="search"
        size={16}
        className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        className="ps-9"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}
