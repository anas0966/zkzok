// The content page editor's form (docs/tasks/P3-06b-content-pages.md): texts per language,
// the store's own language needed for the title, emptied texts dropped, and the schedule.
import { describe, expect, it } from 'vitest';
import {
  convertContentPageFormToInput,
  convertContentPageToForm,
  createEmptyContentPageForm,
  readContentPageText,
  writeContentPageText,
} from '../src/content-page-form.ts';

describe('the content page form', () => {
  it('writes a text in one language, keeping the others and the form unchanged', () => {
    const empty = createEmptyContentPageForm();
    const arabic = writeContentPageText(empty, 'title', 'ar', 'من نحن');
    const both = writeContentPageText(arabic, 'title', 'en', 'About us');
    expect(both.title).toEqual({ ar: 'من نحن', en: 'About us' });
    expect(empty.title).toEqual({});
    expect(readContentPageText(both, 'title', 'en')).toBe('About us');
    expect(readContentPageText(both, 'seoTitle', 'en')).toBe('');
  });

  it('needs a title in the store’s language, drops emptied texts and sends the schedule', () => {
    const form = {
      ...createEmptyContentPageForm(),
      title: { ar: '  ', en: 'About us' },
    };
    expect(convertContentPageFormToInput(form, 'ar')).toEqual({
      errors: { 'title.ar': 'required' },
    });
    const filled = {
      ...form,
      title: { ar: ' من نحن ', en: '' },
      bodyHtml: { ar: '<p>نص</p>', en: '<p></p>' },
      handle: ' about ',
      published: false,
      publishAt: '2030-01-01T09:00',
    };
    const result = convertContentPageFormToInput(filled, 'ar');
    expect(result).toEqual({
      input: {
        title: { ar: 'من نحن' },
        bodyHtml: { ar: '<p>نص</p>' },
        seoTitle: {},
        seoDescription: {},
        handle: 'about',
        published: false,
        publishAt: new Date('2030-01-01T09:00').toISOString(),
      },
    });
  });

  it('reads a saved page into the form and back', () => {
    const form = convertContentPageToForm({
      handle: 'about',
      title: { ar: 'من نحن' },
      bodyHtml: { ar: '<p>نص</p>' },
      seoTitle: { en: 'About' },
      seoDescription: {},
      published: true,
      publishAt: null,
    });
    expect(form).toEqual({
      title: { ar: 'من نحن' },
      bodyHtml: { ar: '<p>نص</p>' },
      seoTitle: { en: 'About' },
      seoDescription: {},
      handle: 'about',
      published: true,
      publishAt: '',
    });
    expect(convertContentPageFormToInput(form, 'ar')).toMatchObject({
      input: { handle: 'about', publishAt: null },
    });
  });
});
