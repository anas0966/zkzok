// The theme editor's form (docs/tasks/P3-06a-themes-editor.md): writing settings by path and
// language without changing the draft, dropping what was emptied, and the promises' list.
import { describe, expect, it } from 'vitest';
import {
  addThemeValue,
  listThemeValues,
  MAX_THEME_VALUES,
  readLocalizedText,
  readThemeSettingsForm,
  removeThemeValue,
  THEME_EDITOR_SECTIONS,
  writeLocalizedText,
  writeSettingsValue,
} from '../src/theme-editor-form.ts';

describe('the theme editor’s form', () => {
  it('writes a text in one language, keeping the others and the draft unchanged', () => {
    const draft = readThemeSettingsForm({ hero: { heading: { ar: 'صيف' }, imageId: 'img' } });
    const edited = writeLocalizedText(draft, ['hero', 'heading'], 'en', 'Summer');
    expect(edited).toEqual({ hero: { heading: { ar: 'صيف', en: 'Summer' }, imageId: 'img' } });
    expect(draft).toEqual({ hero: { heading: { ar: 'صيف' }, imageId: 'img' } });
    expect(readLocalizedText(edited, ['hero', 'heading'], 'en')).toBe('Summer');
    expect(readLocalizedText(edited, ['story', 'heading'], 'en')).toBe('');
  });

  it('drops what was emptied, objects left empty included', () => {
    const form = readThemeSettingsForm({
      announcement: { text: { ar: 'خصم' } },
      accent: '#000000',
    });
    expect(writeLocalizedText(form, ['announcement', 'text'], 'ar', '')).toEqual({
      accent: '#000000',
    });
    expect(writeSettingsValue(form, ['accent'], undefined)).toEqual({
      announcement: { text: { ar: 'خصم' } },
    });
    expect(readThemeSettingsForm(null)).toEqual({});
    expect(readThemeSettingsForm(['x'])).toEqual({});
  });

  it('adds promises up to four, edits one by position, and removes one', () => {
    let form = readThemeSettingsForm({});
    for (let count = 0; count < MAX_THEME_VALUES + 1; count += 1) form = addThemeValue(form);
    expect(listThemeValues(form)).toHaveLength(MAX_THEME_VALUES);
    form = writeLocalizedText(form, ['values', 1, 'title'], 'ar', 'توصيل');
    form = writeSettingsValue(form, ['values', 1, 'icon'], 'lock');
    expect(listThemeValues(form)[1]).toEqual({ icon: 'lock', title: { ar: 'توصيل' } });
    form = removeThemeValue(form, 0);
    expect(listThemeValues(form)).toHaveLength(MAX_THEME_VALUES - 1);
    expect(listThemeValues(form)[0]).toEqual({ icon: 'lock', title: { ar: 'توصيل' } });
  });

  it('keeps the platform’s lengths for every text field', () => {
    const lengths = Object.fromEntries(
      THEME_EDITOR_SECTIONS.flatMap((section) =>
        section.fields.flatMap((field) =>
          field.kind === 'text' || field.kind === 'textarea'
            ? [[field.path.join('.'), field.max]]
            : [],
        ),
      ),
    );
    expect(lengths).toEqual({
      'announcement.text': 120,
      'hero.heading': 80,
      'hero.subheading': 200,
      'hero.button': 30,
      'featured.heading': 60,
      'story.eyebrow': 30,
      'story.heading': 80,
      'story.text': 600,
      'footer.about': 200,
    });
  });
});
