/**
 * A labelled filter select for the admin's lists (activity log 86, stores 07).
 * @module admin
 */
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@zkzok/ui';

/** Props of `FilterSelect`. */
export interface FilterSelectProps {
  /** Names the select for assistive technology. */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Value and label pairs. */
  readonly options: readonly (readonly [string, string])[];
  /** The width and other classes of its wrapper (a filter's width by default). */
  readonly className?: string;
}

/**
 * One filter of a list: a select labelled for assistive technology.
 *
 * @param props - Label, value, change handler and options.
 * @returns The select.
 */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  className = 'w-44',
}: FilterSelectProps): React.JSX.Element {
  return (
    <div className={className}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map(([optionValue, optionLabel]) => (
            <SelectItem key={optionValue} value={optionValue}>
              {optionLabel}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
