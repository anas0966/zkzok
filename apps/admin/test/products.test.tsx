// The product screens in jsdom against the fake catalog (docs/tasks/P2-04-products-screens.md):
// the list's tabs, search, filters, views, bulk actions and pages; the editor's fields,
// images, variants, validation, refusals, menu, read-only mode and unsaved-changes guard.
import { cleanup, configure, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderAdmin, stubApi } from './admin-harness.tsx';
import { createFakeImage, createFakeProduct, fakeCatalog, stubUploads } from './fake-catalog.ts';

const LIST = '/s/store-done/products';

// The editor is a large screen: under the full parallel run, its steps take longer.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 30_000 });

// ProseMirror measures text to keep the selection in view; jsdom has no layout.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();
Element.prototype.scrollIntoView = () => undefined;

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
