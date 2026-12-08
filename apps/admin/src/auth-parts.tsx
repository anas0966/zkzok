/**
 * Building blocks shared by the guest screens and the security settings: form heading,
 * error alert, password field and rules, and the 6-digit code field.
 * @module admin
 */
import {
  findPasswordPolicyProblems,
  type PasswordPolicyProblem,
} from '@zkzok/core/identity/password-policy';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Icon, IconButton, Input } from '@zkzok/ui';
import { useState, type ReactNode } from 'react';
import { readAuthErrorMessageKey } from './auth.ts';
import type { AdminCatalog } from './messages.ts';

/** Rules listed under a new password, in display order. */
const PASSWORD_RULES = [
  'tooShort',
  'missingDigit',
] as const satisfies readonly PasswordPolicyProblem[];

/** Props of `AuthHeading`. */
interface AuthHeadingProps {
  readonly title: string;
  readonly description: ReactNode;
}

/**
 * Title and description of a guest form; the title is the page's main heading.
 *
 * @param props - Title and description.
 * @returns The heading block.
 */
export function AuthHeading({ title, description }: AuthHeadingProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <h1 className="text-heading-h3">{title}</h1>
      <p className="text-body-default text-muted-foreground">{description}</p>
    </div>
  );
}

/**
 * Shows why the last request failed, announced to assistive technology.
 *
 * @param props - What the request threw, if anything.
 * @returns The alert, or nothing.
 * @see readAuthErrorMessageKey - the message.
 */
export function AuthErrorAlert({ error }: { readonly error: unknown }): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  if (!error) return null;
  return (
    <Alert variant="destructive" title={t('admin.auth.error.title')} role="alert">
      {t(readAuthErrorMessageKey(error))}
    </Alert>
  );
}

/** Props of `PasswordInput`. */
interface PasswordInputProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete: 'current-password' | 'new-password';
}

/**
 * A password field with a show/hide button at its end. Used inside a `FormField`.
 *
 * @param props - Value, change handler and autocomplete hint.
 * @returns The input and its toggle.
 */
export function PasswordInput({
  value,
  onChange,
  autoComplete,
}: PasswordInputProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        type={visible ? 'text' : 'password'}
        value={value}
        required
        autoComplete={autoComplete}
        className="pe-10"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <IconButton
        type="button"
        icon="eye"
        size="sm"
        label={t(visible ? 'admin.auth.hidePassword' : 'admin.auth.showPassword')}
        aria-pressed={visible}
        className="absolute end-1 top-1/2 -translate-y-1/2"
        onClick={() => {
          setVisible((shown) => !shown);
        }}
      />
    </div>
  );
}

/**
 * The strength rules under a new password, each ticked as soon as it is met.
 *
 * @param props - The password being typed.
 * @returns The rule list.
 * @see findPasswordPolicyProblems - the same rules the server enforces.
 */
export function PasswordRules({ password }: { readonly password: string }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const problems = findPasswordPolicyProblems(password);
  return (
    <ul className="flex flex-col gap-1 text-body-small">
      {PASSWORD_RULES.map((rule) => {
        const met = password.length > 0 && !problems.includes(rule);
        return (
          <li
            key={rule}
            className={
              met
                ? 'flex items-center gap-2 text-success'
                : 'flex items-center gap-2 text-muted-foreground'
            }
          >
            <Icon name={met ? 'ccheck' : 'circle'} size={14} />
            {t(`admin.auth.password.${rule}`)}
          </li>
        );
      })}
    </ul>
  );
}

/** Props of `CodeInput`. */
interface CodeInputProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Characters expected; 6 for email and authenticator codes. */
  readonly length?: number;
}

/**
 * A one-time code field (screens 02, 53, 54): digits only, left-to-right in both
 * languages, spaced for reading, and offered by the phone's keyboard and autofill.
 * Used inside a `FormField`.
 *
 * @param props - Value, change handler and expected length.
 * @returns The input.
 */
export function CodeInput({ value, onChange, length = 6 }: CodeInputProps): React.JSX.Element {
  return (
    <Input
      value={value}
      required
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern={`[0-9]{${String(length)}}`}
      maxLength={length}
      dir="ltr"
      className="text-center tracking-[0.5em]"
      onChange={(event) => {
        onChange(event.target.value.replaceAll(/\D/g, ''));
      }}
    />
  );
}
