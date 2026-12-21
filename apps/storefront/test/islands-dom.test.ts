// @vitest-environment jsdom
// The islands in a browser-like document (docs/tasks/P3-05a-storefront-islands.md): the
// variant picker updates the page from its data, the search lists suggestions as a combobox,
// and a menu closes with Escape. Their scrolling and observers run in the end-to-end tests.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(async () => {
  await import('../themes/default/islands/variant-picker.ts');
  await import('../themes/default/islands/search-suggest.ts');
  await import('../themes/default/islands/details-dismiss.ts');
  await import('../themes/default/islands/filter-form.ts');
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/**
 * Places markup in the document, as the Worker renders it.
 *
 * @param html - The markup (from the tests' own constants only).
 */
function placeMarkup(html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  document.body.append(template.content);
}

const variants = [
  {
    id: 'v-m',
    optionValues: ['M'],
    available: true,
    price: '25.000',
    compareAt: '30.000',
    save: 'Save 16%',
  },
  { id: 'v-l', optionValues: ['L'], available: true, price: '27.500', compareAt: '', save: '' },
  { id: 'v-xl', optionValues: ['XL'], available: false, price: '27.500', compareAt: '', save: '' },
];

const PICKER = `
<variant-picker data-variants='${JSON.stringify(variants)}' data-in-stock="In stock" data-out-of-stock="Unavailable" data-missing="Not offered">
  <span data-variant-price>25.000</span><s data-variant-compare>30.000</s><span data-variant-save>Save 16%</span>
  <form>
    <fieldset data-option>
      <legend>Size: <span data-option-label>M</span></legend>
      <label class="swatch"><input type="radio" name="option0" value="M" data-label="M" checked></label>
      <label class="swatch"><input type="radio" name="option0" value="L" data-label="L"></label>
      <label class="swatch is-unavailable"><input type="radio" name="option0" value="XL" data-label="XL"></label>
    </fieldset>
  </form>
  <p class="stock stock--in" data-variant-stock>In stock</p>
</variant-picker>`;

describe('variant-picker', () => {
  it('shows the chosen variant’s price, saving and stock, and names it in the address', () => {
    placeMarkup(PICKER);
    const choose = (value: string) => {
      const input = document.querySelector<HTMLInputElement>(`input[value="${value}"]`);
      if (!input) throw new Error(value);
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const read = (selector: string) => document.querySelector<HTMLElement>(selector);

    choose('L');
    expect(read('[data-variant-price]')?.textContent).toBe('27.500');
    expect(read('[data-variant-compare]')?.hidden).toBe(true);
    expect(read('[data-variant-save]')?.hidden).toBe(true);
    expect(read('[data-option-label]')?.textContent).toBe('L');
    expect(new URL(window.location.href).searchParams.get('variant')).toBe('v-l');

    choose('XL');
    expect(read('[data-variant-stock]')?.textContent).toBe('Unavailable');
    expect(read('[data-variant-stock]')?.className).toBe('stock stock--out');

    choose('M');
    expect(read('[data-variant-save]')?.textContent).toBe('Save 16%');
    expect(read('[data-variant-stock]')?.className).toBe('stock stock--in');
  });
});

const SEARCH = `
<search-suggest data-endpoint="/en/search/suggest" id="header-search-suggest">
  <form action="/en/search">
    <input id="header-search" name="q" role="combobox" aria-expanded="false" aria-controls="header-search-list">
    <ul id="header-search-list" role="listbox" hidden></ul>
    <p role="status"></p>
  </form>
</search-suggest>`;

describe('search-suggest', () => {
  it('asks after two letters and a pause, lists the answer, and moves with the arrows', async () => {
    vi.useFakeTimers();
    const fetchSuggestions = vi.fn<(url: URL) => Promise<Response>>(() =>
      Promise.resolve(
        Response.json({
          products: [
            {
              title: 'Linen <b>shirt</b>',
              url: '/en/products/a',
              price: 'JOD 25.000',
              image: null,
            },
          ],
          url: '/en/search?q=li',
          allLabel: 'All results',
          status: '1 product',
        }),
      ),
    );
    vi.stubGlobal('fetch', fetchSuggestions);
    placeMarkup(SEARCH);
    const input = document.querySelector<HTMLInputElement>('#header-search');
    const list = document.querySelector<HTMLUListElement>('[role=listbox]');
    if (!input || !list) throw new Error('markup');

    input.value = 'l';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(250);
    expect(fetchSuggestions).not.toHaveBeenCalled();

    input.value = 'li';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(250);
    expect(String(fetchSuggestions.mock.calls[0]?.[0])).toContain('/en/search/suggest?q=li');
    expect(list.hidden).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    // Written as text, never as HTML.
    expect(list.querySelector('.suggest__title')?.textContent).toBe('Linen <b>shirt</b>');
    expect(list.querySelector('b')).toBeNull();
    expect(document.querySelector('[role=status]')?.textContent).toBe('1 product');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(input.getAttribute('aria-activedescendant')).toBe('header-search-suggest-option-0');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(list.querySelectorAll('[aria-selected=true]')).toHaveLength(1);
    expect(list.querySelector('[aria-selected=true]')?.textContent).toBe('All results');

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(list.hidden).toBe(true);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    vi.useRealTimers();
  });
});

describe('details-dismiss', () => {
  it('closes with Escape, returning focus, and when another menu opens', () => {
    placeMarkup(`
      <details-dismiss><details open><summary>Menu</summary><a href="/">Home</a></details></details-dismiss>
      <details-dismiss><details><summary>Language</summary></details></details-dismiss>`);
    const [first, second] = document.querySelectorAll('details');
    if (!first || !second) throw new Error('markup');
    first
      .querySelector('a')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(first.open).toBe(false);
    expect(document.activeElement).toBe(first.querySelector('summary'));

    first.open = true;
    second.open = true;
    second.dispatchEvent(new Event('toggle'));
    expect(first.open).toBe(false);

    second.open = true;
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(second.open).toBe(false);
  });
});

describe('filter-form', () => {
  it('applies a change at once beside the grid, and waits for the button on phones', () => {
    placeMarkup(
      '<filter-form><form><input type="checkbox" name="filter.type" value="x"></form></filter-form>',
    );
    const form = document.querySelector('form');
    const box = document.querySelector('input');
    if (!form || !box) throw new Error('markup');
    const submit = vi.spyOn(form, 'requestSubmit').mockImplementation(() => undefined);
    for (const wide of [true, false]) {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: wide, media: query }));
      box.dispatchEvent(new Event('change', { bubbles: true }));
    }
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('loads the page once when Enter both confirms a price and submits (Firefox, P3-12)', () => {
    placeMarkup(
      '<filter-form><form><input type="text" name="filter.price.max"></form></filter-form>',
    );
    const form = document.querySelector('form');
    if (!form) throw new Error('markup');
    const send = () => {
      const event = new Event('submit', { cancelable: true });
      form.dispatchEvent(event);
      return event.defaultPrevented ? 'stopped' : 'sent';
    };
    // The change's submit, then the browser's own for the same Enter.
    expect([send(), send()]).toEqual(['sent', 'stopped']);
    // Back from the back/forward cache, the form submits again.
    window.dispatchEvent(new Event('pageshow'));
    expect(send()).toBe('sent');
  });
});
