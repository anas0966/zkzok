// The product screens in jsdom against the fake catalog (docs/tasks/P2-04-products-screens.md):
// the list's tabs, search, filters, views, bulk actions and pages; the editor's fields,
// images, variants, validation, refusals, menu, read-only mode and unsaved-changes guard.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { createAdminRouter } from '../src/router.tsx';
import { DONE_STORE, matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { createFakeImage, createFakeProduct, fakeCatalog, stubUploads } from './fake-catalog.ts';

const LIST = '/s/store-done/products';

beforeEach(() => {
  fakeCatalog.products = [];
  fakeCatalog.level = 'edit';
  fakeCatalog.refuseSave = null;
  stubApi({ signedIn: true });
  stubUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// The editor's link back to the list (the sidebar also has one named "Products").
function findBackLink(): HTMLElement {
  const links = screen.getAllByRole('link', { name: 'Products' });
  const back = links[links.length - 1];
  if (!back) throw new Error('no link back to the list');
  return back;
}

// Opens the editor of a product saved in the fake catalog.
async function openEditor(id: string): Promise<void> {
  renderAdmin(`${LIST}/${id}`);
  await screen.findByRole('button', { name: 'More actions' });
}

describe('the products list (15, 143, 217)', () => {
  it('asks for the store and the list as the router is created, before any render (P3-01)', async () => {
    const { requests } = stubApi({ signedIn: true });
    createAdminRouter(
      new QueryClient(),
      createMemoryHistory({ initialEntries: [`${LIST}?q=linen&page=2`] }),
    );
    const graphql = () => requests.filter((request) => request.path === '/graphql');
    await waitFor(() => {
      expect(
        graphql().some((request) => String(request.body['query']).includes('query ProductList')),
      ).toBe(true);
    });
    const list = graphql().find((request) =>
      String(request.body['query']).includes('query ProductList'),
    );
    expect(JSON.stringify(list?.body['variables'])).toContain('linen');
    expect(
      graphql().some((request) => String(request.body['query']).includes('query ProductStore')),
    ).toBe(true);
  });

  it('invites to add the first product when the store has none', async () => {
    renderAdmin(LIST);
    expect(await screen.findByRole('heading', { name: 'No products yet' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Add product' }).length).toBeGreaterThan(0);
  });

  it('filters by tab, search and vendor, switches views and pages', async () => {
    fakeCatalog.products = Array.from({ length: 12 }, (_, index) =>
      createFakeProduct({
        title: index === 0 ? 'Linen Shirt' : `Product ${String(index)}`,
        status: index % 3 === 0 ? 'active' : 'draft',
        vendor: index % 2 === 0 ? 'Atelier' : 'Nordic',
        ...(index === 0 ? { media: [createFakeImage('m-cover', 'Front')] } : {}),
      }),
    );
    renderAdmin(`${LIST}?size=10`);
    expect(await screen.findByText('12 products · 12 variants')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'Front' }).length).toBeGreaterThan(0);
    expect(screen.getByText(/Showing\W+1\W+10\W+of\W+12/u)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText(/Showing\W+11\W+12\W+of\W+12/u)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByText(/Showing\W+1\W+10\W+of\W+12/u)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^Active/u }));
    expect(await screen.findByText(/Showing\W+1\W+4\W+of\W+4/u)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Active/u })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: /^All/u }));

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search products' }), 'linen');
    expect(await screen.findByText('1 result · 1 product in total')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search products' }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search products' }), 'blazer');
    expect(
      await screen.findByRole('heading', { name: /No products match\W+blazer/u }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('12 products · 12 variants')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(screen.getByRole('button', { name: 'Grid' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Table' }));
  });

  it('activates, archives and deletes the selected products', async () => {
    fakeCatalog.products = [
      createFakeProduct({ title: 'Cap' }),
      createFakeProduct({ title: 'Hat' }),
    ];
    renderAdmin(LIST);
    const table = await screen.findByRole('table');
    await userEvent.click(
      within(table).getByRole('checkbox', { name: 'Select all products on this page' }),
    );
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Set active' }));
    expect(await screen.findByText('2 products updated')).toBeInTheDocument();
    expect(fakeCatalog.products.every((product) => product.status === 'active')).toBe(true);

    await userEvent.click(
      within(await screen.findByRole('table')).getByRole('checkbox', { name: /Select\W+Cap/u }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => {
      expect(fakeCatalog.products[0]?.status).toBe('archived');
    });

    await userEvent.click(
      within(await screen.findByRole('table')).getByRole('checkbox', { name: /Select\W+Hat/u }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete product' }));
    expect(await screen.findByText('1 product deleted')).toBeInTheDocument();
    expect(fakeCatalog.products.map((product) => product.title)).toEqual(['Cap']);
  });

  it('hides editing from people who may only view products', async () => {
    fakeCatalog.level = 'view';
    fakeCatalog.products = [
      createFakeProduct({ title: 'Cap', status: 'active', publishAt: '2099-01-01T00:00:00.000Z' }),
    ];
    renderAdmin(LIST);
    expect((await screen.findAllByText('Scheduled')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Add product' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('the product editor (18, 218)', () => {
  it('adds a product with an image, options and variants, then opens it saved', async () => {
    renderAdmin(`${LIST}/new`);
    expect(
      await screen.findByRole('heading', { name: 'Add product', level: 1 }),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Title'), 'Linen Shirt');

    // Upload: a refused type, then a real image, moved and described.
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('no file input');
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] },
    });
    expect(
      await screen.findByText('Only JPEG, PNG, WebP, AVIF or GIF images.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.change(input, {
      target: {
        files: [
          new File(['a'], 'a.png', { type: 'image/png' }),
          new File(['b'], 'b.png', { type: 'image/png' }),
        ],
      },
    });
    expect(await screen.findByLabelText('Alternative text of image 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Move image 2 earlier' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move image 1 later' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove image 2' }));
    await userEvent.type(screen.getByLabelText('Alternative text of image 1'), 'Front');

    await userEvent.type(screen.getByLabelText('Price'), '25');
    await userEvent.type(screen.getByLabelText('Cost per item'), '10');
    expect(screen.getByText('60%')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add option' }));
    await userEvent.type(screen.getByLabelText('Option name'), 'Size');
    const values = screen.getByRole('textbox', { name: 'Values' });
    await userEvent.type(values, 'S{Enter}M,L{Enter}');
    await userEvent.click(screen.getByRole('button', { name: /Remove\W+L\W*$/u }));
    expect(screen.getByText(/Size\W+·\W+2 variants/u)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/Price of\W+M/u));
    await userEvent.type(screen.getByLabelText(/Price of\W+M/u), '27.5');
    await userEvent.type(screen.getByLabelText(/SKU of\W+S/u), 'LS-S');

    await userEvent.click(screen.getByRole('radio', { name: 'Digital product' }));
    expect(screen.queryByLabelText('Weight (kg)')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Physical product' }));
    await userEvent.type(screen.getByLabelText('Weight (kg)'), '0.35');
    await userEvent.type(screen.getByLabelText('Tags'), 'linen{Enter}');
    await userEvent.type(screen.getByLabelText('Page title'), 'Linen');
    expect(screen.getByText('5 of 70 characters')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: /Schedule publishing/u }));
    fireEvent.change(screen.getByLabelText('Publish on'), {
      target: { value: '2027-01-01T09:00' },
    });

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'More actions' })).toBeInTheDocument();
    const [saved] = fakeCatalog.products;
    expect(saved).toMatchObject({ title: 'Linen Shirt', tags: ['linen'], seoTitle: 'Linen' });
    expect(
      saved?.variants.map((variant) => [
        variant['optionValues'],
        variant['priceMinor'],
        variant['sku'],
      ]),
    ).toEqual([
      [['S'], 25_000, 'LS-S'],
      [['M'], 27_500, null],
    ]);
    expect(saved?.variants[0]?.['weightGrams']).toBe(350);
    expect(saved?.media).toEqual([expect.objectContaining({ alt: 'Front' })]);
    expect(saved?.publishAt).toMatch(/^2027-01-01T/u);
  });

  it('shows problems at their field, before saving and when the server refuses', async () => {
    fakeCatalog.products = [createFakeProduct({ id: 'p1', title: 'Cap' })];
    await openEditor('p1');
    await userEvent.clear(screen.getByLabelText('Title'));
    await userEvent.type(screen.getByLabelText('Compare-at price'), '10');
    await userEvent.type(screen.getByLabelText('Weight (kg)'), 'heavy');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Required.')).toBeInTheDocument();
    expect(screen.getByText('Must be higher than the price.')).toBeInTheDocument();
    expect(screen.getByText('Enter a number like 0.35.')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText('Title'), 'Cap');
    await userEvent.clear(screen.getByLabelText('Compare-at price'));
    await userEvent.clear(screen.getByLabelText('Weight (kg)'));
    fakeCatalog.refuseSave = { code: 'SKU_TAKEN', field: 'variants.0.sku' };
    await userEvent.type(screen.getByLabelText('SKU'), 'TAKEN');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Another product in this store uses this SKU.'),
    ).toBeInTheDocument();
    fakeCatalog.refuseSave = { code: 'HANDLE_TAKEN', field: 'handle' };
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Another product uses this URL handle.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByLabelText('SKU')).toHaveValue('');
  });

  it('duplicates, archives and deletes from the menu', async () => {
    fakeCatalog.products = [createFakeProduct({ id: 'p1', title: 'Cap', status: 'active' })];
    await openEditor('p1');
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    expect(
      await screen.findByRole('heading', { name: /Copy of\W+Cap/u, level: 1 }),
    ).toBeInTheDocument();
    expect(fakeCatalog.products).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => {
      expect(fakeCatalog.products[1]?.status).toBe('archived');
    });

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete product' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete product' }),
    );
    expect(await screen.findByRole('heading', { name: 'Products', level: 1 })).toBeInTheDocument();
    expect(fakeCatalog.products.map((product) => product.title)).toEqual(['Cap']);
  });

  it('asks before leaving with unsaved changes', async () => {
    fakeCatalog.products = [createFakeProduct({ id: 'p1', title: 'Cap' })];
    await openEditor('p1');
    await userEvent.type(screen.getByLabelText('Title'), ' hat');
    expect(screen.getByRole('region', { name: 'Unsaved changes' })).toBeInTheDocument();
    await userEvent.click(findBackLink());
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Cap hat');
    await userEvent.click(findBackLink());
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }),
    );
    expect(await screen.findByRole('heading', { name: 'Products', level: 1 })).toBeInTheDocument();
  });

  it('opens read-only for people who may only view products, and says when a product is missing', async () => {
    fakeCatalog.level = 'view';
    fakeCatalog.products = [createFakeProduct({ id: 'p1', title: 'Cap' })];
    renderAdmin(`${LIST}/p1`);
    expect(
      await screen.findByText('You can view this product but not change it.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    cleanup();
    renderAdmin(`${LIST}/missing`);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('formats the description with the toolbar and refuses unsafe links', async () => {
    fakeCatalog.products = [
      createFakeProduct({ id: 'p1', title: 'Cap', descriptionHtml: '<p>Soft cap</p>' }),
    ];
    await openEditor('p1');
    const toolbar = screen.getByRole('toolbar', { name: 'Text formatting' });
    for (const name of ['Bold', 'Italic', 'Underline', 'Bulleted list', 'Numbered list']) {
      await userEvent.click(within(toolbar).getByRole('button', { name }));
    }
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Link' }));
    const address = screen.getByLabelText('Link address');
    await userEvent.clear(address);
    await userEvent.type(address, 'javascript:alert(1)');
    expect(address).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByLabelText('Link address')).toBeInTheDocument();
    await userEvent.clear(address);
    await userEvent.type(address, 'https://example.com{Enter}');
    expect(screen.queryByLabelText('Link address')).not.toBeInTheDocument();
  });
});

describe('the product editor’s translation and market tabs (18b, 18c)', () => {
  // The store also sells to Saudi Arabia.
  beforeEach(() => {
    stubApi({ signedIn: true, stores: [{ ...DONE_STORE, otherMarkets: ['SA'] }] });
  });

  // Opens a tab of the editor and returns its panel.
  async function openTab(name: RegExp): Promise<HTMLElement> {
    await userEvent.click(await screen.findByRole('tab', { name }));
    return screen.findByRole('tabpanel', { name });
  }

  it('translates a product field by field, with its progress, and removes the translation', async () => {
    fakeCatalog.products = [
      createFakeProduct({
        id: 'p1',
        title: 'قميص كتان',
        descriptionHtml: '<p>ناعم</p>',
        options: [{ id: 'o1', name: 'المقاس', values: ['M', 'L'] }],
        media: [createFakeImage('m1', 'من الأمام')],
      }),
    ];
    await openEditor('p1');
    // Title, description, option, two values and an image: none translated yet.
    expect(
      screen.getByRole('tab', { name: matchReading('Translations · EN 0%') }),
    ).toBeInTheDocument();
    const panel = await openTab(/^Translations/u);
    expect(within(panel).getByText('0 of 6 fields translated')).toBeInTheDocument();
    expect(within(panel).getByText('قميص كتان')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Remove translation' })).toBeNull();

    await userEvent.type(within(panel).getByLabelText('Title'), 'Linen shirt');
    await userEvent.type(within(panel).getByLabelText(matchReading('المقاس · M')), 'Medium');
    await userEvent.type(within(panel).getByLabelText('Image 1 alt text'), 'Front');
    expect(within(panel).getByText('3 of 6 fields translated')).toBeInTheDocument();
    expect(
      screen.getByRole('tab', { name: matchReading('Translations · EN 50%') }),
    ).toBeInTheDocument();

    // Unsaved translations hold the person on the page too.
    await userEvent.click(findBackLink());
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Keep editing' }),
    );
    await userEvent.click(within(panel).getByRole('button', { name: 'Save translation' }));
    expect(await screen.findByText('Translation saved')).toBeInTheDocument();
    expect(fakeCatalog.products[0]?.translations).toEqual([
      expect.objectContaining({
        locale: 'en',
        title: 'Linen shirt',
        options: [{ optionId: 'o1', name: null, values: [{ value: 'M', translation: 'Medium' }] }],
        mediaAlt: [{ mediaId: 'm1', alt: 'Front' }],
      }),
    ]);
    expect(within(panel).getByRole('button', { name: 'Save translation' })).toBeDisabled();

    await userEvent.click(within(panel).getByRole('button', { name: 'Remove translation' }));
    const dialog = await screen.findByRole('dialog', {
      name: matchReading('Remove the English translation?'),
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove translation' }));
    expect(await screen.findByText('Translation removed')).toBeInTheDocument();
    expect(fakeCatalog.products[0]?.translations).toEqual([]);
    expect(within(panel).getByLabelText('Title')).toHaveValue('');
  });

  it('keeps the store price in a market until fixed prices are set in its currency', async () => {
    fakeCatalog.products = [
      createFakeProduct({
        id: 'p1',
        title: 'Cap',
        options: [{ id: 'o1', name: 'Size', values: ['M', 'L'] }],
        variants: ['M', 'L'].map((size) => ({
          ...createFakeProduct({ title: 'x' }).variants[0],
          id: `v-${size}`,
          optionValues: [size],
          priceMinor: size === 'M' ? 49_000 : 55_000,
        })),
      }),
    ];
    await openEditor('p1');
    const panel = await openTab(/^Prices by market/u);
    expect(within(panel).getByText('Primary market')).toBeInTheDocument();
    expect(
      within(panel).getByText(/Store price: \W*JOD 49\.000 – JOD 55\.000/u),
    ).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Save prices' })).toBeDisabled();

    await userEvent.click(within(panel).getByRole('switch', { name: 'Fixed prices' }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Save prices' }));
    expect(within(panel).getAllByText('Required.')).toHaveLength(2);

    const [priceM, priceL] = within(panel).getAllByLabelText(matchReading('Price (SAR)'));
    const [compareM] = within(panel).getAllByLabelText(matchReading('Compare-at (SAR)'));
    if (!priceM || !priceL || !compareM) throw new Error('missing price fields');
    await userEvent.type(priceM, '95');
    await userEvent.type(priceL, '99.50');
    await userEvent.type(compareM, '90');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save prices' }));
    expect(within(panel).getByText('Must be higher than the price.')).toBeInTheDocument();
    await userEvent.clear(compareM);
    await userEvent.type(compareM, '120');
    await userEvent.click(within(panel).getByRole('button', { name: 'Save prices' }));
    expect(await screen.findByText('Prices saved')).toBeInTheDocument();
    expect(fakeCatalog.products[0]?.marketPrices).toEqual([
      expect.objectContaining({
        variantId: 'v-M',
        market: 'SA',
        priceMinor: 9_500,
        compareAtPriceMinor: 12_000,
      }),
      expect.objectContaining({
        variantId: 'v-L',
        market: 'SA',
        priceMinor: 9_950,
        compareAtPriceMinor: null,
      }),
    ]);

    // Switching back to the details keeps the editor as it was.
    await userEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Cap');
  });

  it('shows the tabs read-only for people who may only view products', async () => {
    fakeCatalog.level = 'view';
    fakeCatalog.products = [createFakeProduct({ id: 'p1', title: 'Cap' })];
    renderAdmin(`${LIST}/p1`);
    const panel = await openTab(/^Translations/u);
    expect(within(panel).getByLabelText('Title')).toBeDisabled();
    expect(within(panel).queryByRole('button', { name: 'Save translation' })).toBeNull();
    const markets = await openTab(/^Prices by market/u);
    expect(within(markets).getByRole('switch', { name: 'Fixed prices' })).toBeDisabled();
    expect(within(markets).queryByRole('button', { name: 'Save prices' })).toBeNull();
  });
});
