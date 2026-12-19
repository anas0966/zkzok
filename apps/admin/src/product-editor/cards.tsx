/**
 * The product editor's cards (Figma 18): title and description, pricing, inventory and
 * shipping, search engine listing, status and scheduling, sales channels, and organisation.
 * Each edits one part of the form; the page holds the form and saves it.
 * @module admin
 */
import { PRODUCT_LIMITS, createProductHandle } from '@zkzok/core/catalog/rules';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { parseMinorUnits } from '@zkzok/core/stores/money';
import { formatNumber, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  FormField,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Textarea,
  mergeClassNames,
} from '@zkzok/ui';
import { useId } from 'react';
import type { ProductCatalog } from '../messages.ts';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import type { ProductStatus } from '../products-api.ts';
import {
  calculateProfit,
  type ProductForm,
  type ProductFormErrors,
  type SharedVariantForm,
} from './form.ts';
import { RichTextEditor } from './rich-text-editor.tsx';
import { TagInput } from './tag-input.tsx';

/** The admin translator. */
type Translate = ReturnType<typeof useI18n<ProductCatalog>>['t'];

/** What every card receives. */
export interface CardProps {
  readonly form: ProductForm;
  readonly onChange: (change: Partial<ProductForm>) => void;
  readonly errors: ProductFormErrors;
  readonly readOnly: boolean;
}

/**
 * The message of a field's problem, if any.
 *
 * @param t - The admin translator.
 * @param errors - The form's problems.
 * @param field - The field.
 * @returns The message, or `undefined`.
 */
function describeFieldError(
  t: Translate,
  errors: ProductFormErrors,
  field: string,
): string | undefined {
  const error = errors[field];
  return error ? t(`admin.productEditor.error.${error}`) : undefined;
}

/**
 * Title and description (Figma 18, first card).
 *
 * @param props - The form and its handlers.
 * @returns The card.
 */
export function DetailsCard({ form, onChange, errors, readOnly }: CardProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const descriptionLabelId = useId();
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6">
        <FormField
          label={t('admin.productEditor.title')}
          error={describeFieldError(t, errors, 'title')}
        >
          <Input
            value={form.title}
            maxLength={PRODUCT_LIMITS.titleLength}
            disabled={readOnly}
            dir="auto"
            onChange={(event) => {
              onChange({ title: event.target.value });
            }}
          />
        </FormField>
        <div className="flex flex-col gap-2">
          <span id={descriptionLabelId} className="text-label-default">
            {t('admin.productEditor.description.label')}
          </span>
          <RichTextEditor
            value={form.descriptionHtml}
            labelledBy={descriptionLabelId}
            readOnly={readOnly}
            onChange={(descriptionHtml) => {
              onChange({ descriptionHtml });
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** Props of cards that edit the shared variant fields. */
interface SharedCardProps extends CardProps {
  readonly currency: StoreCurrency;
  readonly locale: SupportedLocale;
}

/**
 * Changes some shared variant fields.
 *
 * @param props - The card's props.
 * @param change - The fields to change.
 */
function updateShared(props: CardProps, change: Partial<SharedVariantForm>): void {
  props.onChange({ shared: { ...props.form.shared, ...change } });
}

/**
 * An amount input with its currency in front (also the market price fields, 18c).
 *
 * @param props - Label, value, change handler, error, currency and read-only.
 * @returns The field.
 */
export function AmountField({
  label,
  value,
  onChange,
  error,
  currency,
  readOnly,
  helper,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly error: string | undefined;
  readonly currency: StoreCurrency;
  readonly readOnly: boolean;
  readonly helper?: string;
}): React.JSX.Element {
  return (
    <FormField label={label} error={error} {...(helper ? { helper } : {})}>
      <div className="relative" dir="ltr">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-body-small text-muted-foreground"
        >
          {currency}
        </span>
        <Input
          inputMode="decimal"
          className="ps-12"
          value={value}
          disabled={readOnly}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      </div>
    </FormField>
  );
}

/**
 * Pricing (Figma 18): price (for a product without options; new variants start from it),
 * compare-at price, cost, profit and margin, and tax.
 *
 * @param props - The form, currency and handlers.
 * @returns The card.
 */
export function PricingCard(props: SharedCardProps): React.JSX.Element {
  const { form, errors, readOnly, currency, locale } = props;
  const { t } = useI18n<ProductCatalog>();
  const hasOptions = form.options.length > 0;
  const profit = calculateProfit(
    parseMinorUnits(form.shared.price, currency),
    parseMinorUnits(form.shared.cost, currency),
  );
  return (
    <Card>
      <CardHeader title={t('admin.productEditor.pricing.title')} />
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <AmountField
            label={t(
              hasOptions
                ? 'admin.productEditor.pricing.defaultPrice'
                : 'admin.productEditor.pricing.price',
            )}
            {...(hasOptions ? { helper: t('admin.productEditor.pricing.defaultPriceHelp') } : {})}
            value={form.shared.price}
            error={describeFieldError(t, errors, 'price')}
            currency={currency}
            readOnly={readOnly}
            onChange={(price) => {
              updateShared(props, { price });
            }}
          />
          <AmountField
            label={t('admin.productEditor.pricing.compareAt')}
            value={form.shared.compareAt}
            error={describeFieldError(t, errors, 'compareAt')}
            currency={currency}
            readOnly={readOnly}
            onChange={(compareAt) => {
              updateShared(props, { compareAt });
            }}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <AmountField
            label={t('admin.productEditor.pricing.cost')}
            value={form.shared.cost}
            error={describeFieldError(t, errors, 'cost')}
            currency={currency}
            readOnly={readOnly}
            onChange={(cost) => {
              updateShared(props, { cost });
            }}
          />
          <div className="flex flex-col gap-2">
            <span className="text-label-default">{t('admin.productEditor.pricing.profit')}</span>
            <output className="flex h-9 items-center rounded-md border border-border bg-muted px-3 tabular-nums">
              {profit ? formatMinorAmount(locale, profit.profitMinor, currency) : '—'}
            </output>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-label-default">{t('admin.productEditor.pricing.margin')}</span>
            <output className="flex h-9 items-center rounded-md border border-border bg-muted px-3 tabular-nums">
              {profit
                ? formatNumber(locale, profit.marginPercent / 100, { style: 'percent' })
                : '—'}
            </output>
          </div>
        </div>
        <label className="flex items-center gap-2 text-body-default">
          <Checkbox
            checked={form.shared.taxable}
            disabled={readOnly}
            onCheckedChange={(checked) => {
              updateShared(props, { taxable: checked === true });
            }}
          />
          {t('admin.productEditor.pricing.taxable')}
        </label>
      </CardContent>
    </Card>
  );
}

/**
 * A labelled switch row (track quantity, continue selling).
 *
 * @param props - Label, helper text, value, change handler and read-only.
 * @returns The row.
 */
export function SwitchRow({
  label,
  helper,
  checked,
  onChange,
  readOnly,
}: {
  readonly label: string;
  readonly helper?: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly readOnly: boolean;
}): React.JSX.Element {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <label htmlFor={id} className="flex flex-col">
        <span className="text-label-default">{label}</span>
        {helper && <span className="text-body-small text-muted-foreground">{helper}</span>}
      </label>
      <Switch id={id} checked={checked} disabled={readOnly} onCheckedChange={onChange} />
    </div>
  );
}

/**
 * A measure input with its unit after it.
 *
 * @param props - Label, value, unit, error, change handler and read-only.
 * @returns The field.
 */
function MeasureField({
  label,
  value,
  unit,
  error,
  onChange,
  readOnly,
}: {
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
  readonly readOnly: boolean;
}): React.JSX.Element {
  return (
    <FormField label={`${label} (${unit})`} error={error}>
      <Input
        inputMode="decimal"
        dir="ltr"
        value={value}
        disabled={readOnly}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </FormField>
  );
}

/** Countries offered as "Country of origin" (ISO 3166-1 alpha-2), in the admin's language. */
const ORIGIN_COUNTRIES = [
  'JO',
  'SA',
  'AE',
  'KW',
  'QA',
  'BH',
  'OM',
  'EG',
  'IQ',
  'MA',
  'PS',
  'LB',
  'SY',
  'TR',
  'CN',
  'IN',
  'BD',
  'VN',
  'PK',
  'IT',
  'PT',
  'ES',
  'FR',
  'DE',
  'GB',
  'US',
] as const;

/**
 * Inventory and shipping (Figma 18): SKU and barcode (without options), quantity tracking,
 * selling when out of stock, physical or digital, weight, dimensions, HS code and origin.
 *
 * @param props - The form, language and handlers.
 * @returns The card.
 */
export function InventoryCard(props: SharedCardProps): React.JSX.Element {
  const { form, errors, readOnly, locale } = props;
  const { t } = useI18n<ProductCatalog>();
  const shared = form.shared;
  const hasOptions = form.options.length > 0;
  const regionNames = new Intl.DisplayNames([locale], { type: 'region' });
  const originLabelId = useId();
  return (
    <Card>
      <CardHeader title={t('admin.productEditor.inventory.title')} />
      <CardContent className="flex flex-col gap-4">
        {!hasOptions && (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={t('admin.productEditor.inventory.sku')}
              error={describeFieldError(t, errors, 'sku')}
            >
              <Input
                dir="ltr"
                maxLength={PRODUCT_LIMITS.codeLength}
                value={shared.sku}
                disabled={readOnly}
                onChange={(event) => {
                  updateShared(props, { sku: event.target.value });
                }}
              />
            </FormField>
            <FormField label={t('admin.productEditor.inventory.barcode')}>
              <Input
                dir="ltr"
                maxLength={PRODUCT_LIMITS.codeLength}
                value={shared.barcode}
                disabled={readOnly}
                onChange={(event) => {
                  updateShared(props, { barcode: event.target.value });
                }}
              />
            </FormField>
          </div>
        )}
        <SwitchRow
          label={t('admin.productEditor.inventory.track')}
          checked={shared.trackQuantity}
          readOnly={readOnly}
          onChange={(trackQuantity) => {
            updateShared(props, { trackQuantity });
          }}
        />
        {shared.trackQuantity && !hasOptions && (
          <FormField
            label={t('admin.productEditor.inventory.lowStock')}
            helper={t('admin.productEditor.inventory.lowStockHelp')}
            error={describeFieldError(t, errors, 'lowStockThreshold')}
            className="sm:max-w-60"
          >
            <Input
              inputMode="numeric"
              dir="ltr"
              value={shared.lowStock}
              disabled={readOnly}
              onChange={(event) => {
                updateShared(props, { lowStock: event.target.value });
              }}
            />
          </FormField>
        )}
        <SwitchRow
          label={t('admin.productEditor.inventory.continueSelling')}
          helper={t('admin.productEditor.inventory.continueSellingHelp')}
          checked={shared.continueSelling}
          readOnly={readOnly}
          onChange={(continueSelling) => {
            updateShared(props, { continueSelling });
          }}
        />
        <div
          role="radiogroup"
          aria-label={t('admin.productEditor.inventory.kind')}
          className="flex self-start rounded-md bg-muted p-1"
        >
          {([true, false] as const).map((physical) => (
            <button
              key={String(physical)}
              type="button"
              role="radio"
              aria-checked={shared.physical === physical}
              disabled={readOnly}
              className={mergeClassNames(
                'rounded-sm px-3 py-1 text-label-default text-muted-foreground',
                shared.physical === physical && 'bg-background text-foreground shadow-sm',
              )}
              onClick={() => {
                updateShared(props, { physical });
              }}
            >
              {t(
                physical
                  ? 'admin.productEditor.inventory.physical'
                  : 'admin.productEditor.inventory.digital',
              )}
            </button>
          ))}
        </div>
        {shared.physical && (
          <>
            <div className="grid gap-4 sm:grid-cols-4">
              <MeasureField
                label={t('admin.productEditor.inventory.weight')}
                unit={t('admin.productEditor.unit.kg')}
                value={shared.weightKg}
                error={describeFieldError(t, errors, 'weightGrams')}
                readOnly={readOnly}
                onChange={(weightKg) => {
                  updateShared(props, { weightKg });
                }}
              />
              <MeasureField
                label={t('admin.productEditor.inventory.length')}
                unit={t('admin.productEditor.unit.cm')}
                value={shared.lengthCm}
                error={describeFieldError(t, errors, 'lengthMm')}
                readOnly={readOnly}
                onChange={(lengthCm) => {
                  updateShared(props, { lengthCm });
                }}
              />
              <MeasureField
                label={t('admin.productEditor.inventory.width')}
                unit={t('admin.productEditor.unit.cm')}
                value={shared.widthCm}
                error={describeFieldError(t, errors, 'widthMm')}
                readOnly={readOnly}
                onChange={(widthCm) => {
                  updateShared(props, { widthCm });
                }}
              />
              <MeasureField
                label={t('admin.productEditor.inventory.height')}
                unit={t('admin.productEditor.unit.cm')}
                value={shared.heightCm}
                error={describeFieldError(t, errors, 'heightMm')}
                readOnly={readOnly}
                onChange={(heightCm) => {
                  updateShared(props, { heightCm });
                }}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('admin.productEditor.inventory.hsCode')}>
                <Input
                  dir="ltr"
                  maxLength={16}
                  value={shared.hsCode}
                  disabled={readOnly}
                  onChange={(event) => {
                    updateShared(props, { hsCode: event.target.value });
                  }}
                />
              </FormField>
              <div className="flex flex-col gap-2">
                <span className="text-label-default" id={originLabelId}>
                  {t('admin.productEditor.inventory.origin')}
                </span>
                <Select
                  value={shared.originCountry || 'none'}
                  disabled={readOnly}
                  onValueChange={(value) => {
                    updateShared(props, { originCountry: value === 'none' ? '' : value });
                  }}
                >
                  <SelectTrigger aria-labelledby={originLabelId}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {t('admin.productEditor.inventory.originNone')}
                    </SelectItem>
                    {ORIGIN_COUNTRIES.map((country) => (
                      <SelectItem key={country} value={country}>
                        {regionNames.of(country) ?? country}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** The fields the search engine listing shows and edits (a product's or a collection's). */
export type SeoFields = Pick<
  ProductForm,
  'title' | 'descriptionHtml' | 'seoTitle' | 'seoDescription' | 'handle'
>;

/** Props of `SeoCard`. */
export interface SeoCardProps {
  readonly form: SeoFields;
  readonly onChange: (change: Partial<SeoFields>) => void;
  readonly errors: ProductFormErrors;
  readonly readOnly: boolean;
  readonly storeAddress: string;
  /** The storefront path the handle lives under (P2-06: collections; P3-06b: content pages). */
  readonly section?: 'products' | 'collections' | 'pages';
  /** What the preview shows without a title (content pages bring their own words). */
  readonly untitledLabel?: string;
}

/**
 * Search engine listing (Figma 18 and 65; content pages, P3-06b): title, description and
 * address, with a preview of how the result reads.
 *
 * @param props - The fields, the store's address and section, and handlers.
 * @returns The card.
 */
export function SeoCard({
  form,
  onChange,
  errors,
  readOnly,
  storeAddress,
  section = 'products',
  untitledLabel,
}: SeoCardProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const handle = form.handle || createProductHandle(form.title);
  const description =
    form.seoDescription ||
    form.descriptionHtml
      .replace(/<[^>]*>/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  return (
    <Card>
      <CardHeader title={t('admin.productEditor.seo.title')} />
      <CardContent className="flex flex-col gap-4">
        <div
          className="flex flex-col gap-1 rounded-md bg-muted p-3"
          aria-label={t('admin.productEditor.seo.preview')}
        >
          <span className="text-body-small text-muted-foreground" dir="ltr">
            {t('admin.productEditor.seo.path', { address: storeAddress, section, handle })}
          </span>
          <span className="text-body-large text-info">
            {form.seoTitle ||
              form.title ||
              (untitledLabel ??
                t(
                  section === 'products'
                    ? 'admin.productEditor.untitled'
                    : 'admin.collectionEditor.untitled',
                ))}
          </span>
          <span className="line-clamp-2 text-body-small text-muted-foreground">{description}</span>
        </div>
        <FormField
          label={t('admin.productEditor.seo.pageTitle')}
          helper={t('admin.productEditor.seo.count', {
            count: form.seoTitle.length,
            max: PRODUCT_LIMITS.seoTitleLength,
          })}
          error={describeFieldError(t, errors, 'seoTitle')}
        >
          <Input
            value={form.seoTitle}
            dir="auto"
            disabled={readOnly}
            onChange={(event) => {
              onChange({ seoTitle: event.target.value });
            }}
          />
        </FormField>
        <FormField
          label={t('admin.productEditor.seo.metaDescription')}
          helper={t('admin.productEditor.seo.count', {
            count: form.seoDescription.length,
            max: PRODUCT_LIMITS.seoDescriptionLength,
          })}
          error={describeFieldError(t, errors, 'seoDescription')}
        >
          <Textarea
            rows={3}
            dir="auto"
            value={form.seoDescription}
            disabled={readOnly}
            onChange={(event) => {
              onChange({ seoDescription: event.target.value });
            }}
          />
        </FormField>
        <FormField
          label={t('admin.productEditor.seo.handle')}
          helper={t('admin.productEditor.seo.handleHelp')}
          error={describeFieldError(t, errors, 'handle')}
        >
          <Input
            dir="auto"
            placeholder={createProductHandle(form.title || 'product')}
            maxLength={PRODUCT_LIMITS.handleLength}
            value={form.handle}
            disabled={readOnly}
            onChange={(event) => {
              onChange({ handle: event.target.value });
            }}
          />
        </FormField>
      </CardContent>
    </Card>
  );
}

/**
 * Status, scheduling and sales channels (Figma 18, side column).
 *
 * @param props - The form and handlers.
 * @returns The card.
 */
export function StatusCard({ form, onChange, readOnly }: CardProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const scheduleId = useId();
  return (
    <Card>
      <CardHeader title={t('admin.productEditor.status.title')} />
      <CardContent className="flex flex-col gap-4">
        <Select
          value={form.status}
          disabled={readOnly}
          onValueChange={(status) => {
            onChange({ status: status as ProductStatus });
          }}
        >
          <SelectTrigger aria-label={t('admin.productEditor.status.title')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(['active', 'draft', 'archived'] as const).map((status) => (
              <SelectItem key={status} value={status}>
                {t(`admin.products.status.${status}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <SwitchRow
          label={t('admin.productEditor.status.schedule')}
          helper={t('admin.productEditor.status.scheduleHelp')}
          checked={form.schedule}
          readOnly={readOnly}
          onChange={(schedule) => {
            onChange({ schedule });
          }}
        />
        {form.schedule && (
          <div className="flex flex-col gap-2">
            <label htmlFor={scheduleId} className="text-label-default">
              {t('admin.productEditor.status.publishAt')}
            </label>
            <Input
              id={scheduleId}
              type="datetime-local"
              dir="ltr"
              value={form.publishAt}
              disabled={readOnly}
              onChange={(event) => {
                onChange({ publishAt: event.target.value });
              }}
            />
          </div>
        )}
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <span className="text-label-default">{t('admin.productEditor.status.channels')}</span>
          <label className="flex items-center gap-2 text-body-default">
            <Checkbox checked disabled />
            {t('admin.productEditor.status.onlineStore')}
          </label>
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Product organisation (Figma 18, side column): type, vendor and tags, with the values the
 * store already uses as suggestions.
 *
 * @param props - The form, suggestions and handlers.
 * @returns The card.
 */
export function OrganizationCard({
  form,
  onChange,
  readOnly,
  suggestions,
}: CardProps & {
  readonly suggestions: {
    readonly productTypes: readonly string[];
    readonly vendors: readonly string[];
    readonly tags: readonly string[];
  };
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const typesId = useId();
  const vendorsId = useId();
  const tagsId = useId();
  return (
    <Card>
      <CardHeader title={t('admin.productEditor.organization.title')} />
      <CardContent className="flex flex-col gap-4">
        <FormField label={t('admin.productEditor.organization.type')}>
          <Input
            list={typesId}
            dir="auto"
            maxLength={PRODUCT_LIMITS.nameLength}
            value={form.productType}
            disabled={readOnly}
            onChange={(event) => {
              onChange({ productType: event.target.value });
            }}
          />
        </FormField>
        <datalist id={typesId}>
          {suggestions.productTypes.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        <FormField label={t('admin.productEditor.organization.vendor')}>
          <Input
            list={vendorsId}
            dir="auto"
            maxLength={PRODUCT_LIMITS.nameLength}
            value={form.vendor}
            disabled={readOnly}
            onChange={(event) => {
              onChange({ vendor: event.target.value });
            }}
          />
        </FormField>
        <datalist id={vendorsId}>
          {suggestions.vendors.map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
        <div className="flex flex-col gap-2">
          <label htmlFor={tagsId} className="text-label-default">
            {t('admin.productEditor.organization.tags')}
          </label>
          <TagInput
            id={tagsId}
            label={t('admin.productEditor.organization.tags')}
            placeholder={t('admin.productEditor.organization.tagsPlaceholder')}
            values={form.tags}
            suggestions={suggestions.tags}
            maxLength={PRODUCT_LIMITS.tagLength}
            maxCount={PRODUCT_LIMITS.tags}
            disabled={readOnly}
            onChange={(tags) => {
              onChange({ tags });
            }}
          />
        </div>
      </CardContent>
    </Card>
  );
}
