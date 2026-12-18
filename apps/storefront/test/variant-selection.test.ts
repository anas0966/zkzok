import { describe, expect, it } from 'vitest';
import {
  chooseInitialVariant,
  describeOptionChoices,
  findSelectedVariant,
} from '../src/variant-selection.ts';

const options = [
  {
    name: 'Colour',
    values: [
      { value: 'white', label: 'White' },
      { value: 'sand', label: 'Sand' },
    ],
  },
  {
    name: 'Size',
    values: [
      { value: 'M', label: 'M' },
      { value: 'XL', label: 'XL' },
    ],
  },
];
const variants = [
  { id: 'white-m', optionValues: ['white', 'M'], available: false },
  { id: 'white-xl', optionValues: ['white', 'XL'], available: true },
  { id: 'sand-m', optionValues: ['sand', 'M'], available: true },
  // No sand XL at all.
];

describe('variant selection', () => {
  it('finds the variant with every chosen value, and none for a partial choice', () => {
    expect(findSelectedVariant(variants, ['sand', 'M'])?.id).toBe('sand-m');
    expect(findSelectedVariant(variants, ['sand', 'XL'])).toBeNull();
    expect(findSelectedVariant(variants, ['sand', undefined])).toBeNull();
    expect(findSelectedVariant(variants, ['sand'])).toBeNull();
  });

  it('opens on the variant the address names, else the first that can be bought', () => {
    const open = (query: string) =>
      chooseInitialVariant(variants, 2, new URLSearchParams(query))?.id;
    expect(open('variant=sand-m')).toBe('sand-m');
    expect(open('option0=white&option1=M')).toBe('white-m');
    expect(open('variant=nope&option0=sand&option1=XL')).toBe('white-xl');
    expect(open('option0=white')).toBe('white-xl');
    expect(open('')).toBe('white-xl');
    expect(chooseInitialVariant([], 0, new URLSearchParams())).toBeNull();
  });

  it('crosses out the values that cannot be bought with the others chosen', () => {
    const choices = describeOptionChoices(options, variants, ['white', 'M']);
    expect(
      choices.map((values) =>
        values.map((choice) => [choice.value, choice.selected, choice.available]),
      ),
    ).toEqual([
      [
        ['white', true, false],
        ['sand', false, true],
      ],
      [
        ['M', true, false],
        ['XL', false, true],
      ],
    ]);
    // With sand chosen, XL does not exist at all.
    expect(describeOptionChoices(options, variants, ['sand', 'M'])[1]?.[1]?.available).toBe(false);
  });
});
