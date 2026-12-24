/**
 * The shopper's own account in the store (P4-08c; screens 32–35): a one-time code to their
 * email or phone (the owner's decision: email, or WhatsApp then SMS), a session whose token
 * lives only in their cookie, and their own details and addresses. Signing in reaches the
 * customer of that phone or email, or makes one. Every read and change goes through the
 * session's customer, never through ids the shopper sends.
 * @module customers
 */
import { createHash, randomBytes } from 'node:crypto';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  NotificationLimitError,
  NotificationSendError,
  createConfirmationCode,
  hashConfirmationCode,
  isConfirmationCodeMatch,
  maskEmailAddress,
  maskPhoneNumber,
  sendNotification,
  type NotificationChannel,
} from '../notifications/index.ts';
import { CustomerError } from './errors.ts';
import {
  parseCustomerDetails,
  parseCustomerEmail,
  parseCustomerPhone,
  type CustomerDetailsInput,
} from './rules.ts';
import { customerSessions, customerSignInCodes, customers } from './schema.ts';
import {
  applyCustomerAddressDeletion,
  collectOwnCustomer,
  writeCustomerAddress,
  type CustomerAddressWrite,
  type OwnCustomer,
} from './service.ts';

/** How long a sign-in code lives. */
export const SIGN_IN_CODE_MINUTES = 10;

/** How many wrong tries a code takes before it stops working. */
export const SIGN_IN_CODE_ATTEMPTS = 5;

/** How long before another code may be sent to the same contact. */
export const SIGN_IN_RESEND_SECONDS = 60;

/** How many codes a contact may be sent in an hour. */
export const SIGN_IN_SENDS_PER_HOUR = 5;

/** How long a session lasts: kept signed in, or for the browser's session (a day at most). */
export const SESSION_DAYS = { persistent: 30, browser: 1 } as const;

/** A session token: 32 random bytes, base64url. */
const SESSION_TOKEN = /^[\w-]{43}$/u;

/** What the shopper's account needs: the database, the channels, and the code key. */
export interface CustomerAccountDependencies {
  readonly database: DatabaseClient;
  readonly channels: readonly NotificationChannel[];
  readonly codeKey: Buffer;
}

/** A contact the shopper signs in with. */
export type SignInContact =
  | { readonly kind: 'email'; readonly email: string }
  | { readonly kind: 'phone'; readonly phone: string };

/**
 * Reads what the shopper typed as their email or phone.
 *
 * @param text - The email or phone.
 * @returns The contact.
 * @throws CustomerError `VALIDATION` (`contact`).
 */
export function parseSignInContact(text: string): SignInContact {
  try {
    if (text.includes('@')) {
      const email = parseCustomerEmail(text);
      if (email) return { kind: 'email', email };
    } else {
      const phone = parseCustomerPhone(text);
      if (phone) return { kind: 'phone', phone };
    }
  } catch (error) {
    if (!(error instanceof CustomerError)) throw error;
  }
  throw new CustomerError('VALIDATION', 'contact');
}

/**
 * The hash a contact's code is kept under (no email or phone is kept in the clear).
 *
 * @param contact - The contact.
 * @returns SHA-256 in hex.
 */
function hashSignInContact(contact: SignInContact): string {
  const value = contact.kind === 'email' ? contact.email : contact.phone;
  return createHash('sha256').update(`${contact.kind}:${value}`).digest('hex');
}

/**
 * Hashes a session token for keeping.
 *
 * @param token - The token.
 * @returns SHA-256 in hex.
 */
function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** A sent code: where it went (masked) and when another may be asked for. */
export interface SignInCodeSent {
  readonly channel: string;
  readonly recipientMask: string;
  readonly resendAt: Date;
}

/**
 * Sends a sign-in code (screen 32, step 1): by email, or by WhatsApp then SMS. The answer is the
 * same whether or not the store has a customer with that contact.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param input - The email or phone, and the shopper's language.
 * @param input.contact - The email or phone typed.
 * @param input.locale - The language of the message.
 * @returns Where it went and when another may be asked for.
 * @throws CustomerError `VALIDATION` (`contact`), `TOO_SOON`, `LIMIT_REACHED`, `SEND_FAILED`.
 */
export async function sendCustomerSignInCode(
  deps: CustomerAccountDependencies,
  storeId: string,
  input: { readonly contact: string; readonly locale: 'ar' | 'en' },
): Promise<SignInCodeSent> {
  if (!z.uuid().safeParse(storeId).success) throw new CustomerError('NOT_FOUND');
  const contact = parseSignInContact(input.contact);
  const contactHash = hashSignInContact(contact);
  return runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [current] = await tx
      .select()
      .from(customerSignInCodes)
      .where(
        and(
          eq(customerSignInCodes.storeId, storeId),
          eq(customerSignInCodes.contactHash, contactHash),
        ),
      )
      .for('update');
    const now = new Date();
    if (current && now.getTime() - current.sentAt.getTime() < SIGN_IN_RESEND_SECONDS * 1000) {
      throw new CustomerError('TOO_SOON');
    }
    const code = createConfirmationCode();
    const ar = input.locale === 'ar';
    const text = ar ? `رمز الدخول إلى حسابك: ${code}` : `Your sign-in code: ${code}`;
    let result;
    try {
      result = await sendNotification(
        { client: deps.database, channels: deps.channels },
        {
          storeId,
          purpose: 'customerSignIn',
          recipient: contact.kind === 'email' ? { email: contact.email } : { phone: contact.phone },
          channels: contact.kind === 'email' ? ['email'] : ['whatsapp', 'sms'],
          message: {
            locale: input.locale,
            text,
            subject: ar ? 'رمز الدخول' : 'Your sign-in code',
            whatsappTemplate: { name: 'sign_in_code', language: input.locale, code },
          },
          limit: { count: SIGN_IN_SENDS_PER_HOUR, minutes: 60 },
        },
      );
    } catch (error) {
      if (error instanceof NotificationLimitError) throw new CustomerError('LIMIT_REACHED');
      if (error instanceof NotificationSendError) throw new CustomerError('SEND_FAILED');
      throw error;
    }
    const values = {
      codeHash: hashConfirmationCode(deps.codeKey, `sign-in:${storeId}:${contactHash}`, code),
      attempts: 0,
      sentAt: now,
      expiresAt: new Date(now.getTime() + SIGN_IN_CODE_MINUTES * 60_000),
    };
    await tx
      .insert(customerSignInCodes)
      .values({ storeId, contactHash, ...values })
      .onConflictDoUpdate({
        target: [customerSignInCodes.storeId, customerSignInCodes.contactHash],
        set: values,
      });
    return {
      channel: result.channel,
      recipientMask:
        contact.kind === 'email' ? maskEmailAddress(contact.email) : maskPhoneNumber(contact.phone),
      resendAt: new Date(now.getTime() + SIGN_IN_RESEND_SECONDS * 1000),
    };
  });
}

/**
 * Finds the customer of a contact, or makes one: the customer of the phone; for an email, the
 * one with it who ordered last (or joined first).
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param contact - The contact signed in with.
 * @returns The customer's id.
 */
async function findOrCreateSignInCustomer(
  tx: TenantTransaction,
  storeId: string,
  contact: SignInContact,
): Promise<string> {
  const [found] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(
      and(
        eq(customers.storeId, storeId),
        contact.kind === 'email'
          ? eq(customers.email, contact.email)
          : eq(customers.phone, contact.phone),
      ),
    )
    .orderBy(sql`${customers.lastOrderAt} desc nulls last`, asc(customers.createdAt))
    .limit(1);
  if (found) return found.id;
  const [created] = await tx
    .insert(customers)
    .values({
      storeId,
      firstName: '',
      ...(contact.kind === 'email' ? { email: contact.email } : { phone: contact.phone }),
    })
    .onConflictDoNothing()
    .returning({ id: customers.id });
  if (created) return created.id;
  // A phone's customer made at the same moment.
  return findOrCreateSignInCustomer(tx, storeId, contact);
}

/** A new session: its token for the shopper's cookie, and how long it lasts. */
export interface CustomerSessionStarted {
  readonly token: string;
  readonly expiresAt: Date;
  readonly persistent: boolean;
}

/**
 * Signs a shopper in with their code (screen 32, step 2): the code is used once; a wrong one
 * counts against its tries. The session is kept by its hash only.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param input - The email or phone, the code, and whether to stay signed in.
 * @param input.contact - The email or phone typed.
 * @param input.code - The code typed (Arabic digits accepted).
 * @param input.remember - "Keep me signed in on this device".
 * @returns The session.
 * @throws CustomerError `VALIDATION` (`contact`), `CODE_INVALID`, `CODE_EXPIRED`, `CODE_LOCKED`.
 */
export async function confirmCustomerSignIn(
  deps: CustomerAccountDependencies,
  storeId: string,
  input: { readonly contact: string; readonly code: string; readonly remember: boolean },
): Promise<CustomerSessionStarted> {
  if (!z.uuid().safeParse(storeId).success) throw new CustomerError('NOT_FOUND');
  const contact = parseSignInContact(input.contact);
  const contactHash = hashSignInContact(contact);
  const outcome = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const where = and(
      eq(customerSignInCodes.storeId, storeId),
      eq(customerSignInCodes.contactHash, contactHash),
    );
    const [kept] = await tx.select().from(customerSignInCodes).where(where).for('update');
    if (!kept) return 'CODE_INVALID' as const;
    if (kept.expiresAt.getTime() <= Date.now()) return 'CODE_EXPIRED' as const;
    if (kept.attempts >= SIGN_IN_CODE_ATTEMPTS) return 'CODE_LOCKED' as const;
    const subject = `sign-in:${storeId}:${contactHash}`;
    if (!isConfirmationCodeMatch(deps.codeKey, subject, input.code, kept.codeHash)) {
      // The wrong try is kept: the refusal is thrown once the transaction is done.
      await tx
        .update(customerSignInCodes)
        .set({ attempts: kept.attempts + 1 })
        .where(where);
      return 'CODE_INVALID' as const;
    }
    await tx.delete(customerSignInCodes).where(where);
    const customerId = await findOrCreateSignInCustomer(tx, storeId, contact);
    const token = randomBytes(32).toString('base64url');
    const days = input.remember ? SESSION_DAYS.persistent : SESSION_DAYS.browser;
    const expiresAt = new Date(Date.now() + days * 86_400_000);
    await tx.insert(customerSessions).values({
      tokenHash: hashSessionToken(token),
      customerId,
      storeId,
      persistent: input.remember,
      expiresAt,
    });
    return { token, expiresAt, persistent: input.remember };
  });
  if (typeof outcome === 'string') throw new CustomerError(outcome);
  return outcome;
}

/**
 * Reads the customer of a session token, if it is the store's and still alive.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The token from the shopper's cookie.
 * @returns The customer's id, or `null`.
 */
export async function readCustomerSession(
  client: DatabaseClient,
  storeId: string,
  token: string,
): Promise<string | null> {
  if (!SESSION_TOKEN.test(token) || !z.uuid().safeParse(storeId).success) return null;
  const [session] = await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .select({ customerId: customerSessions.customerId })
      .from(customerSessions)
      .where(
        and(
          eq(customerSessions.tokenHash, hashSessionToken(token)),
          gt(customerSessions.expiresAt, new Date()),
        ),
      ),
  );
  return session?.customerId ?? null;
}

/**
 * Revokes a session (signing out).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The token from the shopper's cookie.
 * @returns Resolves once ended (also for an unknown token).
 */
export async function revokeCustomerSession(
  client: DatabaseClient,
  storeId: string,
  token: string,
): Promise<void> {
  if (!SESSION_TOKEN.test(token) || !z.uuid().safeParse(storeId).success) return;
  await runInTenantContext(client, { storeId }, (tx) =>
    tx.delete(customerSessions).where(eq(customerSessions.tokenHash, hashSessionToken(token))),
  );
}

/**
 * Runs a read or change of the session's customer, the customer locked, and reads them after.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The session token.
 * @param change - The change, if any, given the transaction and the customer's id.
 * @returns The customer.
 * @throws CustomerError `FORBIDDEN` for no live session; what the change throws.
 */
async function runOwnCustomerChange(
  client: DatabaseClient,
  storeId: string,
  token: string,
  change?: (tx: TenantTransaction, customerId: string) => Promise<void>,
): Promise<OwnCustomer> {
  const customerId = await readCustomerSession(client, storeId, token);
  if (!customerId) throw new CustomerError('FORBIDDEN');
  return runInTenantContext(client, { storeId }, async (tx) => {
    if (change) {
      await tx
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.id, customerId))
        .for('update');
      await change(tx, customerId);
    }
    return collectOwnCustomer(tx, customerId);
  });
}

/**
 * Reads the signed-in shopper as a customer (screens 33, 35).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The session token.
 * @returns The customer with their addresses (their notes are the team's, left out).
 * @throws CustomerError `FORBIDDEN` for no live session.
 */
export async function readOwnCustomer(
  client: DatabaseClient,
  storeId: string,
  token: string,
): Promise<OwnCustomer> {
  return await runOwnCustomerChange(client, storeId, token);
}

/**
 * Saves one of the signed-in shopper's addresses (screen 35).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The session token.
 * @param addressId - The address to change, or `null` to add one.
 * @param input - The label, the address, and whether it is the default.
 * @returns The customer.
 * @throws CustomerError `FORBIDDEN`, `NOT_FOUND` (an address not theirs), `VALIDATION`.
 * @see writeCustomerAddress - the write, shared with the admin.
 */
export async function saveOwnCustomerAddress(
  client: DatabaseClient,
  storeId: string,
  token: string,
  addressId: string | null,
  input: CustomerAddressWrite,
): Promise<OwnCustomer> {
  if (addressId !== null && !z.uuid().safeParse(addressId).success) {
    throw new CustomerError('NOT_FOUND');
  }
  return await runOwnCustomerChange(client, storeId, token, (tx, customerId) =>
    writeCustomerAddress(tx, storeId, customerId, addressId, input),
  );
}

/**
 * Deletes one of the signed-in shopper's addresses (screen 35).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The session token.
 * @param addressId - The address.
 * @returns The customer.
 * @throws CustomerError `FORBIDDEN`, `NOT_FOUND` (an address not theirs).
 * @see applyCustomerAddressDeletion - the delete, shared with the admin.
 */
export async function deleteOwnCustomerAddress(
  client: DatabaseClient,
  storeId: string,
  token: string,
  addressId: string,
): Promise<OwnCustomer> {
  return await runOwnCustomerChange(client, storeId, token, (tx, customerId) =>
    applyCustomerAddressDeletion(tx, customerId, addressId),
  );
}

/**
 * Saves the signed-in shopper's name, language and marketing consent (screen 35); their phone
 * and email stay as they signed in with.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param token - The session token.
 * @param input - The name, the language and the consent.
 * @returns The customer.
 * @throws CustomerError `FORBIDDEN`, `VALIDATION` naming the field.
 * @see parseCustomerDetails - the same checks as the admin's.
 */
export async function saveOwnCustomerDetails(
  client: DatabaseClient,
  storeId: string,
  token: string,
  input: Pick<CustomerDetailsInput, 'firstName' | 'lastName' | 'locale' | 'marketingConsent'>,
): Promise<OwnCustomer> {
  return await runOwnCustomerChange(client, storeId, token, async (tx, customerId) => {
    const [current] = await tx
      .select({ phone: customers.phone, email: customers.email })
      .from(customers)
      .where(eq(customers.id, customerId));
    const details = parseCustomerDetails({
      ...input,
      phone: current?.phone ?? null,
      email: current?.email ?? null,
    });
    await tx
      .update(customers)
      .set({ ...details, updatedAt: new Date() })
      .where(eq(customers.id, customerId));
  });
}
