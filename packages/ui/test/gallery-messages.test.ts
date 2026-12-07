import { compareCatalogs } from '@zkzok/i18n';
import { describe, expect, it } from 'vitest';
import ar from '../gallery/messages/ar.json' with { type: 'json' };
import en from '../gallery/messages/en.json' with { type: 'json' };

describe('gallery messages', () => {
  it('has the same keys and ICU arguments in Arabic and English', () => {
    expect(compareCatalogs(en, ar)).toEqual([]);
  });
});
