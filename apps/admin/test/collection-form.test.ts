// The collection editor's form (docs/tasks/P2-06-collections.md): conversions with prices in
// minor units, field changes, and refusals by field.
import { describe, expect, it } from 'vitest';
import type { CollectionDetailsRecord } from '../src/collections-api.ts';
import {
  convertCollectionFormToInput,
  convertCollectionToForm,
  convertConditionsToRules,
  createConditionForm,
  createEmptyCollectionForm,
  updateConditionField,
} from '../src/collection-editor/form.ts';

// A saved automated collection: linen under JOD 30.000.
const SAVED: CollectionDetailsRecord = {
  id: 'c1',
  title: 'Linen',
  descriptionHtml: '<p>Breathable</p>',
  handle: 'linen',
  kind: 'automated',
  match: 'all',
  sortOrder: 'price_asc',
  published: true,
  publishAt: null,
  seoTitle: null,
  seoDescription: null,
  productCount: 2,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  conditions: [
    { field: 'tag', operator: 'equals', value: 'linen' },
    { field: 'price', operator: 'less_than', value: '30000' },
  ],
  image: null,
  products: [],
};

describe('the collection form', () => {
  it('shows prices in the store currency and sends them back in minor units', () => {
    const form = convertCollectionToForm(SAVED, 'JOD');
    expect(form.conditions.map((condition) => condition.value)).toEqual(['linen', '30.000']);
    const result = convertCollectionFormToInput(form, 'JOD');
    if (!('input' in result)) throw new Error(JSON.stringify(result.errors));
    expect(result.input).toMatchObject({
      title: 'Linen',
      handle: 'linen',
      kind: 'automated',
      sortOrder: 'price_asc',
      conditions: [
        { field: 'tag', operator: 'equals', value: 'linen' },
        { field: 'price', operator: 'less_than', value: '30000' },
      ],
      productIds: [],
      image: null,
    });
  });

  it('names each refused field, and needs no value for is_set', () => {
    const form = {
      ...createEmptyCollectionForm(),
      conditions: [
        { ...createConditionForm('price'), value: '1.2345' },
        { ...createConditionForm('title'), value: '   ' },
        { ...createConditionForm('compare_at_price'), operator: 'is_set' as const },
      ],
    };
    expect(convertCollectionFormToInput(form, 'JOD')).toEqual({
      errors: {
        title: 'required',
        'conditions.0.value': 'amount',
        'conditions.1.value': 'required',
      },
    });
    expect(convertConditionsToRules({ ...form, conditions: [] }, 'JOD')).toEqual({
      errors: { conditions: 'required' },
    });
    const manual = convertCollectionFormToInput(
      { ...form, title: 'Picks', kind: 'manual', sortOrder: 'manual' },
      'JOD',
    );
    expect(manual).toMatchObject({
      input: { kind: 'manual', conditions: [], sortOrder: 'manual' },
    });
  });

  it('takes whole units for inventory stock conditions', () => {
    const form = convertCollectionToForm(SAVED, 'JOD');
    const stock = (value: string) =>
      convertConditionsToRules(
        { ...form, conditions: [{ ...createConditionForm('inventory_stock'), value }] },
        'JOD',
      );
    expect(stock('12')).toMatchObject({
      rules: { conditions: [{ field: 'inventory_stock', operator: 'greater_than', value: '12' }] },
    });
    expect(stock('1.5')).toEqual({ errors: { 'conditions.0.value': 'invalid' } });
    expect(
      updateConditionField({ ...createConditionForm('price'), value: '9' }, 'inventory_stock'),
    ).toMatchObject({ value: '' });
  });

  it('keeps an operator the new field allows, and clears a value of another kind', () => {
    const tag = { ...createConditionForm('tag'), value: 'linen' };
    expect(updateConditionField(tag, 'title')).toMatchObject({
      operator: 'equals',
      value: 'linen',
    });
    expect(updateConditionField(tag, 'price')).toMatchObject({ operator: 'equals', value: '' });
    expect(updateConditionField(tag, 'compare_at_price')).toMatchObject({ operator: 'is_set' });
    const contains = { ...createConditionForm('title'), operator: 'contains' as const, value: 'x' };
    expect(updateConditionField(contains, 'tag')).toMatchObject({ operator: 'equals' });
  });
});
