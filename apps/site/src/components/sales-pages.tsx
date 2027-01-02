/**
 * The sales pages (P5-13): screen 206 (contact sales), the thanks page it leads to, and the
 * sales form that 206 and the enterprise page (196) share. The form is a plain post to the
 * API, which answers with a redirect back here, so it works without JavaScript; the page's
 * script only shows the reason when a post comes back unsent (`lib/form-errors.ts`).
 * @module site
 */
import { Button, FormField, Icon, Input, NativeSelect, Textarea } from '@zkzok/ui';
import type { SiteMessageKey } from '../lib/site-messages.ts';
import { buildSitePath } from '../lib/site-routes.ts';
import { useSite, useSiteText } from './site-context.tsx';
import { CheckLine, SectionHeading } from './site-sections.tsx';
import { SITE_COLUMN } from './site-shell.tsx';

/** What a contact request is about, as the API accepts it. */
const TOPICS = ['newStore', 'migration', 'severalStores', 'enterprise', 'other'] as const;

/** Monthly sales bands, as the API accepts them. */
const BANDS = ['none', 'under10k', 'from10k', 'from50k', 'over250k'] as const;

/** Store counts, as the API accepts them. */
const STORE_COUNTS = ['2-5', '6-20', '21-50', '50+'] as const;

/** Main markets, as the API accepts them. */
const MARKETS = ['sa', 'ae', 'jo', 'kw', 'gcc', 'other'] as const;

/** The reasons a post comes back unsent. */
const FORM_ERRORS = ['invalid', 'busy'] as const;

/**
 * A dropdown of choices, the first option asking to choose.
 *
 * @param props - The field.
 * @param props.name - The field's name in the post.
 * @param props.label - Its label.
 * @param props.options - Each choice's value and label.
 * @returns The field.
 */
function ChoiceField({
  name,
  label,
  options,
}: {
  readonly name: string;
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <FormField label={label}>
      <NativeSelect name={name} defaultValue="">
        <option value="">{t('site.sales.choose')}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </FormField>
  );
}

/**
 * The sales form: name, email, phone and, by form, what they need (206) or their company,
 * stores and market (196). A hidden trap field catches robots; the API drops their posts.
 *
 * @param props - Which form.
 * @param props.kind - `contact` (206) or `enterprise` (196).
 * @returns The form.
 */
export function SalesForm({
  kind,
}: {
  readonly kind: 'contact' | 'enterprise';
}): React.JSX.Element {
  const { apiUrl, route } = useSite();
  const { t } = useSiteText();
  const optional = ` (${t('site.sales.optional')})`;
  return (
    <form
      id="sales-form"
      action={`${apiUrl}/site/v1/sales-requests`}
      method="post"
      aria-label={t('site.sales.form')}
      className="flex scroll-mt-8 flex-col gap-4 rounded-xl border border-border bg-card p-6 shadow-md"
    >
      {FORM_ERRORS.map((error) => (
        <p
          key={error}
          role="alert"
          hidden
          data-form-error={error}
          className="rounded-md bg-destructive-subtle px-3 py-2 text-body-small text-destructive"
        >
          {t(`site.sales.error.${error}`)}
        </p>
      ))}
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="locale" value={route.locale} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('site.sales.name')}>
          <Input name="name" required maxLength={120} autoComplete="name" />
        </FormField>
        <FormField label={t('site.sales.phone') + optional}>
          <Input name="phone" type="tel" maxLength={32} autoComplete="tel" dir="ltr" />
        </FormField>
      </div>
      <FormField label={t('site.sales.email')}>
        <Input name="email" type="email" required maxLength={254} autoComplete="email" dir="ltr" />
      </FormField>
      {kind === 'enterprise' ? (
        <>
          <FormField label={t('site.sales.company') + optional}>
            <Input name="company" maxLength={160} autoComplete="organization" />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <ChoiceField
              name="stores"
              label={t('site.sales.stores')}
              options={STORE_COUNTS.map((value) => ({ value, label: value }))}
            />
            <ChoiceField
              name="market"
              label={t('site.sales.market')}
              options={MARKETS.map((value) => ({
                value,
                label: t(`site.sales.market.${value}` as SiteMessageKey),
              }))}
            />
          </div>
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <ChoiceField
            name="topic"
            label={t('site.sales.topic')}
            options={TOPICS.map((value) => ({
              value,
              label: t(`site.sales.topic.${value}` as SiteMessageKey),
            }))}
          />
          <ChoiceField
            name="monthlySales"
            label={t('site.sales.monthlySales')}
            options={BANDS.map((value) => ({
              value,
              label: t(`site.sales.band.${value}` as SiteMessageKey),
            }))}
          />
        </div>
      )}
      <FormField label={t('site.sales.message') + optional}>
        <Textarea
          name="message"
          maxLength={2000}
          rows={4}
          placeholder={t('site.sales.messagePlaceholder')}
        />
      </FormField>
      {route.locale === 'en' && (
        <label className="flex items-center gap-2 text-body-default">
          <input type="checkbox" name="replyArabic" className="size-4 accent-primary" />
          {t('site.sales.replyArabic')}
        </label>
      )}
      <div aria-hidden="true" className="absolute -start-[9999px] h-px w-px overflow-hidden">
        <label>
          {t('site.sales.trap')}
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <Button type="submit" variant="brand">
        <Icon name="send" />
        {t(kind === 'enterprise' ? 'site.link.contact' : 'site.sales.send')}
      </Button>
    </form>
  );
}

/**
 * Screen 206: contact sales, the form beside the promise of a reply.
 *
 * @returns The page's content.
 */
export function SiteContactPage(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} relative grid items-start gap-12 py-20 lg:grid-cols-2`}>
      <SectionHeading
        level={1}
        eyebrow={t('site.contact.eyebrow')}
        title={t('site.contact.title')}
        lede={t('site.contact.lede')}
      />
      <SalesForm kind="contact" />
    </section>
  );
}

/**
 * The enterprise page's sales section (196): the promise and three points beside the form.
 *
 * @returns The section.
 */
export function EnterpriseSalesSection(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} relative grid items-start gap-12 py-20 lg:grid-cols-2`}>
      <div className="flex flex-col gap-6">
        <SectionHeading
          eyebrow={t('site.enterprise.form.eyebrow')}
          title={t('site.enterprise.form.title')}
          lede={t('site.enterprise.form.lede')}
        />
        <ul className="flex flex-col gap-3 text-body-default">
          <CheckLine>{t('site.enterprise.form.point1')}</CheckLine>
          <CheckLine>{t('site.enterprise.form.point2')}</CheckLine>
          <CheckLine>{t('site.enterprise.form.point3')}</CheckLine>
        </ul>
      </div>
      <SalesForm kind="enterprise" />
    </section>
  );
}

/**
 * The page a sent request lands on.
 *
 * @returns The page's content.
 */
export function SiteContactThanksPage(): React.JSX.Element {
  const { route } = useSite();
  const { t } = useSiteText();
  return (
    <section className={`${SITE_COLUMN} flex flex-col items-center gap-5 py-32 text-center`}>
      <span className="grid size-12 place-items-center rounded-full bg-success-subtle text-success">
        <Icon name="check" size={24} />
      </span>
      <h1 className="text-heading-h1">{t('site.thanks.title')}</h1>
      <p className="max-w-xl text-body-large text-muted-foreground">{t('site.thanks.body')}</p>
      <a href={buildSitePath(route.locale, 'home')} className="text-label-default text-brand">
        {t('site.thanks.home')}
      </a>
    </section>
  );
}
