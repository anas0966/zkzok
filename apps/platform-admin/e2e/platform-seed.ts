/**
 * What the platform admin's end-to-end test sets up through the services (P5-04): a staff
 * member added by the server's command, and a merchant whose business verification waits for
 * review.
 * @module platform-admin
 */
import { createSetUpStore } from '@zkzok/core/testing';
import { saveTestVerification } from '@zkzok/core/testing/verification';
import { readFieldCipherConfig } from '@zkzok/core/field-cipher';
import { createS3MediaStorage, readMediaConfig } from '@zkzok/core/media';
import { addPlatformStaff, type PlatformRole } from '@zkzok/core/platform';
import { createSimulatedIdentityVerifier, submitStoreVerification } from '@zkzok/core/verification';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { uploadWithForm } from '@zkzok/testing/images';
import { randomUUID } from 'node:crypto';

/**
 * Makes a person platform staff, as `pnpm platform:staff add` does (the owner's connection).
 *
 * @param email - Their sign-in email.
 * @param role - Their role.
 * @returns Resolves once added.
 * @see addPlatformStaff - the command's service.
 */
export async function addStaffForTest(email: string, role: PlatformRole): Promise<void> {
  const owner = createDatabaseClient(process.env['DATABASE_OWNER_URL'] ?? '', {
    applicationName: 'platform-e2e-owner',
  });
  try {
    await addPlatformStaff(owner, email, role);
  } finally {
    await closeDatabaseClient(owner);
  }
}

/**
 * Creates a merchant with one store whose filled verification was submitted.
 *
 * @returns The store's name and subdomain, to find it in the platform admin.
 */
export async function createSubmittedMerchant(): Promise<{
  readonly storeName: string;
  readonly subdomain: string;
}> {
  const database = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'platform-e2e-seed',
  });
  const owner = randomUUID();
  const subdomain = `kyb-${randomUUID().slice(0, 8)}`;
  const storeName = `KYB ${subdomain}`;
  try {
    const { storeId } = await createSetUpStore(database, owner, { name: storeName, subdomain });
    await saveTestVerification(
      {
        database,
        storage: createS3MediaStorage(readMediaConfig(process.env).storage),
        cipher: readFieldCipherConfig(process.env),
        verifier: createSimulatedIdentityVerifier('http://localhost:4320/api/identity-checks'),
        upload: async (form, bytes) =>
          (await uploadWithForm(form, bytes, 'application/octet-stream')).ok,
      },
      owner,
      storeId,
    );
    await submitStoreVerification(database, owner, storeId);
    return { storeName, subdomain };
  } finally {
    await closeDatabaseClient(database);
  }
}
