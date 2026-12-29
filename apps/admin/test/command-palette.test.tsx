// The command palette (Figma 82) in jsdom (docs/tasks/P5-11-arabic-search.md): ⌘K opens it
// in the current store with the actions the person may take; typing searches products,
// orders and customers in one request, only in the areas they may see; ↑↓ and Enter open a
// result; Esc closes it; and the header's search button opens it too.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerGraphql, DONE_STORE, matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { buildGraphqlReply, fakeCatalog } from './fake-catalog.ts';

const HOME = `/s/${DONE_STORE.id}`;

/** The palette searches sent, with their variables. */
let searches: Record<string, unknown>[] = [];
/** Whether the fake search finds anything. */
let finding = true;

beforeEach(() => {
  searches = [];
  finding = true;
  fakeCatalog.level = 'edit';
  stubApi({
    signedIn: true,
    routes: {
      '/graphql': (body) => {
        const query = String(body['query']);
        if (!query.includes('query PaletteSearch')) return answerGraphql(body, [DONE_STORE]);
        const variables = body['variables'] as Record<string, unknown>;
        searches.push(variables);
        if (!finding) {
          return buildGraphqlReply({
            products: { items: [] },
            storeOrders: { items: [] },
            storeCustomers: { items: [] },
          });
        }
        return buildGraphqlReply({
          products: {
            items: [{ id: 'p1', title: 'حذاء رياضي أبيض', sku: 'SH-1', vendor: null }],
          },
          storeOrders: { items: [{ id: 'o1036', number: 1036, customerName: 'Tareq Nabulsi' }] },
          storeCustomers: {
            items: [
              {
                id: 'c1',
                firstName: 'Tareq',
                lastName: 'Nabulsi',
                email: 'tareq@example.com',
                phone: null,
              },
            ],
          },
        });
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * Opens the palette with ⌘K once the store's page is shown.
 *
 * @returns The palette.
 */
async function openPalette(): Promise<HTMLElement> {
  renderAdmin(HOME);
  await screen.findByRole('button', { name: /Search…/u });
  await userEvent.keyboard('{Meta>}k{/Meta}');
  return screen.findByRole('dialog', { name: 'Search the store' });
}

describe('the command palette (82)', () => {
  it('opens with ⌘K on the actions, finds results by kind, and opens one from the keyboard', async () => {
    const palette = await openPalette();
    const field = within(palette).getByRole('combobox', { name: 'Search the store' });
    expect(field).toHaveFocus();
    const actions = await within(palette).findByRole('group', { name: 'Actions' });
    expect(within(actions).getByRole('option', { name: 'Add product' })).toBeInTheDocument();
    expect(within(actions).getByRole('option', { name: 'Go to orders' })).toBeInTheDocument();

    await userEvent.type(field, 'Tareq');
    const orders = await within(palette).findByRole('group', { name: 'Orders' });
    expect(within(orders).getByRole('option', { name: /#1036/u })).toBeInTheDocument();
    expect(within(palette).getByRole('group', { name: 'Products' })).toHaveTextContent(
      'حذاء رياضي أبيض',
    );
    expect(within(palette).getByRole('group', { name: 'Customers' })).toHaveTextContent(
      'tareq@example.com',
    );
    // No action's label holds "Tareq", so the first row is the product.
    expect(within(palette).queryByRole('group', { name: 'Actions' })).toBeNull();
    expect(searches.at(-1)).toMatchObject({
      search: 'Tareq',
      products: true,
      orders: true,
      customers: true,
    });

    const first = within(palette).getByRole('option', { selected: true });
    expect(first).toHaveTextContent('حذاء رياضي أبيض');
    expect(field).toHaveAttribute('aria-activedescendant', first.id);
    await userEvent.keyboard('{ArrowDown}');
    const order = within(palette).getByRole('option', { selected: true });
    expect(order).toHaveTextContent('#1036');
    expect(field).toHaveAttribute('aria-activedescendant', order.id);
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    // Up from the first row goes round to the last.
    expect(within(palette).getByRole('option', { selected: true })).toHaveTextContent(
      'Tareq Nabulsi',
    );
    await userEvent.keyboard('{ArrowUp}{Enter}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Search the store' })).toBeNull();
    });
  });

  it('offers only what the person may do, and closes with Esc', async () => {
    fakeCatalog.level = 'view';
    const palette = await openPalette();
    const actions = await within(palette).findByRole('group', { name: 'Actions' });
    expect(within(actions).queryByRole('option', { name: 'Add product' })).toBeNull();
    expect(within(actions).getByRole('option', { name: 'Go to products' })).toBeInTheDocument();
    // The online store is not among this person's areas.
    expect(within(actions).queryByRole('option', { name: 'Search synonyms' })).toBeNull();
    // Arabic or English, an action is found by part of its label.
    await userEvent.type(within(palette).getByRole('combobox'), 'invent');
    expect(within(palette).getByRole('option', { name: 'Go to inventory' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Search the store' })).toBeNull();
  });

  it('opens from the header’s search, and says when nothing matches', async () => {
    finding = false;
    renderAdmin(HOME);
    await userEvent.click(await screen.findByRole('button', { name: /Search…/u }));
    const palette = await screen.findByRole('dialog', { name: 'Search the store' });
    await userEvent.type(within(palette).getByRole('combobox'), 'zzz');
    expect(
      await within(palette).findByText(matchReading('No results for “zzz”')),
    ).toBeInTheDocument();
    expect(within(palette).queryByRole('option')).toBeNull();
    expect(searches).toHaveLength(1);
  });
});
