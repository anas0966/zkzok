// The platform admin's screens against a stand-in API (P5-04): the shell lets in staff only,
// the merchants list (126), a merchant (127), the verification review (127b) by role, and the
// audit log (138).
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlatformStoreReview } from '../src/platform-documents.ts';
import { OPS_VIEWER, renderPlatformAt, stubPlatformApi } from './platform-harness.tsx';

// The action filter is a Radix select, which scrolls its options into view (jsdom cannot).
Element.prototype.scrollIntoView = () => undefined;

afterEach(() => {
  vi.unstubAllGlobals();
});

const viewer = () => ({ platformViewer: OPS_VIEWER });

/**
 * A verification in review: two documents approved, one to review, one owner verified.
 *
 * @param change - What differs from it.
 * @returns The review.
 */
function buildReview(change: Partial<PlatformStoreReview> = {}): PlatformStoreReview {
  return {
    storeId: 'store-1',
    storeName: 'Odeh Home',
    accountId: 'account-1',
    accountName: 'Odeh Retail Group',
    status: 'inReview',
    business: {
      businessType: 'company',
      country: 'JO',
      legalName: 'Odeh Retail Group LLC',
      registrationNumber: '200145873',
      taxNumber: '18829301',
      industry: 'Home',
      monthlySales: 'from5kTo25k',
      registeredAddress: 'Rainbow St 12, Amman 11181',
      incorporatedOn: '2023-03-14',
    },
    owners: [
      {
        id: 'owner-1',
        fullName: 'Ahmad Odeh',
        role: 'director',
        ownershipPercent: 100,
        nationality: 'JO',
        identityStatus: 'verified',
      },
    ],
    documents: [
      ['commercialRegistration', 'approved'],
      ['addressProof', 'approved'],
      ['bankLetter', 'uploaded'],
    ].map(([kind, status]) => ({
      kind: kind ?? '',
      fileName: `${kind ?? ''}.pdf`,
      byteSize: 1_200_000,
      status: status as 'approved' | 'uploaded',
      rejectionReason: null,
      uploadedAt: '2026-12-06T10:42:00Z',
    })),
    bankName: 'Arab Bank',
    ibanMasked: '•••• 0302',
    reviewNote: null,
    submittedAt: '2026-12-06T10:42:00Z',
    verifiedAt: null,
    ordersThisMonth: 38,
    orderLimit: 50,
    ...change,
  };
}

describe('the shell', () => {
  it('sends a person without a passkey session to the passkey sign-in', async () => {
    stubPlatformApi({ PlatformViewer: { error: 'UNAUTHENTICATED' } });
    renderPlatformAt('/merchants');
    expect(
      await screen.findByRole('button', { name: 'Sign in with a passkey' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /password/iu })).not.toBeInTheDocument();
  });

  it('tells a person who is not staff they have no access', async () => {
    stubPlatformApi({ PlatformViewer: { error: 'FORBIDDEN' } });
    renderPlatformAt('/merchants');
    expect(await screen.findByText('No access to the platform admin')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Platform admin' })).not.toBeInTheDocument();
  });
});

describe('the merchants (126) and a merchant (127)', () => {
  it('lists merchants by tab and search, and opens one', async () => {
    const sent = stubPlatformApi({
      PlatformViewer: viewer,
      PlatformMerchants: () => ({
        platformMerchants: {
          total: 1,
          pageSize: 25,
          rows: [
            {
              id: 'account-1',
              name: 'Odeh Retail Group',
              ownerName: 'Ahmad Odeh',
              ownerEmail: 'ahmad@company.com',
              storeCount: 2,
              plans: ['basic'],
              countries: ['JO'],
              inTrial: false,
              closed: false,
              verificationStatuses: ['verified', 'submitted'],
            },
          ],
        },
      }),
      PlatformMerchant: () => ({
        platformMerchant: {
          id: 'account-1',
          name: 'Odeh Retail Group',
          ownerName: 'Ahmad Odeh',
          ownerEmail: 'ahmad@company.com',
          createdAt: '2026-01-10T00:00:00Z',
          stores: [
            {
              id: 'store-1',
              name: 'Odeh Home',
              subdomain: 'odeh-home',
              primaryHost: 'odehhome.com',
              country: 'JO',
              plan: 'basic',
              trialEndsAt: null,
              archivedAt: null,
              verificationStatus: 'submitted',
            },
          ],
        },
      }),
    });
    const user = userEvent.setup();
    renderPlatformAt('/merchants');
    const row = (await screen.findByRole('link', { name: 'Odeh Retail Group' })).closest('tr');
    if (!row) throw new Error('no row');
    // The verification that most needs the platform is shown.
    expect(within(row).getByText('Submitted')).toBeInTheDocument();
    expect(screen.getByText('1 account')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Verification' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search name, email, domain…' }), 'odeh');
    await waitFor(() => {
      expect(sent.at(-1)).toEqual({
        name: 'PlatformMerchants',
        variables: { tab: 'verification', page: 1, search: 'odeh' },
      });
    });

    await user.click(screen.getByRole('link', { name: 'Odeh Retail Group' }));
    expect(await screen.findByText('odehhome.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review verification' })).toHaveAttribute(
      'href',
      '/stores/store-1/review',
    );
  });
});

describe('the verification review (127b)', () => {
  it('lets a reviewer approve a document, refuses a rejection without a reason, and verifies once complete', async () => {
    let review = buildReview();
    const sent = stubPlatformApi({
      PlatformViewer: viewer,
      PlatformStoreReview: () => ({ platformStoreReview: review }),
      MarkPlatformDocument: (variables) => {
        review = buildReview({
          documents: review.documents.map((document) =>
            document.kind === variables['kind']
              ? { ...document, status: variables['approved'] ? 'approved' : 'rejected' }
              : document,
          ),
        });
        return { markPlatformDocument: review };
      },
      ApprovePlatformVerification: () => {
        review = buildReview({
          status: 'verified',
          verifiedAt: '2026-12-07T10:00:00Z',
          documents: review.documents,
          orderLimit: null,
        });
        return { approvePlatformVerification: review };
      },
    });
    const user = userEvent.setup();
    renderPlatformAt('/stores/store-1/review');
    expect(await screen.findByText('38 / 50')).toBeInTheDocument();
    expect(screen.getByText('Arab Bank · •••• 0302')).toBeInTheDocument();
    expect(screen.getByText(/Director.* · 100% · .*Jordan.* · .*ID verified/u)).toBeInTheDocument();
    const verify = screen.getByRole('button', { name: 'Verify store' });
    expect(verify).toBeDisabled();

    // A rejection needs the reason the merchant reads.
    await user.click(screen.getByRole('button', { name: 'Reject · Bank letter' }));
    const dialog = await screen.findByRole('dialog', { name: /Reject .*Bank letter/u });
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(
      within(dialog).getByText('Write the reason the merchant will read.'),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Approve · Bank letter' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Verify store' })).toBeEnabled();
    });
    expect(sent.find((operation) => operation.name === 'MarkPlatformDocument')?.variables).toEqual({
      storeId: 'store-1',
      kind: 'bankLetter',
      approved: true,
    });
    await user.click(screen.getByRole('button', { name: 'Verify store' }));
    expect(await screen.findByText(/Verified on .*2026.*\./u)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify store' })).not.toBeInTheDocument();
  });

  it('rejects the verification with its reason', async () => {
    const sent = stubPlatformApi({
      PlatformViewer: viewer,
      PlatformStoreReview: () => ({ platformStoreReview: buildReview() }),
      RejectPlatformVerification: () => ({
        rejectPlatformVerification: buildReview({
          status: 'rejected',
          reviewNote: 'Not registered.',
        }),
      }),
    });
    const user = userEvent.setup();
    renderPlatformAt('/stores/store-1/review');
    await user.click(await screen.findByRole('button', { name: 'Reject verification…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject the verification' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Not registered.');
    await user.click(within(dialog).getByRole('button', { name: 'Reject' }));
    expect(await screen.findByText(/Rejected: .*Not registered\./u)).toBeInTheDocument();
    expect(sent.at(-1)).toEqual({
      name: 'RejectPlatformVerification',
      variables: { storeId: 'store-1', reason: 'Not registered.' },
    });
  });

  it('starts a submitted review, and shows finance the review read only', async () => {
    stubPlatformApi({
      PlatformViewer: viewer,
      PlatformStoreReview: () => ({ platformStoreReview: buildReview({ status: 'submitted' }) }),
      StartPlatformReview: () => ({ startPlatformReview: buildReview() }),
    });
    const user = userEvent.setup();
    const { unmount } = renderPlatformAt('/stores/store-1/review');
    // Nothing to decide before the review starts.
    expect(await screen.findByRole('button', { name: 'Start review' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve · Bank letter' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start review' }));
    expect(
      await screen.findByRole('button', { name: 'Approve · Bank letter' }),
    ).toBeInTheDocument();
    unmount();

    vi.unstubAllGlobals();
    stubPlatformApi({
      PlatformViewer: () => ({ platformViewer: { ...OPS_VIEWER, role: 'finance' } }),
      PlatformStoreReview: () => ({ platformStoreReview: buildReview() }),
    });
    renderPlatformAt('/stores/store-1/review');
    expect(
      await screen.findByText('Your role reads only: ops and risk decide.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /View · /u })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verify store' })).not.toBeInTheDocument();
  });

  it('opens a document in a new tab with its five-minute link', async () => {
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    stubPlatformApi({
      PlatformViewer: viewer,
      PlatformStoreReview: () => ({ platformStoreReview: buildReview() }),
      OpenPlatformDocument: () => ({
        openPlatformDocument: {
          url: 'https://media.test/doc?X-Amz-Expires=300',
          fileName: 'x.pdf',
        },
      }),
    });
    const user = userEvent.setup();
    renderPlatformAt('/stores/store-1/review');
    await user.click(await screen.findByRole('button', { name: 'View · Bank letter' }));
    await waitFor(() => {
      expect(tab.location.href).toBe('https://media.test/doc?X-Amz-Expires=300');
    });
    expect(tab.opener).toBeNull();
  });
});

describe('the audit log (138)', () => {
  it('lists actions with their staff, and filters by action', async () => {
    const sent = stubPlatformApi({
      PlatformViewer: viewer,
      PlatformAuditEvents: () => ({
        platformAuditEvents: {
          total: 2,
          pageSize: 25,
          rows: [
            {
              id: 'event-2',
              createdAt: '2026-12-07T10:00:00Z',
              staffName: 'Samer Khoury',
              action: 'verification.documentRejected',
              targetLabel: 'Odeh Retail Group · Odeh Home',
              reason: 'The text is blurry.',
            },
            {
              id: 'event-1',
              createdAt: '2026-12-06T10:00:00Z',
              staffName: null,
              action: 'staff.added',
              targetLabel: 'samer@ops.test',
              reason: null,
            },
          ],
        },
      }),
    });
    const user = userEvent.setup();
    renderPlatformAt('/audit');
    expect(await screen.findByText('Rejected a document')).toBeInTheDocument();
    expect(screen.getByText('The text is blurry.')).toBeInTheDocument();
    expect(screen.getByText('Server command')).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: 'Action' }));
    await user.click(await screen.findByRole('option', { name: 'Verified a store' }));
    await waitFor(() => {
      expect(sent.at(-1)?.variables).toEqual({
        search: null,
        action: 'verification_approved',
        page: 1,
      });
    });
  });
});

describe('empty, missing and paged screens', () => {
  it('pages the merchants, says a missing merchant, an empty log and a failed review', async () => {
    const sent = stubPlatformApi({
      PlatformViewer: viewer,
      PlatformMerchants: (variables) => ({
        platformMerchants: {
          total: 30,
          pageSize: 25,
          rows: [
            {
              id: `account-${String(variables['page'])}`,
              name: `Merchant ${String(variables['page'])}`,
              ownerName: null,
              ownerEmail: null,
              storeCount: 0,
              plans: [],
              countries: [],
              inTrial: false,
              closed: true,
              verificationStatuses: [],
            },
          ],
        },
      }),
      PlatformMerchant: () => ({ platformMerchant: null }),
      PlatformAuditEvents: () => ({ platformAuditEvents: { total: 0, pageSize: 25, rows: [] } }),
      PlatformStoreReview: { error: 'NOT_FOUND' },
    });
    const user = userEvent.setup();
    const first = renderPlatformAt('/merchants');
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: 'Merchant 2' })).toBeInTheDocument();
    expect(sent.at(-1)?.variables).toMatchObject({ page: 2 });
    expect(screen.getAllByText('Closed')).toHaveLength(2);
    first.unmount();

    const second = renderPlatformAt('/merchants/unknown');
    expect(await screen.findByText('This merchant does not exist.')).toBeInTheDocument();
    second.unmount();
    const third = renderPlatformAt('/audit');
    expect(await screen.findByText('No action matches.')).toBeInTheDocument();
    third.unmount();
    renderPlatformAt('/stores/unknown/review');
    expect(await screen.findByText('Something went wrong. Try again.')).toBeInTheDocument();
  });
});
