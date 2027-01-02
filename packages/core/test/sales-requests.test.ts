// Sales requests from the platform site (P5-13): the form's fields are checked, the request
// is kept through the owner's function only (the app role cannot read the table), the sales
// team's email carries the sender's words as text, and a failed email is counted without
// losing the request.
import { closeDatabaseClient, createDatabaseClient, readDatabaseConfig } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import type { Mailer, OutgoingEmail } from '../src/modules/mail/index.ts';
import {
  parseSalesRequest,
  renderSalesRequestEmail,
  salesRequests,
  submitSalesRequest,
  type SalesRequest,
} from '../src/modules/platform/index.ts';
import { client } from './store-harness.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const ownerClient = createDatabaseClient(config.DATABASE_OWNER_URL, {
  applicationName: 'sales-requests-test-owner',
});
afterAll(async () => {
  await closeDatabaseClient(ownerClient);
});

const CONTACT = {
  kind: 'contact',
  locale: 'en',
  name: ' Lina Haddad ',
  email: 'lina@oliveandco.example',
  phone: '+962 79 000 0000',
  topic: 'migration',
  monthlySales: 'from10k',
  message: 'We sell on Instagram and want a Saudi store.',
};

/**
 * Builds a mailer that keeps what it sends, or refuses.
 *
 * @param refuse - Whether every send fails.
 * @returns The mailer and the emails it took.
 */
function buildMailer(refuse = false): { mailer: Mailer; sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = [];
  return {
    sent,
    mailer: {
      sendMail: (email) => {
        if (refuse) return Promise.reject(new Error('SMTP down'));
        sent.push(email);
        return Promise.resolve();
      },
      close: () => undefined,
    },
  };
}

/**
 * Reads a request as the owner sees it.
 *
 * @param id - The request.
 * @returns Its row.
 */
async function readRequest(id: string) {
  const [row] = await ownerClient.db.select().from(salesRequests).where(eq(salesRequests.id, id));
  return row;
}

describe('the sales form', () => {
  it('reads a contact and an enterprise request, the reply in the page language or Arabic', () => {
    expect(parseSalesRequest(CONTACT)).toEqual({
      request: {
        kind: 'contact',
        name: 'Lina Haddad',
        email: 'lina@oliveandco.example',
        phone: '+962 79 000 0000',
        company: null,
        topic: 'migration',
        monthlySales: 'from10k',
        stores: null,
        market: null,
        message: 'We sell on Instagram and want a Saudi store.',
        replyLanguage: 'en',
      },
    });
    const enterprise = parseSalesRequest({
      kind: 'enterprise',
      locale: 'en',
      name: 'Ahmad Odeh',
      email: 'ahmad@odeh.example',
      company: 'Odeh Retail Group',
      phone: '',
      stores: '21-50',
      market: 'sa',
      replyArabic: 'on',
    });
    expect(enterprise).toMatchObject({
      request: { phone: null, stores: '21-50', market: 'sa', replyLanguage: 'ar' },
    });
  });

  it('names the first wrong field', () => {
    expect(parseSalesRequest({ ...CONTACT, email: 'not-an-email' })).toEqual({ invalid: 'email' });
    expect(parseSalesRequest({ ...CONTACT, phone: 'call me' })).toEqual({ invalid: 'phone' });
    expect(parseSalesRequest({ ...CONTACT, topic: 'lottery' })).toEqual({ invalid: 'topic' });
    expect(parseSalesRequest({ ...CONTACT, name: '   ' })).toEqual({ invalid: 'name' });
    expect(parseSalesRequest({ ...CONTACT, message: 'x'.repeat(2001) })).toEqual({
      invalid: 'message',
    });
    expect(parseSalesRequest({ ...CONTACT, kind: 'partner' })).toEqual({ invalid: 'kind' });
  });

  it('writes the email with the sender’s words as text, never HTML', () => {
    const parsed = parseSalesRequest({
      ...CONTACT,
      name: '<b>Lina</b>',
      message: '<script>x</script>',
    });
    const request = (parsed as { request: SalesRequest }).request;
    const email = renderSalesRequestEmail(request, 'en');
    expect(email.subject).toContain('<b>Lina</b>');
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.text).toContain('Moving from another platform');
    expect(renderSalesRequestEmail(request, 'ar').text).toContain('الانتقال من منصة أخرى');
  });
});

describe('a sales request', () => {
  const request = (parseSalesRequest(CONTACT) as { request: SalesRequest }).request;

  it('is kept and emailed to the sales team, replies going to the sender', async () => {
    const { mailer, sent } = buildMailer();
    const result = await submitSalesRequest(
      { database: client, mailer, salesEmail: 'sales@zkzok.test' },
      request,
    );
    expect(result.emailed).toBe(true);
    expect(sent[0]).toMatchObject({ to: 'sales@zkzok.test', replyTo: 'lina@oliveandco.example' });
    const row = await readRequest(result.id);
    expect(row).toMatchObject({ name: 'Lina Haddad', topic: 'migration', emailFailures: 0 });
    expect(row?.emailedAt).toBeInstanceOf(Date);
    // The app role reaches the table through the functions only.
    expect(
      await client.db.select().from(salesRequests).where(eq(salesRequests.id, result.id)),
    ).toEqual([]);
  });

  it('is kept when the email fails, with the failure counted', async () => {
    const { mailer } = buildMailer(true);
    const result = await submitSalesRequest(
      { database: client, mailer, salesEmail: 'sales@zkzok.test' },
      request,
    );
    expect(result.emailed).toBe(false);
    const row = await readRequest(result.id);
    expect(row).toMatchObject({ emailedAt: null, emailFailures: 1 });
  });
});
