// The domains screen in jsdom against the fake API (docs/tasks/P3-08b-domains-screen.md):
// the addresses with their type and certificate, connecting a domain (refused, then added
// with its records), "Verify now" until it connects, making it primary, removing it, and a
// person who can only view.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import {
  createFakeDomain,
  createFakeSender,
  fakeDomains,
  resetFakeDomains,
} from './fake-domains.ts';
import { readDomainStep, readDomainType } from '../src/domains-page.tsx';

const DOMAINS = '/s/store-done/settings/domains';

beforeEach(() => {
  resetFakeDomains();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('domain types and steps', () => {
  it('tells primary, redirecting, connecting and free rows, and the step of a connecting one', () => {
    expect(readDomainType({ hostname: 'a.jo', status: 'active' }, 'a.jo')).toBe('primary');
    expect(readDomainType({ hostname: 'b.jo', status: 'active' }, 'a.jo')).toBe('redirects');
    expect(readDomainType({ hostname: 'c.jo', status: 'pending' }, 'a.jo')).toBe('connecting');
    expect(readDomainType({ hostname: 'free.zkzok.com' }, 'a.jo')).toBe('free');
    expect(readDomainType({ hostname: 'free.zkzok.com' }, 'free.zkzok.com')).toBe('primary');
    const pending = createFakeDomain('shop.example.jo', 'pending');
    expect(readDomainStep(pending)).toBe(1);
    const owned = {
      records: pending.records.map((record) =>
        record.purpose === 'ownership' ? { ...record, state: 'found' } : record,
      ),
    };
    expect(readDomainStep(owned)).toBe(2);
    expect(readDomainStep(createFakeDomain('x.jo', 'active'))).toBe(3);
  });
});

describe('the domains screen (46)', () => {
  it('connects a domain, verifies it, makes it primary and removes it', async () => {
    renderAdmin(DOMAINS);
    const table = await screen.findByRole('region', { name: 'Domains' });
    expect(within(table).getByRole('row', { name: /odeh-home\.zkzok\.com/u })).toHaveTextContent(
      'Primary',
    );
    const settings = screen.getByRole('navigation', { name: 'Store settings' });
    expect(within(settings).getByRole('link', { name: 'Domains' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Connect domain' }));
    const dialog = await screen.findByRole('dialog', { name: 'Connect a domain' });
    await userEvent.type(within(dialog).getByLabelText('Domain'), 'com.jo');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(
      await within(dialog).findByText(
        'That is a domain ending, not a domain. Add your name before it.',
      ),
    ).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Domain'));
    await userEvent.type(within(dialog).getByLabelText('Domain'), 'shop.example.jo');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    // Its setup: step 1, the records with their values, and "Verify now".
    const records = await screen.findByRole('region', {
      name: matchReading('DNS records for shop.example.jo'),
    });
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    expect(within(records).getByText('zkzok-verify=abc123')).toBeInTheDocument();
    expect(within(records).getAllByText('Waiting')).toHaveLength(2);
    expect(within(table).getByRole('row', { name: /shop\.example\.jo/u })).toHaveTextContent(
      'Connecting',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Verify now' }));
    expect(
      await screen.findByText('Not all records are there yet. We keep checking.'),
    ).toBeInTheDocument();
    fakeDomains.published.add('shop.example.jo');
    await userEvent.click(screen.getByRole('button', { name: 'Verify now' }));
    expect(
      await screen.findByText(matchReading('shop.example.jo is connected.')),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify now' })).not.toBeInTheDocument();

    await userEvent.click(
      within(table).getByRole('button', { name: matchReading('Actions for shop.example.jo') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Make primary' }));
    expect(
      await screen.findByText(matchReading('shop.example.jo is now the primary address.')),
    ).toBeInTheDocument();
    expect(fakeDomains.primaryHost).toBe('shop.example.jo');
    expect(
      await within(table).findByRole('row', { name: /odeh-home\.zkzok\.com/u }),
    ).toHaveTextContent('Free address');

    await userEvent.click(
      within(table).getByRole('button', { name: matchReading('Actions for shop.example.jo') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const confirm = await screen.findByRole('dialog', {
      name: matchReading('Remove shop.example.jo?'),
    });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove domain' }));
    expect(
      await screen.findByText(matchReading('shop.example.jo was removed.')),
    ).toBeInTheDocument();
    expect(fakeDomains.removed).toEqual(['shop.example.jo']);
  });

  it('says when another store has the domain', async () => {
    renderAdmin(DOMAINS);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect domain' }));
    const dialog = await screen.findByRole('dialog', { name: 'Connect a domain' });
    await userEvent.type(within(dialog).getByLabelText('Domain'), 'taken.example.com');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(
      await within(dialog).findByText('Another store already uses this domain.'),
    ).toBeInTheDocument();
  });

  it('lets a person who can only view read the domains and their records', async () => {
    fakeCatalog.level = 'view';
    fakeDomains.domains = [createFakeDomain('shop.example.jo', 'pending')];
    renderAdmin(DOMAINS);
    expect(await screen.findByText('You can view the domains only.')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect domain' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify now' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: matchReading('Actions for shop.example.jo') }),
    ).not.toBeInTheDocument();
  });

  it('shows the sender email records and verifies them (P4-02c)', async () => {
    fakeDomains.domains = [createFakeDomain('urbanthreads.com', 'active')];
    fakeDomains.primaryHost = 'urbanthreads.com';
    fakeDomains.sender = createFakeSender('urbanthreads.com');
    renderAdmin(DOMAINS);
    await screen.findByText('Sender email authentication');
    const section = document.querySelector<HTMLElement>('#sender-email');
    if (!section) throw new Error('the sender email card is missing');
    const card = within(section);
    expect(
      card.getByText(
        matchReading('So order emails from hello@urbanthreads.com don’t land in spam'),
      ),
    ).toBeInTheDocument();
    expect(card.getByText(matchReading('2 records missing'))).toBeInTheDocument();
    expect(card.getByText('pf._domainkey')).toBeInTheDocument();
    expect(card.getAllByText('Missing')).toHaveLength(2);
    fakeDomains.published.add('urbanthreads.com');
    await userEvent.click(card.getByRole('button', { name: 'Verify now' }));
    expect(
      await screen.findByText('Sender email verified. Order emails will come from your domain.'),
    ).toBeInTheDocument();
    expect(await card.findAllByText('Verified')).toHaveLength(4);
    expect(card.queryByRole('button', { name: 'Verify now' })).not.toBeInTheDocument();
  });

  it('has no sender card while the free address is primary', async () => {
    renderAdmin(DOMAINS);
    expect(await screen.findByText('odeh-home.zkzok.com')).toBeInTheDocument();
    expect(screen.queryByText('Sender email authentication')).not.toBeInTheDocument();
  });
});
