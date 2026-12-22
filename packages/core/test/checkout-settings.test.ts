// The checkout and payment settings against the real test database
// (docs/tasks/P4-03-sales-settings.md, P4-03b): defaults until a save; the IBAN sealed for
// its store and shown masked; bank transfer only with its details; settings editors only.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import {
  CheckoutError,
  readStoreCheckoutSettings,
  readStorePaymentSettings,
  saveStoreCheckoutSettings,
  saveStorePaymentSettings,
  storePaymentSettings,
} from '../src/modules/checkout/index.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const deps = { database: client, cipher: createLocalFieldCipher(Buffer.alloc(32, 3)) };
const IBAN = 'JO94CBJO0010000000000131000302';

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
  });
});
