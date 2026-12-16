// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import ar from '../src/messages/ar.json' with { type: 'json' };
import en from '../src/messages/en.json' with { type: 'json' };
import { applyDocumentLocale } from '../src/document.ts';
import { I18nProvider, I18nScope, loadScopeCatalog, useI18n } from '../src/react.tsx';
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

describe('I18nScope', () => {
  const SECTION = {
    ar: { 'section.title': 'المنتجات' },
    en: { 'section.title': 'Products' },
  } as const;

  // Shows a section message, an app-wide one, and a counter that survives re-renders.
  function SectionSample(): React.JSX.Element {
    const { t, locale, setLocale } = useI18n<typeof en & (typeof SECTION)['en']>();
    const [clicks, setClicks] = useState(0);
    return (
      <div>
        <p data-testid="section">{t('section.title')}</p>
        <p data-testid="shared">{t('common.save')}</p>
        <p data-testid="clicks">{clicks}</p>
        <button
          type="button"
          onClick={() => {
            setClicks(clicks + 1);
          }}
        >
          count
        </button>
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

  it('adds a section’s messages once loaded, and keeps the tree mounted on a language switch', async () => {
    cleanup();
    const requested: SupportedLocale[] = [];
    const pending = new Map<SupportedLocale, () => void>();
    const loadSection = (locale: SupportedLocale) => {
      requested.push(locale);
      return new Promise<Record<string, string>>((resolve) => {
        pending.set(locale, () => {
          resolve(SECTION[locale]);
        });
      });
    };
    const view = render(
      <I18nProvider initialLocale="ar" catalogs={catalogs}>
        <I18nScope loadCatalog={loadSection} fallback={<p>loading</p>}>
          <SectionSample />
        </I18nScope>
      </I18nProvider>,
    );
    expect(view.getByText('loading')).toBeInTheDocument();
    await act(async () => {
      pending.get('ar')?.();
      await Promise.resolve();
    });
    expect(view.getByTestId('section')).toHaveTextContent('المنتجات');
    expect(view.getByTestId('shared')).toHaveTextContent('حفظ');
    act(() => {
      view.getByRole('button', { name: 'count' }).click();
      view.getByRole('button', { name: 'switch' }).click();
    });
    // Still Arabic and still mounted while English loads.
    expect(view.getByTestId('section')).toHaveTextContent('المنتجات');
    expect(view.getByTestId('clicks')).toHaveTextContent('1');
    await act(async () => {
      pending.get('en')?.();
      await Promise.resolve();
    });
    expect(view.getByTestId('section')).toHaveTextContent('Products');
    expect(view.getByTestId('shared')).toHaveTextContent('Save');
    expect(view.getByTestId('clicks')).toHaveTextContent('1');
    act(() => {
      view.getByRole('button', { name: 'switch' }).click();
    });
    expect(view.getByTestId('section')).toHaveTextContent('المنتجات');
    expect(requested).toEqual(['ar', 'en']);
  });

  it('fetches a section once, shows it at once when fetched early, and retries a failure (P2-13)', async () => {
    cleanup();
    let calls = 0;
    const loadSection = (locale: SupportedLocale) => {
      calls += 1;
      return Promise.resolve(SECTION[locale]);
    };
    // A route starts the fetch with its code; two calls share one request.
    await Promise.all([loadScopeCatalog(loadSection, 'ar'), loadScopeCatalog(loadSection, 'ar')]);
    expect(calls).toBe(1);
    const view = render(
      <I18nProvider initialLocale="ar" catalogs={catalogs}>
        <I18nScope loadCatalog={loadSection} fallback={<p>loading</p>}>
          <SectionSample />
        </I18nScope>
      </I18nProvider>,
    );
    // No fallback frame: the catalog was already there.
    expect(view.getByTestId('section')).toHaveTextContent('المنتجات');
    expect(calls).toBe(1);

    let failing = true;
    const flaky = () =>
      failing ? Promise.reject(new Error('offline')) : Promise.resolve(SECTION.en);
    await expect(loadScopeCatalog(flaky, 'en')).rejects.toThrow('offline');
    failing = false;
    await expect(loadScopeCatalog(flaky, 'en')).resolves.toEqual(SECTION.en);
  });

  it('reports a failed load and keeps showing the fallback', async () => {
    cleanup();
    const failures: unknown[] = [];
    const view = render(
      <I18nProvider initialLocale="en" catalogs={catalogs}>
        <I18nScope
          loadCatalog={() => Promise.reject(new Error('offline'))}
          onLoadError={(error) => failures.push(error)}
          fallback={<p>loading</p>}
        >
          <SectionSample />
        </I18nScope>
      </I18nProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(failures).toHaveLength(1);
    expect(view.getByText('loading')).toBeInTheDocument();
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
