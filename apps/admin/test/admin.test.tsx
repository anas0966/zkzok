import { createMemoryHistory } from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { compareCatalogs } from '@zkzok/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { fetchApiHealth } from '../src/api.ts';
import { AdminApp } from '../src/app.tsx';

// Answers /api/health/ready with the given status code and body.
function stubHealth(status: number, body: unknown): void {
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(body), { status })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('admin messages', () => {
  it('has the same keys and arguments in Arabic and English', () => {
    expect(compareCatalogs(en, ar)).toEqual([]);
  });
});

describe('fetchApiHealth', () => {
  it('treats 200 as ready, 503 as not ready, and anything else as an error', async () => {
    stubHealth(200, { status: 'ready' });
    expect(await fetchApiHealth()).toEqual({ status: 'ready' });
    stubHealth(503, { status: 'not_ready' });
    expect(await fetchApiHealth()).toEqual({ status: 'not_ready' });
    stubHealth(502, {});
    await expect(fetchApiHealth()).rejects.toThrow(/502/);
  });
});

describe('AdminApp', () => {
  it('shows the shell in Arabic, marks the current page, shows the API status and switches language', async () => {
    stubHealth(200, { status: 'ready' });
    render(
      <AdminApp
        initialLocale="ar"
        history={createMemoryHistory({ initialEntries: ['/orders'] })}
      />,
    );
    const nav = await screen.findByRole('navigation', { name: 'التنقل الرئيسي' });
    expect(within(nav).getByRole('link', { name: 'الطلبات' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('heading', { name: 'لا طلبات بعد' })).toBeInTheDocument();
    expect(await screen.findByText('الخادم متصل')).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');

    await userEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');

    await userEvent.click(within(nav).getByRole('link', { name: 'Products' }));
    expect(await screen.findByRole('heading', { name: 'No products yet' })).toBeInTheDocument();
  });

  it('shows the server as unavailable when the API cannot be reached', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    render(
      <AdminApp initialLocale="en" history={createMemoryHistory({ initialEntries: ['/'] })} />,
    );
    expect(await screen.findByText('Server unavailable')).toBeInTheDocument();
  });
});
