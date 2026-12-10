// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ar from '../src/messages/ar.json' with { type: 'json' };
import en from '../src/messages/en.json' with { type: 'json' };
import { applyDocumentLocale } from '../src/document.ts';
import { I18nProvider, useI18n } from '../src/react.tsx';
import type { SupportedLocale } from '../src/locales.ts';

// Shows a translated label, a formatted price and the language switch.
function Sample(): React.JSX.Element {
  const { t, locale, dir, setLocale, formatCurrency } = useI18n<typeof en>();
  return (
    <div>
      <p data-testid="label">{t('common.save')}</p>
      <p data-testid="price">{formatCurrency(49, 'SAR')}</p>
      <p data-testid="dir">{dir}</p>
      <button
        type="button"
        onClick={() => {
          setLocale(locale === 'ar' ? 'en' : 'ar');
        }}
      >
        switch
      </button>
    </div>
  );
}

const catalogs: Record<SupportedLocale, typeof en> = { ar, en };

describe('I18nProvider', () => {
  it('translates, formats, switches language and updates <html>', () => {
    render(
      <I18nProvider initialLocale="ar" catalogs={catalogs}>
        <Sample />
      </I18nProvider>,
    );
    expect(screen.getByTestId('label')).toHaveTextContent('حفظ');
    expect(screen.getByTestId('dir')).toHaveTextContent('rtl');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    act(() => {
      screen.getByRole('button').click();
    });
    expect(screen.getByTestId('label')).toHaveTextContent('Save');
    expect(screen.getByTestId('price')).toHaveTextContent('SAR 49.00');
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
  });

  it('loads a missing language on the first switch, once, and only then switches (P1-11)', async () => {
    const requested: SupportedLocale[] = [];
    let fail = true;
    const loadCatalog = (locale: SupportedLocale) => {
      requested.push(locale);
      return fail ? Promise.reject(new Error('offline')) : Promise.resolve(catalogs[locale]);
    };
    cleanup();
    const view = render(
      <I18nProvider initialLocale="ar" catalogs={{ ar }} loadCatalog={loadCatalog}>
        <Sample />
      </I18nProvider>,
    );
    const button = view.getByRole('button');
    const label = view.getByTestId('label');
    // A failed load keeps the current language.
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    expect(label).toHaveTextContent('حفظ');
    fail = false;
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    expect(label).toHaveTextContent('Save');
    act(() => {
      button.click();
    });
    act(() => {
      button.click();
    });
    expect(label).toHaveTextContent('Save');
    expect(requested).toEqual(['en', 'en']);
  });

  it('fails clearly when used outside the provider', () => {
    expect(() => render(<Sample />)).toThrow(/I18nProvider/);
  });
});

describe('applyDocumentLocale', () => {
  it('sets lang and dir on the given element', () => {
    const html = document.createElement('html');
    expect(applyDocumentLocale('ar', html)).toBe('rtl');
    expect(html.lang).toBe('ar');
    expect(html.dir).toBe('rtl');
  });
});
