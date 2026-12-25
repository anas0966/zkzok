/**
 * The header of the admin's full-screen wizards (Figma 03–06 and 151–155): the brand, the
 * step dots with "Step n of m", and the way out on the other side.
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import { Icon } from '@zkzok/ui';
import type { ReactNode } from 'react';
import type { AdminCatalog } from './messages.ts';

/**
 * A wizard's header: the brand, the dots of its steps (done, current, next) with the step's
 * text, and `exit` (e.g. "Save & exit").
 *
 * @param props - The step, how many there are, their texts, and the way out.
 * @param props.step - The current step, from 1.
 * @param props.total - How many steps.
 * @param props.label - The progress group's name for assistive technology.
 * @param props.stepText - "Step n of m" as the wizard words it.
 * @param props.exit - The way out, or an empty slot.
 * @returns The header.
 */
export function WizardHeader({
  step,
  total,
  label,
  stepText,
  exit,
}: {
  readonly step: number;
  readonly total: number;
  readonly label: string;
  readonly stepText: string;
  readonly exit: ReactNode;
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <header className="flex items-center justify-between gap-4 border-b border-border px-6 py-3">
      <span className="flex items-center gap-2 text-heading-h5">
        <Icon name="store" size={20} />
        {t('admin.appName')}
      </span>
      <div className="flex items-center gap-3" aria-label={label} role="group">
        <ol className="flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: total }, (_, index) => index + 1).map((dot) => (
            <li
              key={dot}
              className={
                dot === step
                  ? 'h-1.5 w-5 rounded-full bg-foreground'
                  : dot < step
                    ? 'size-1.5 rounded-full bg-foreground'
                    : 'size-1.5 rounded-full bg-border'
              }
            />
          ))}
        </ol>
        <span className="text-body-small text-muted-foreground">{stepText}</span>
      </div>
      {exit}
    </header>
  );
}
