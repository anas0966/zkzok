/**
 * A list of short texts typed one at a time (product tags, an option's values, a search
 * synonym group's words): Enter or a comma adds the typed text, each one can be removed,
 * Backspace on an empty field removes the last. Suggestions come from a datalist.
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import { Badge, IconButton } from '@zkzok/ui';
import { useId, useState } from 'react';
import type { ProductCatalog } from '../messages.ts';

/** Props of `TagInput`. */
export interface TagInputProps {
  readonly id?: string;
  readonly values: readonly string[];
  readonly onChange: (values: readonly string[]) => void;
  /** Names the field for assistive technology. */
  readonly label: string;
  readonly placeholder?: string;
  readonly suggestions?: readonly string[];
  readonly maxLength: number;
  readonly maxCount: number;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;
  /** The remove button's name for a value (product messages by default). */
  readonly removeLabel?: (value: string) => string;
}

/**
 * Adds typed texts to a list: trimmed, without empties or repeats, up to the limit.
 *
 * @param values - The list.
 * @param typed - What was typed (commas separate several).
 * @param maxLength - The longest text kept (longer ones are cut).
 * @param maxCount - The most texts.
 * @returns The new list.
 */
function addTypedValues(
  values: readonly string[],
  typed: string,
  maxLength: number,
  maxCount: number,
): string[] {
  const next = [...values];
  for (const part of typed.split(/[,،]/u)) {
    const value = part.trim().slice(0, maxLength);
    if (value && !next.includes(value) && next.length < maxCount) next.push(value);
  }
  return next;
}

/**
 * The tag input.
 *
 * @param props - Values, change handler, label, suggestions and limits.
 * @returns The field.
 */
export function TagInput({
  id,
  values,
  onChange,
  label,
  placeholder,
  suggestions = [],
  maxLength,
  maxCount,
  disabled = false,
  invalid = false,
  describedBy,
  removeLabel,
}: TagInputProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const listId = useId();
  const [typed, setTyped] = useState('');
  const addTypedText = (): void => {
    if (typed.trim()) onChange(addTypedValues(values, typed, maxLength, maxCount));
    setTyped('');
  };
  return (
    <div
      className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border border-input bg-background px-2 py-1 focus-within:ring-2 focus-within:ring-ring aria-[invalid=true]:border-destructive"
      aria-invalid={invalid}
    >
      {values.map((value) => (
        <Badge key={value} variant="outline" className="gap-1">
          <bdi>{value}</bdi>
          {!disabled && (
            <IconButton
              type="button"
              icon="x"
              variant="ghost"
              size="sm"
              className="size-4"
              label={removeLabel?.(value) ?? t('admin.productEditor.tags.remove', { value })}
              onClick={() => {
                onChange(values.filter((other) => other !== value));
              }}
            />
          )}
        </Badge>
      ))}
      {!disabled && values.length < maxCount && (
        <input
          id={id}
          aria-label={label}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          list={suggestions.length > 0 ? listId : undefined}
          className="min-w-24 flex-1 bg-transparent text-body-default outline-none placeholder:text-muted-foreground"
          placeholder={placeholder}
          value={typed}
          maxLength={maxLength}
          onChange={(event) => {
            if (/[,،]/u.test(event.target.value)) {
              onChange(addTypedValues(values, event.target.value, maxLength, maxCount));
              setTyped('');
            } else setTyped(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addTypedText();
            } else if (event.key === 'Backspace' && typed === '' && values.length > 0) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={addTypedText}
        />
      )}
      {suggestions.length > 0 && (
        <datalist id={listId}>
          {suggestions
            .filter((suggestion) => !values.includes(suggestion))
            .map((suggestion) => (
              <option key={suggestion} value={suggestion} />
            ))}
        </datalist>
      )}
    </div>
  );
}
