// The business verification page and the payments card in jsdom against the fake API
// (docs/tasks/P5-03-business-verification.md, P5-03b): required with the month's orders
// (150), in review (156), a rejected document replaced (157), verified (158), rejected with
// the reviewer's note; the payments screen (40) says where it stands; view only changes nothing.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog, stubUploads } from './fake-catalog.ts';
import { fakeSales, resetFakeSales } from './fake-sales.ts';
import { buildFakeDocument, fakeVerification, resetFakeVerification } from './fake-verification.ts';
import { listVerificationStepStates } from '../src/verification-page.tsx';

const PAGE = '/s/store-done/settings/verification';

beforeEach(() => {
  resetFakeVerification();
  resetFakeSales();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('listVerificationStepStates', () => {
  it('marks a step done once nothing of it is missing', () => {
    expect(
      listVerificationStepStates(['identity', 'documents.articles', 'bank'], false).map(
        (step) => step.done,
      ),
    ).toEqual([true, false, false, false, false]);
    expect(listVerificationStepStates([], true).every((step) => step.done)).toBe(true);
  });
});

describe('the verification page', () => {
  it('asks for verification with the month’s orders and the five steps (150)', async () => {
    fakeVerification.record.missing = ['owners', 'documents.articles', 'bank'];
    renderAdmin(PAGE);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Verify your business' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Verify your business to turn on payment apps')).toBeInTheDocument();
    expect(await screen.findByText(matchReading('38 / 50'))).toBeInTheDocument();
    expect(screen.getByText('Locked')).toBeInTheDocument();
    expect(screen.getByText('Not added')).toBeInTheDocument();
    const steps = within(screen.getByRole('list'));
    expect(steps.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('Done') as unknown,
      expect.stringContaining('Not started') as unknown,
      expect.stringContaining('Not started') as unknown,
      expect.stringContaining('Not started') as unknown,
      expect.stringContaining('Not started') as unknown,
    ]);
  });

  it('shows a sent verification’s progress (156)', async () => {
    Object.assign(fakeVerification.record, {
      status: 'inReview',
      submittedAt: '2026-12-06T10:42:00.000Z',
      missing: [],
    });
    renderAdmin(PAGE);
    expect(await screen.findByText('We’re reviewing your business')).toBeInTheDocument();
    expect(await screen.findByText('Limit lifts after approval')).toBeInTheDocument();
    expect(screen.getByText('~1 business day')).toBeInTheDocument();
    const current = screen.getByRole('listitem', { current: 'step' });
    expect(current).toHaveTextContent('Manual review');
  });

  it('replaces a rejected document, and the review goes on (157)', async () => {
    stubUploads();
    Object.assign(fakeVerification.record, {
      status: 'actionNeeded',
      missing: [],
      documents: [
        buildFakeDocument('commercialRegistration', 'approved'),
        buildFakeDocument('articles', 'rejected', 'The text is blurry.'),
      ],
    });
    renderAdmin(PAGE);
    expect(await screen.findByText('We need something from you')).toBeInTheDocument();
    expect(screen.getByText(matchReading('Rejected: The text is blurry.'))).toBeInTheDocument();
    expect(screen.getByText('1 item needs your attention')).toBeInTheDocument();
    await userEvent.upload(
      screen.getByLabelText('Replace Articles of association'),
      new File(['%PDF-1.7'], 'articles.pdf', { type: 'application/pdf' }),
    );
    expect(
      await screen.findByText('New copy sent. We’ll continue the review.', { exact: true }),
    ).toBeInTheDocument();
    expect(fakeVerification.confirmed).toEqual(['articles']);
    expect(await screen.findByText('We’re reviewing your business')).toBeInTheDocument();
  });

  it('says which files it takes when a copy is refused', async () => {
    stubUploads();
    fakeVerification.refuseConfirmation = 'INVALID_FILE';
    Object.assign(fakeVerification.record, {
      status: 'actionNeeded',
      documents: [buildFakeDocument('addressProof', 'rejected', 'Cropped.')],
    });
    renderAdmin(PAGE);
    await userEvent.upload(
      await screen.findByLabelText('Replace Proof of business address'),
      new File(['<html>'], 'proof.pdf', { type: 'application/pdf' }),
    );
    expect(
      await screen.findByText('Upload a PDF, JPG or PNG of up to 10 MB.', { exact: true }),
    ).toBeInTheDocument();
  });

  it('lets one who can only view see what to fix without replacing it', async () => {
    fakeCatalog.level = 'view';
    Object.assign(fakeVerification.record, {
      status: 'actionNeeded',
      documents: [buildFakeDocument('articles', 'rejected', 'Blurry.')],
    });
    renderAdmin(PAGE);
    expect(await screen.findByText(matchReading('Rejected: Blurry.'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replace' })).toBeNull();
  });

  it('shows a verified store’s bank account and the payment apps (158)', async () => {
    Object.assign(fakeVerification.record, {
      status: 'verified',
      legalName: 'Urban Threads Trading LLC',
      verifiedAt: '2026-12-07T09:00:00.000Z',
      missing: [],
    });
    fakeSales.payments.bankTransfer = {
      ...fakeSales.payments.bankTransfer,
      bankName: 'Arab Bank PLC',
      accountHolder: 'Urban Threads Trading LLC',
      ibanMasked: '•••• 0302',
    };
    renderAdmin(PAGE);
    expect(await screen.findByText('You’re verified — payment apps are on')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
    expect(screen.getByText('Unlocked')).toBeInTheDocument();
    expect(await screen.findByText(matchReading('Arab Bank PLC · •••• 0302'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse payment apps' })).toHaveAttribute(
      'href',
      '/s/store-done/apps',
    );
  });

  it('gives the reviewer’s reason for a rejected verification', async () => {
    Object.assign(fakeVerification.record, {
      status: 'rejected',
      reviewNote: 'This business type is not allowed.',
    });
    renderAdmin(PAGE);
    expect(await screen.findByText('We couldn’t verify your business')).toBeInTheDocument();
    expect(
      screen.getByText(
        matchReading('Platform’s reviewer explained why: This business type is not allowed.'),
      ),
    ).toBeInTheDocument();
  });
});

describe('the payments screen’s verification card (40)', () => {
  it('says the business is not verified and links to the page', async () => {
    renderAdmin('/s/store-done/settings/payments');
    expect(await screen.findByText('Business verification')).toBeInTheDocument();
    expect(screen.getByText('Not verified')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Verify your business' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Verify your business' }),
    ).toBeInTheDocument();
  });
});
