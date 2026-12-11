/**
 * The collection type card (Figma 65): manual or automated, and for an automated collection,
 * whether products must match all conditions or any, and the condition rows.
 * @module admin
 */
import {
  COLLECTION_CONDITION_FIELDS,
  COLLECTION_LIMITS,
  isConditionValueNeeded,
  listConditionOperators,
  type CollectionConditionField,
  type CollectionConditionOperator,
  type CollectionKind,
} from '@zkzok/core/catalog/rules';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  IconButton,
  Input,
  Radio,
  RadioGroup,
  mergeClassNames,
} from '@zkzok/ui';
import { FilterSelect } from '../filter-select.tsx';
import type { ProductCatalog } from '../messages.ts';
import type { ProductFormErrors } from '../product-editor/form.ts';
import {
  updateConditionField,
  createConditionForm,
  readValueKind,
  type CollectionForm,
  type ConditionForm,
} from './form.ts';

/** Props of `CollectionRulesCard`. */
export interface CollectionRulesCardProps {
  readonly form: CollectionForm;
  readonly onChange: (change: Partial<CollectionForm>) => void;
  readonly errors: ProductFormErrors;
  readonly readOnly: boolean;
  readonly currency: StoreCurrency;
}

/**
 * The type card.
 *
 * @param props - The form, its problems, access and the store currency.
 * @returns The card.
 */
export function CollectionRulesCard({
  form,
  onChange,
  errors,
  readOnly,
  currency,
}: CollectionRulesCardProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const updateCondition = (index: number, condition: ConditionForm): void => {
    onChange({ conditions: form.conditions.map((row, at) => (at === index ? condition : row)) });
  };
  const fieldOptions = (Object.keys(COLLECTION_CONDITION_FIELDS) as CollectionConditionField[]).map(
    (field): [string, string] => [field, t(`admin.collections.field.${field}`)],
  );

  return (
    <Card>
      <CardHeader title={t('admin.collectionEditor.kind.title')} />
      <CardContent className="flex flex-col gap-4">
        <RadioGroup
          value={form.kind}
          disabled={readOnly}
          aria-label={t('admin.collectionEditor.kind.title')}
          className="grid gap-3 sm:grid-cols-2"
          onValueChange={(value) => {
            const kind = value as CollectionKind;
            onChange({
              kind,
              sortOrder:
                kind === 'manual'
                  ? 'manual'
                  : form.sortOrder === 'manual'
                    ? 'created_desc'
                    : form.sortOrder,
            });
          }}
        >
          {(['manual', 'automated'] as const).map((kind) => (
            <div
              key={kind}
              className={mergeClassNames(
                'rounded-lg border p-4',
                form.kind === kind ? 'border-foreground' : 'border-border',
              )}
            >
              <Radio
                value={kind}
                label={
                  <span className="flex flex-col">
                    <span className="text-label-default">
                      {t(`admin.collectionEditor.kind.${kind}`)}
                    </span>
                    <span className="text-body-small text-muted-foreground">
                      {t(`admin.collectionEditor.kind.${kind}Help`)}
                    </span>
                  </span>
                }
              />
            </div>
          ))}
        </RadioGroup>

        {form.kind === 'automated' && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-body-default text-muted-foreground">
                {t('admin.collectionEditor.match.label')}
              </span>
              <div
                role="group"
                aria-label={t('admin.collectionEditor.match.label')}
                className="inline-flex rounded-lg bg-muted p-0.5"
              >
                {(['all', 'any'] as const).map((match) => (
                  <button
                    key={match}
                    type="button"
                    disabled={readOnly}
                    aria-pressed={form.match === match}
                    className={mergeClassNames(
                      'rounded-sm px-3 py-1 text-label-default text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none',
                      form.match === match && 'bg-background text-foreground shadow-xs',
                    )}
                    onClick={() => {
                      onChange({ match });
                    }}
                  >
                    {t(`admin.collectionEditor.match.${match}`)}
                  </button>
                ))}
              </div>
            </div>

            <ol className="flex flex-col gap-3">
              {form.conditions.map((condition, index) => {
                const position = index + 1;
                const error = errors[`conditions.${String(index)}.value`];
                const kind = readValueKind(condition.field);
                return (
                  <li key={condition.key} className="flex flex-col gap-1">
                    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
                      <FilterSelect
                        className="w-full"
                        label={t('admin.collectionEditor.condition.field', { position })}
                        value={condition.field}
                        options={fieldOptions}
                        onChange={(field) => {
                          updateCondition(
                            index,
                            updateConditionField(condition, field as CollectionConditionField),
                          );
                        }}
                      />
                      <FilterSelect
                        className="w-full"
                        label={t('admin.collectionEditor.condition.operator', { position })}
                        value={condition.operator}
                        options={listConditionOperators(condition.field).map(
                          (operator): [string, string] => [
                            operator,
                            t(`admin.collections.operator.${operator}`),
                          ],
                        )}
                        onChange={(operator) => {
                          updateCondition(index, {
                            ...condition,
                            operator: operator as CollectionConditionOperator,
                          });
                        }}
                      />
                      {isConditionValueNeeded(condition.operator) ? (
                        <div className="relative" dir={kind === 'text' ? 'auto' : 'ltr'}>
                          {kind === 'amount' && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-body-small text-muted-foreground"
                            >
                              {currency}
                            </span>
                          )}
                          <Input
                            aria-label={t('admin.collectionEditor.condition.value', { position })}
                            aria-invalid={error ? true : undefined}
                            type={kind === 'date' ? 'date' : 'text'}
                            inputMode={
                              kind === 'amount'
                                ? 'decimal'
                                : kind === 'count'
                                  ? 'numeric'
                                  : undefined
                            }
                            className={kind === 'amount' ? 'ps-12' : undefined}
                            maxLength={COLLECTION_LIMITS.conditionValueLength}
                            value={condition.value}
                            disabled={readOnly}
                            onChange={(event) => {
                              updateCondition(index, { ...condition, value: event.target.value });
                            }}
                          />
                        </div>
                      ) : (
                        <span aria-hidden="true" />
                      )}
                      <IconButton
                        icon="trash"
                        variant="ghost"
                        disabled={readOnly || form.conditions.length === 1}
                        label={t('admin.collectionEditor.condition.remove', { position })}
                        onClick={() => {
                          onChange({ conditions: form.conditions.filter((_, at) => at !== index) });
                        }}
                      />
                    </div>
                    {error && (
                      <p className="text-body-small text-destructive" role="alert">
                        {t(`admin.productEditor.error.${error}`)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
            {!readOnly && form.conditions.length < COLLECTION_LIMITS.conditions && (
              <Button
                type="button"
                variant="outline"
                icon="plus"
                className="self-start"
                onClick={() => {
                  onChange({ conditions: [...form.conditions, createConditionForm()] });
                }}
              >
                {t('admin.collectionEditor.condition.add')}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
