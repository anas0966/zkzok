// The platform's billing screens against a stand-in API (P5-12): the plans (130) with a draft
// saved and published by ops, read only for risk, and a field that is not a number; and the
// failed payments (131) with the subscriptions' figures and the dunning schedule.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPlanDraftForm,
  parsePlanDraftForm,
  readDeclineReason,
} from '../src/billing-pages.tsx';
import type { PlatformBillingPlan } from '../src/platform-documents.ts';
import { OPS_VIEWER, renderPlatformAt, stubPlatformApi } from './platform-harness.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

const PRO: PlatformBillingPlan = {
  id: 'pro',
  monthlyCents: 7900,
  yearlyCents: 75840,
  trialDays: 14,
  staffSeats: 15,
  locations: 5,
  draft: null,
  publishedAt: '2026-12-29T10:00:00.000Z',
  subscribers: 7210,
};
const ADVANCED: PlatformBillingPlan = {
  ...PRO,
  id: 'advanced',
  monthlyCents: 29900,
  yearlyCents: 287040,
  staffSeats: null,
  locations: 10,
  subscribers: 1470,
};

describe('the plan draft form', () => {
  it('turns terms into text and back, and names a field that is not a whole number', () => {
    const form = buildPlanDraftForm(ADVANCED);
    expect(form).toEqual({
      monthlyCents: '299',
      yearlyCents: '2870.4',
      trialDays: '14',
      staffSeats: '',
      locations: '10',
    });
    expect(parsePlanDraftForm(form)).toEqual({
      terms: {
        monthlyCents: 29900,
        yearlyCents: 287040,
        trialDays: 14,
        staffSeats: null,
        locations: 10,
      },
    });
    expect(parsePlanDraftForm({ ...form, trialDays: 'two' })).toEqual({ invalid: 'trialDays' });
    expect(parsePlanDraftForm({ ...form, locations: '-1' })).toEqual({ invalid: 'locations' });
    expect(readDeclineReason('expired_card')).toBe('expired_card');
    expect(readDeclineReason('do_not_honor')).toBe('other');
  });
});

describe('plans & pricing (130)', () => {
  it('saves a draft and publishes it', async () => {
    let plans = [PRO, ADVANCED];
    const sent = stubPlatformApi({
      PlatformViewer: () => ({ platformViewer: OPS_VIEWER }),
      PlatformBillingPlans: () => ({ platformBillingPlans: plans }),
      SavePlatformPlanDraft: (variables) => {
        plans = plans.map((plan) =>
          plan.id === variables['planId']
            ? { ...plan, draft: variables['terms'] as PlatformBillingPlan['draft'] }
            : plan,
        );
        return { savePlatformPlanDraft: plans };
      },
      PublishPlatformPlan: () => {
        plans = plans.map((plan) => ({ ...plan, ...(plan.draft ?? {}), draft: null }));
        return { publishPlatformPlan: plans };
      },
    });
    renderPlatformAt('/billing/plans');
    expect(await screen.findByRole('heading', { name: 'Plans & pricing' })).toBeInTheDocument();
    expect(await screen.findByText(/7,210\W*stores/u)).toBeInTheDocument();
    expect(screen.getByText('Unlimited staff seats')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Plans & billing' });
    expect(within(nav).getByRole('link', { name: 'Plans' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await userEvent.click(screen.getByRole('button', { name: /Edit\W*Pro/u }));
    const monthly = screen.getByLabelText('Monthly price (USD)');
    expect(screen.getByRole('button', { name: 'Publish changes' })).toBeDisabled();
    await userEvent.clear(monthly);
    await userEvent.type(monthly, 'abc');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Enter a whole number, zero or more.')).toBeInTheDocument();
    await userEvent.clear(monthly);
    await userEvent.type(monthly, '89');
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft not published')).toBeInTheDocument();
    expect(sent.find((operation) => operation.name === 'SavePlatformPlanDraft')?.variables).toEqual(
      {
        planId: 'pro',
        terms: {
          monthlyCents: 8900,
          yearlyCents: 75840,
          trialDays: 14,
          staffSeats: 15,
          locations: 5,
        },
      },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
    expect(await screen.findByText('Plan published.')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText('Draft not published')).not.toBeInTheDocument();
    });
  });

  it('shows risk the plans without editing them', async () => {
    stubPlatformApi({
      PlatformViewer: () => ({ platformViewer: { ...OPS_VIEWER, role: 'risk' } }),
      PlatformBillingPlans: () => ({ platformBillingPlans: [PRO] }),
    });
    renderPlatformAt('/billing/plans');
    expect(await screen.findByText(/Ops and finance change them/u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit\W*Pro/u })).not.toBeInTheDocument();
  });
});

describe('failed payments (131)', () => {
  it('shows the figures, each failed payment with its reason, and the schedule', async () => {
    stubPlatformApi({
      PlatformViewer: () => ({ platformViewer: OPS_VIEWER }),
      PlatformDunning: () => ({
        platformDunning: {
          total: 2,
          rows: [
            {
              storeId: 'store-1',
              storeName: 'Bayt Lina',
              accountId: 'account-1',
              ownerEmail: 'lina@baytlina.com',
              status: 'locked',
              planId: 'basic',
              invoiceNumber: 'INV-2027-004',
              totalCents: 2900,
              failedAt: '2026-12-20T10:00:00.000Z',
              attempts: 3,
              declineCode: 'expired_card',
            },
            {
              storeId: 'store-2',
              storeName: 'Fikra Kids',
              accountId: 'account-2',
              ownerEmail: null,
              status: 'pastDue',
              planId: 'pro',
              invoiceNumber: 'INV-2027-005',
              totalCents: 7900,
              failedAt: null,
              attempts: 1,
              declineCode: null,
            },
          ],
        },
        platformBillingSummary: {
          monthlyRecurringCents: 41200000,
          byStatus: [
            { status: 'active', subscriptions: 900 },
            { status: 'pastDue', subscriptions: 1 },
            { status: 'locked', subscriptions: 1 },
          ],
        },
      }),
    });
    renderPlatformAt('/billing/dunning');
    expect(await screen.findByText('$412,000.00')).toBeInTheDocument();
    expect(screen.getByText('2 failed payments')).toBeInTheDocument();
    const locked = screen.getByRole('row', { name: /Bayt Lina/u });
    expect(within(locked).getByText('Card expired')).toBeInTheDocument();
    expect(within(locked).getByText('Closed')).toBeInTheDocument();
    expect(within(locked).getByRole('link', { name: 'Bayt Lina' })).toHaveAttribute(
      'href',
      '/merchants/account-1',
    );
    const open = screen.getByRole('row', { name: /Fikra Kids/u });
    expect(within(open).getByText('Bank refused')).toBeInTheDocument();
    expect(within(open).getByText('Open · in grace')).toBeInTheDocument();
    expect(screen.getByText('Still kept: nothing is deleted')).toBeInTheDocument();
  });

  it('says when no payment failed', async () => {
    stubPlatformApi({
      PlatformViewer: () => ({ platformViewer: OPS_VIEWER }),
      PlatformDunning: () => ({
        platformDunning: { total: 0, rows: [] },
        platformBillingSummary: { monthlyRecurringCents: 0, byStatus: [] },
      }),
    });
    renderPlatformAt('/billing/dunning');
    expect(await screen.findByText('No failed payments.')).toBeInTheDocument();
  });
});
