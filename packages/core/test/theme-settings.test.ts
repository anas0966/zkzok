// The theme's settings (docs/tasks/P3-04b-theme-settings.md): what may be saved, how a stored
// value is read back even after the schema changes, texts in the shopper's language, and the
// button colour with readable text on it.
import { describe, expect, it } from 'vitest';
import {
  chooseAccentForeground,
  listThemeSettingsMedia,
  parseThemeSettings,
  readStoredThemeSettings,
  translateThemeSettings,
} from '../src/modules/online-store/index.ts';

const IMAGE = '01a28069-8da3-74ed-bb1d-28ca6d8faf66';

describe('parseThemeSettings', () => {
  it('accepts the settings the theme offers, trimmed', () => {
    expect(
      parseThemeSettings({
        accent: '#0F766E',
        announcement: { text: { ar: ' توصيل مجاني ', en: 'Free delivery' } },
        hero: { heading: { ar: 'كتان الصيف' }, imageId: IMAGE },
        values: [{ icon: 'truck', title: { ar: 'توصيل' } }],
        featured: { collection: 'linen' },
      }),
    ).toEqual({
      accent: '#0f766e',
      announcement: { text: { ar: 'توصيل مجاني', en: 'Free delivery' } },
      hero: { heading: { ar: 'كتان الصيف' }, imageId: IMAGE },
      values: [{ icon: 'truck', title: { ar: 'توصيل' } }],
      featured: { collection: 'linen' },
    });
  });

  it('refuses anything else, naming the field', () => {
    const refused = (input: unknown) => {
      try {
        parseThemeSettings(input);
      } catch (error) {
        return (error as { field?: string }).field;
      }
      return 'accepted';
    };
    expect(refused({ accent: 'red; } body { display: none' })).toBe('accent');
    expect(refused({ hero: { heading: { fr: 'x' } } })).toBe('hero.heading');
    expect(refused({ hero: { heading: { ar: 'x'.repeat(81) } } })).toBe('hero.heading.ar');
    expect(refused({ values: Array.from({ length: 5 }, () => ({ icon: 'truck' })) })).toBe(
      'values',
    );
    expect(refused({ values: [{ icon: 'skull' }] })).toBe('values.0.icon');
    expect(refused({ story: { imageId: 'nope' } })).toBe('story.imageId');
    expect(refused({ script: '<script>' })).toBe(undefined);
  });
});

describe('readStoredThemeSettings', () => {
  it('keeps what is still valid and drops the rest, key by key', () => {
    expect(
      readStoredThemeSettings({
        accent: 'not-a-colour',
        hero: { heading: { ar: 'مرحبا' } },
        values: 'broken',
        removed: true,
      }),
    ).toEqual({ hero: { heading: { ar: 'مرحبا' } } });
    expect(readStoredThemeSettings(null)).toEqual({});
  });
});

describe('listThemeSettingsMedia', () => {
  it('lists the images the settings use, once', () => {
    expect(listThemeSettingsMedia({ hero: { imageId: IMAGE }, story: { imageId: IMAGE } })).toEqual(
      [IMAGE],
    );
  });
});

describe('translateThemeSettings', () => {
  it('picks each text in the shopper’s language, else the store’s, and resolves images', () => {
    const translated = translateThemeSettings(
      {
        accent: '#0f766e',
        announcement: { text: { ar: 'توصيل مجاني', en: 'Free delivery' } },
        hero: { heading: { ar: 'كتان الصيف' }, button: { en: 'Shop' }, imageId: IMAGE },
        values: [{ icon: 'truck', title: { ar: 'توصيل' }, text: {} }],
        story: { heading: { ar: 'قصتنا' } },
        footer: { about: { ar: '' } },
      },
      'en',
      'ar',
      new Map([[IMAGE, { id: IMAGE, alt: 'hero' } as never]]),
    );
    expect(translated).toEqual({
      accent: { color: '#0f766e', foreground: 'light' },
      announcement: 'Free delivery',
      hero: {
        heading: 'كتان الصيف',
        subheading: null,
        button: 'Shop',
        image: { id: IMAGE, alt: 'hero' },
      },
      values: [{ icon: 'truck', title: 'توصيل', text: null }],
      story: { eyebrow: null, heading: 'قصتنا', text: null, image: null },
      featured: { heading: null, collection: null },
      footer: { about: null },
    });
  });

  it('has nothing to show when nothing is set', () => {
    expect(translateThemeSettings({}, 'ar', 'ar', new Map())).toMatchObject({
      accent: null,
      announcement: null,
      values: [],
      story: null,
    });
  });
});

describe('chooseAccentForeground', () => {
  it('puts light text on dark colours and dark text on light ones', () => {
    expect(chooseAccentForeground('#18181b')).toBe('light');
    expect(chooseAccentForeground('#0f766e')).toBe('light');
    expect(chooseAccentForeground('#fde68a')).toBe('dark');
    expect(chooseAccentForeground('#ffffff')).toBe('dark');
  });
});
