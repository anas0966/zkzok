// Sender email authentication's rules (docs/tasks/P4-02-events-notifications.md, P4-02c):
// the domain email is sent from, the records of screen 46's card, and the TXT answers that
// count without the merchant dropping records they already have.
import { describe, expect, it } from 'vitest';
import {
  describeSenderRecords,
  isSenderTextAccepted,
  readSenderDomain,
} from '../src/modules/domains/sender-rules.ts';

const targets = { spfInclude: 'mail.zkzok.test' };

describe('sender records', () => {
  it('sends from the registered domain of the primary address', () => {
    expect(readSenderDomain('www.urbanthreads.com')).toBe('urbanthreads.com');
    expect(readSenderDomain('shop.urbanthreads.com.jo')).toBe('urbanthreads.com.jo');
  });

  it('lists SPF, the provider’s DKIM and DMARC, as the card shows them', () => {
    expect(
      describeSenderRecords(
        'urbanthreads.com',
        [{ label: 'pf._domainkey', value: 'dkim.zkzok.test' }],
        targets,
      ),
    ).toEqual([
      {
        purpose: 'spf',
        type: 'TXT',
        name: 'urbanthreads.com',
        label: '@',
        value: 'v=spf1 include:mail.zkzok.test ~all',
      },
      {
        purpose: 'dkim',
        type: 'CNAME',
        name: 'pf._domainkey.urbanthreads.com',
        label: 'pf._domainkey',
        value: 'dkim.zkzok.test',
      },
      {
        purpose: 'dmarc',
        type: 'TXT',
        name: '_dmarc.urbanthreads.com',
        label: '_dmarc',
        value: 'v=DMARC1; p=none',
      },
    ]);
  });

  it('accepts an SPF record that includes the platform among others, and any DMARC policy', () => {
    const [spf, , dmarc] = describeSenderRecords('a.com', [{ label: 'x', value: 'y' }], targets);
    if (!spf || !dmarc) throw new Error('records missing');
    expect(
      isSenderTextAccepted(
        spf,
        'v=spf1 include:_spf.google.com include:mail.zkzok.test ~all',
        targets,
      ),
    ).toBe(true);
    expect(isSenderTextAccepted(spf, 'v=spf1 include:_spf.google.com ~all', targets)).toBe(false);
    expect(isSenderTextAccepted(spf, 'include:mail.zkzok.test', targets)).toBe(false);
    expect(isSenderTextAccepted(dmarc, 'v=DMARC1; p=quarantine; rua=mailto:d@a.com', targets)).toBe(
      true,
    );
    expect(isSenderTextAccepted(dmarc, 'v=spf1 ~all', targets)).toBe(false);
  });
});
