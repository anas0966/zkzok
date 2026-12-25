// The business verification wizard in jsdom against the fake API
// (docs/tasks/P5-03-business-verification.md, P5-03b): 150 leads into it; step 1 refuses an
// empty field and saves; an owner is added and their identity check shows its code; a
// document uploads; the review holds the submission until nothing is missing and both boxes
// are ticked, then sends it; a sent verification cannot be changed.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog, stubUploads } from './fake-catalog.ts';
import { resetFakeSales } from './fake-sales.ts';
import { buildFakeDocument, fakeVerification, resetFakeVerification } from './fake-verification.ts';
import {
  convertBusinessForm,
  findMissingItemStep,
  listStepDocuments,
} from '../src/verification-wizard.tsx';
import { convertOwnerForm } from '../src/verification-owners.tsx';

const WIZARD = '/s/store-done/verification';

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

describe('the wizard’s rules', () => {
  it('asks for every required business field, the tax number being optional', () => {
    const form = {
      businessType: 'company',
      country: 'JO',
      legalName: ' Urban Threads Trading LLC ',
      registrationNumber: '200145873',
      taxNumber: ' ',
      industry: 'Fashion',
      monthlySales: 'from5kTo25k',
      registeredAddress: 'Rainbow St 12',
      incorporatedOn: '2023-03-14',
    };
    expect(convertBusinessForm(form)).toMatchObject({
      legalName: 'Urban Threads Trading LLC',
      taxNumber: null,
    });
    expect(convertBusinessForm({ ...form, registeredAddress: '' })).toEqual({
      missing: 'registeredAddress',
    });
  });

  it('lists the articles for a company only, and the VAT certificate as an option', () => {
    expect(listStepDocuments('soleProprietor').map((row) => row.kind)).toEqual([
      'commercialRegistration',
      'addressProof',
      'vatCertificate',
    ]);
    expect(listStepDocuments('company').find((row) => row.kind === 'articles')).toEqual({
      kind: 'articles',
      optional: false,
    });
  });

  it('places each missing item in its step', () => {
    expect(
      ['identity', 'documents.articles', 'documents.bankLetter', 'bank'].map(findMissingItemStep),
    ).toEqual(['owners', 'documents', 'bank', 'bank']);
  });

  it('asks for an owner’s name and a whole share', () => {
    const owner = {
      fullName: 'Rana',
      role: 'shareholder',
      ownershipPercent: '40',
      nationality: 'JO',
    } as const;
    expect(convertOwnerForm(owner)).toEqual({ ...owner, ownershipPercent: 40 });
    expect(convertOwnerForm({ ...owner, ownershipPercent: '4.5' })).toEqual({
      missing: 'ownershipPercent',
    });
  });
});

describe('the wizard', () => {
  it('starts from the verification page at the first step not done', async () => {
    renderAdmin('/s/store-done/settings/verification');
    await userEvent.click(await screen.findByRole('link', { name: 'Start verification' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Tell us about your business' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(matchReading('Verify your business · Step 1 of 5')),
    ).toBeInTheDocument();
    // Full screen: no store navigation.
    expect(screen.queryByRole('link', { name: 'Orders' })).toBeNull();
  });

  it('refuses an empty field, then saves the business and goes on to the owners (151)', async () => {
    renderAdmin(`${WIZARD}/business`);
    await userEvent.type(
      await screen.findByLabelText('Legal business name'),
      'Urban Threads Trading LLC',
    );
    await userEvent.type(screen.getByLabelText('Registration number'), '200145873');
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('This field is required.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Date of incorporation'), '2023-03-14');
    await userEvent.type(
      screen.getByLabelText('Registered business address'),
      'Rainbow St 12, Amman',
    );
    await userEvent.type(screen.getByLabelText('Industry'), 'Fashion');
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: matchReading('Who owns Odeh Home?') }),
    ).toBeInTheDocument();
    expect(fakeVerification.record).toMatchObject({
      legalName: 'Urban Threads Trading LLC',
      registeredAddress: 'Rainbow St 12, Amman',
      incorporatedOn: '2023-03-14',
      businessType: 'company',
      country: 'JO',
      taxNumber: null,
    });
  });

  it('adds an owner, refuses a share past 100%, and shows the identity check’s code (152)', async () => {
    fakeVerification.record.owners = [
      {
        id: 'owner-1',
        fullName: 'Ahmad Odeh',
        role: 'director',
        ownershipPercent: 60,
        nationality: 'JO',
        identityStatus: 'verified',
      },
    ];
    renderAdmin(`${WIZARD}/owners`);
    await userEvent.click(await screen.findByRole('button', { name: 'Add an owner' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an owner' });
    await userEvent.type(within(dialog).getByLabelText('Full name as on the ID'), 'Rana Odeh');
    await userEvent.type(within(dialog).getByLabelText('Ownership (%)'), '50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save owner' }));
    expect(
      await within(dialog).findByText(
        'Owners can’t own more than 100% together, and a shareholder owns 25% or more.',
      ),
    ).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('Ownership (%)'));
    await userEvent.type(within(dialog).getByLabelText('Ownership (%)'), '40');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save owner' }));
    expect(await screen.findByText('Rana Odeh')).toBeInTheDocument();
    expect(screen.getByText(matchReading('Ownership adds up to 100%'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Verify ID' }));
    expect(
      await screen.findByRole('img', { name: matchReading('Code for Rana Odeh’s identity check') }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Checking ID')).toBeInTheDocument();
  });

  it('uploads a document (153)', async () => {
    stubUploads();
    renderAdmin(`${WIZARD}/documents`);
    await userEvent.upload(
      await screen.findByLabelText(matchReading('Upload Commercial registration certificate')),
      new File(['%PDF-1.7'], 'cr.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Uploaded', { selector: 'span' })).toBeInTheDocument();
    expect(fakeVerification.confirmed).toEqual(['commercialRegistration']);
  });

  it('holds the submission until nothing is missing and both boxes are ticked (155)', async () => {
    Object.assign(fakeVerification.record, {
      businessType: 'company',
      country: 'JO',
      legalName: 'Urban Threads Trading LLC',
      registrationNumber: '200145873',
      missing: ['bank'],
      hasBankAccount: false,
      documents: ['commercialRegistration', 'addressProof', 'articles', 'bankLetter'].map((kind) =>
        buildFakeDocument(kind),
      ),
    });
    renderAdmin(`${WIZARD}/review`);
    expect(
      await screen.findByText(matchReading('Still missing: Bank account')),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for review' })).toBeDisabled();

    fakeVerification.record.missing = [];
    fakeVerification.record.hasBankAccount = true;
    cleanup();
    renderAdmin(`${WIZARD}/review`);
    const submit = await screen.findByRole('button', { name: 'Submit for review' });
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: matchReading(
          'I confirm this information is correct and I’m authorised to act for Urban Threads Trading LLC',
        ),
      }),
    );
    expect(submit).toBeDisabled();
    await userEvent.click(
      screen.getByRole('checkbox', {
        name: 'I agree to the Payments Terms and the Privacy Notice',
      }),
    );
    await userEvent.click(submit);
    expect(await screen.findByText('We’re reviewing your business')).toBeInTheDocument();
    expect(fakeVerification.record.status).toBe('submitted');
  });

  it('cannot change a sent verification', async () => {
    fakeVerification.record.status = 'inReview';
    renderAdmin(`${WIZARD}/business`);
    expect(
      await screen.findByText('This verification was sent, so it can’t be changed now.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Legal business name')).toBeNull();
  });
});
