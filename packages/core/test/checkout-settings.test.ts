// The checkout, payment and tax settings against the real test database
// (docs/tasks/P4-03-sales-settings.md, P4-03b and P4-03d): defaults until a save; the IBAN
// sealed for its store and shown masked; bank transfer only with its details; one tax region
// per country with its status; settings editors only.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import {
  CheckoutError,
  deleteStoreTaxRegion,
  listStoreTaxRegions,
  readShopperCheckoutSettings,
  readShopperPaymentSettings,
  readShopperTaxes,
  readStoreCheckoutSettings,
  readStorePaymentSettings,
  readStoreTaxSettings,
  saveStoreCheckoutSettings,
  saveStorePaymentSettings,
  saveStoreTaxRegion,
  saveStoreTaxSettings,
  storePaymentSettings,
} from '../src/modules/checkout/index.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const deps = { database: client, cipher: createLocalFieldCipher(Buffer.alloc(32, 3)) };
const IBAN = 'JO94CBJO0010000000000131000302';
const JORDAN = {
  country: 'JO',
  taxName: 'GST',
  rateBasisPoints: 1600,
  registrationNumber: 'JO 1234 5678',
};

/**
 * Runs a call and returns the refusal's code and field.
 *
 * @param work - The call.
 * @returns The code and field.
 */
async function catchCheckoutError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CheckoutError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a CheckoutError');
}

describe('payment settings', () => {
  it('starts with nothing on, and seals the IBAN for its store', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await readStorePaymentSettings(client, owner, storeId)).toEqual({
      codEnabled: false,
      bankTransfer: {
        enabled: false,
        bankName: null,
        accountHolder: null,
        ibanMasked: null,
        cliqAlias: null,
        cancelAfterDays: 3,
      },
    });
    const saved = await saveStorePaymentSettings(deps, owner, storeId, {
      codEnabled: true,
      bankTransfer: {
        enabled: true,
        bankName: 'Arab Bank',
        accountHolder: 'Urban Threads LLC',
        iban: 'JO94 CBJO 0010 0000 0000 0131 0003 02',
        cancelAfterDays: 5,
      },
    });
    expect(saved).toMatchObject({
      codEnabled: true,
      bankTransfer: { enabled: true, ibanMasked: '•••• 0302', cancelAfterDays: 5 },
    });
    const [row] = await runInTenantContext(client, { storeId }, (tx) =>
      tx.select().from(storePaymentSettings),
    );
    expect(row?.ibanSealed).not.toContain('0302');
    await expect(
      deps.cipher.decrypt(row?.ibanSealed ?? '', `${storeId}:bank-transfer-iban`),
    ).resolves.toBe(IBAN);
    await expect(
      deps.cipher.decrypt(row?.ibanSealed ?? '', `${randomUUID()}:bank-transfer-iban`),
    ).rejects.toThrow();
    // A save without the IBAN keeps it.
    const kept = await saveStorePaymentSettings(deps, owner, storeId, {
      bankTransfer: { bankName: 'Housing Bank' },
    });
    expect(kept.bankTransfer).toMatchObject({ bankName: 'Housing Bank', ibanMasked: '•••• 0302' });
  });

  it('turns bank transfer on only with a bank, a holder, and an IBAN or a CliQ alias', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(
      await catchCheckoutError(
        saveStorePaymentSettings(deps, owner, storeId, { bankTransfer: { enabled: true } }),
      ),
    ).toEqual(['VALIDATION', 'bankTransfer.bankName']);
    expect(
      await catchCheckoutError(
        saveStorePaymentSettings(deps, owner, storeId, {
          bankTransfer: { enabled: true, bankName: 'Arab Bank', accountHolder: 'Rana' },
        }),
      ),
    ).toEqual(['VALIDATION', 'bankTransfer.iban']);
    const withAlias = await saveStorePaymentSettings(deps, owner, storeId, {
      bankTransfer: {
        enabled: true,
        bankName: 'Arab Bank',
        accountHolder: 'Rana',
        cliqAlias: 'rana.shop',
      },
    });
    expect(withAlias.bankTransfer).toMatchObject({
      enabled: true,
      cliqAlias: 'RANA.SHOP',
      ibanMasked: null,
    });
    // Removing the last way to pay turns it off.
    expect(
      await catchCheckoutError(
        saveStorePaymentSettings(deps, owner, storeId, { bankTransfer: { cliqAlias: null } }),
      ),
    ).toEqual(['VALIDATION', 'bankTransfer.iban']);
  });

  it('lets settings viewers read, editors change, nobody change an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect((await readStorePaymentSettings(client, manager, storeId)).codEnabled).toBe(false);
    expect(
      await catchCheckoutError(
        saveStorePaymentSettings(deps, manager, storeId, { codEnabled: true }),
      ),
    ).toEqual(['FORBIDDEN', undefined]);
    const other = await createCatalogStore();
    expect(
      await catchCheckoutError(readStorePaymentSettings(client, other.owner, storeId)),
    ).toEqual(['NOT_FOUND', undefined]);
    await archiveStore(client, owner, storeId);
    expect(
      await catchCheckoutError(
        saveStorePaymentSettings(deps, owner, storeId, { codEnabled: true }),
      ),
    ).toEqual(['ARCHIVED', undefined]);
  });
});

describe('checkout settings', () => {
  it('starts from the screen’s defaults and keeps what a save leaves out', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await readStoreCheckoutSettings(client, owner, storeId)).toEqual({
      customerAccounts: 'optional',
      contactMethod: 'phoneOrEmail',
      companyField: 'hidden',
      postalCodeField: 'optional',
      orderNotes: true,
      codConfirmation: true,
      codConfirmationHours: 24,
    });
    await saveStoreCheckoutSettings(client, owner, storeId, {
      contactMethod: 'phone',
      companyField: 'optional',
    });
    expect(
      await saveStoreCheckoutSettings(client, owner, storeId, { orderNotes: false }),
    ).toMatchObject({
      contactMethod: 'phone',
      companyField: 'optional',
      orderNotes: false,
    });
    expect(
      await catchCheckoutError(
        saveStoreCheckoutSettings(client, owner, storeId, { codConfirmationHours: 0 }),
      ),
    ).toEqual(['VALIDATION', 'codConfirmationHours']);
    // The cart and the checkout read the same settings without a person.
    expect(await readShopperCheckoutSettings(client, storeId)).toMatchObject({
      contactMethod: 'phone',
      orderNotes: false,
    });
  });
});

describe('the checkout’s own reads (P4-05)', () => {
  it('opens the IBAN only when asked, and reads the taxes without a person', async () => {
    const { owner, storeId } = await createCatalogStore();
    await saveStorePaymentSettings(deps, owner, storeId, {
      codEnabled: true,
      bankTransfer: { enabled: true, bankName: 'Arab Bank', accountHolder: 'UT', iban: IBAN },
    });
    expect(await readShopperPaymentSettings(deps, storeId)).toMatchObject({
      codEnabled: true,
      iban: null,
      bankTransfer: { ibanMasked: '•••• 0302' },
    });
    expect((await readShopperPaymentSettings(deps, storeId, true)).iban).toBe(IBAN);
    await saveStoreTaxRegion(client, owner, storeId, null, JORDAN);
    const taxes = await readShopperTaxes(client, storeId);
    expect(taxes.regions.map((region) => [region.country, region.status])).toEqual([
      ['JO', 'collecting'],
    ]);
    expect(taxes.settings).toEqual({ pricesIncludeTax: true, chargeTaxOnShipping: true });
  });
});

describe('tax regions', () => {
  it('adds, lists and changes regions, one per country', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await listStoreTaxRegions(client, owner, storeId)).toEqual([]);
    const jordan = await saveStoreTaxRegion(client, owner, storeId, null, JORDAN);
    expect(jordan).toMatchObject({ ...JORDAN, status: 'collecting' });
    await saveStoreTaxRegion(client, owner, storeId, null, {
      country: 'SA',
      taxName: 'VAT',
      rateBasisPoints: 1500,
    });
    expect(
      await catchCheckoutError(saveStoreTaxRegion(client, owner, storeId, null, JORDAN)),
    ).toEqual(['VALIDATION', 'country']);
    const changed = await saveStoreTaxRegion(client, owner, storeId, jordan.id, {
      ...JORDAN,
      registrationNumber: null,
    });
    expect(changed).toMatchObject({ id: jordan.id, status: 'needsRegistration' });
    const regions = await listStoreTaxRegions(client, owner, storeId);
    expect(regions.map((region) => [region.country, region.status])).toEqual([
      ['JO', 'needsRegistration'],
      ['SA', 'needsRegistration'],
    ]);
    expect((await deleteStoreTaxRegion(client, owner, storeId, jordan.id)).country).toBe('JO');
    expect(await listStoreTaxRegions(client, owner, storeId)).toHaveLength(1);
    expect(
      await catchCheckoutError(deleteStoreTaxRegion(client, owner, storeId, jordan.id)),
    ).toEqual(['NOT_FOUND', undefined]);
  });

  it('keeps the calculation settings, defaulting to tax-inclusive prices', async () => {
    const { owner, storeId } = await createCatalogStore();
    expect(await readStoreTaxSettings(client, owner, storeId)).toEqual({
      pricesIncludeTax: true,
      chargeTaxOnShipping: true,
    });
    expect(
      await saveStoreTaxSettings(client, owner, storeId, { chargeTaxOnShipping: false }),
    ).toEqual({ pricesIncludeTax: true, chargeTaxOnShipping: false });
  });

  it('lets settings viewers read, editors change, nobody change an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const region = await saveStoreTaxRegion(client, owner, storeId, null, JORDAN);
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect(await listStoreTaxRegions(client, manager, storeId)).toHaveLength(1);
    expect(
      await catchCheckoutError(
        saveStoreTaxSettings(client, manager, storeId, { pricesIncludeTax: false }),
      ),
    ).toEqual(['FORBIDDEN', undefined]);
    const other = await createCatalogStore();
    expect(
      await catchCheckoutError(deleteStoreTaxRegion(client, other.owner, other.storeId, region.id)),
    ).toEqual(['NOT_FOUND', undefined]);
    await archiveStore(client, owner, storeId);
    expect(
      await catchCheckoutError(saveStoreTaxRegion(client, owner, storeId, region.id, JORDAN)),
    ).toEqual(['ARCHIVED', undefined]);
  });
});
