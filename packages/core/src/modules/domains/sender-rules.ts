/**
 * Pure rules of sender email authentication (P4-02c, screen 46 "توثيق بريد المرسل"): which
 * domain a store's email is sent from, the SPF, DKIM and DMARC records it needs, and which
 * TXT answers count as found.
 * @module domains
 */
import { getDomain } from 'tldts';

/** A DNS record that lets a store's domain send email through the platform. */
export interface SenderRecord {
  readonly purpose: 'spf' | 'dkim' | 'dmarc';
  readonly type: 'TXT' | 'CNAME';
  /** The full name (`_dmarc.urbanthreads.com`). */
  readonly name: string;
  /** The name as DNS panels ask for it (`@`, `_dmarc`, `pf._domainkey`). */
  readonly label: string;
  /** The value to enter. */
  readonly value: string;
}

/** A DKIM record from the email identity provider, under the sender domain. */
export interface DkimRecord {
  /** The name relative to the domain, e.g. `pf._domainkey`. */
  readonly label: string;
  /** The CNAME's target. */
  readonly value: string;
}

/** The platform's sending hosts. */
export interface SenderDnsTargets {
  /** The host SPF includes (`mail.zkzok.com`). */
  readonly spfInclude: string;
}

/** The local part of a store's sender address until the store chooses one (P4-09). */
export const DEFAULT_SENDER_LOCAL_PART = 'hello';

/**
 * Reads the domain a store's email comes from: the registered domain of its primary address
 * (`www.urbanthreads.com` → `urbanthreads.com`).
 *
 * @param primaryHost - The store's primary custom domain.
 * @returns The sender domain.
 */
export function readSenderDomain(primaryHost: string): string {
  return getDomain(primaryHost) ?? primaryHost;
}

/**
 * Describes the records a sender domain needs: SPF at the domain, the provider's DKIM
 * CNAMEs, and DMARC.
 *
 * @param domain - The sender domain.
 * @param dkim - The provider's DKIM records.
 * @param targets - The platform's sending hosts.
 * @returns The records, in the card's order.
 */
export function describeSenderRecords(
  domain: string,
  dkim: readonly DkimRecord[],
  targets: SenderDnsTargets,
): SenderRecord[] {
  return [
    {
      purpose: 'spf',
      type: 'TXT',
      name: domain,
      label: '@',
      value: `v=spf1 include:${targets.spfInclude} ~all`,
    },
    ...dkim.map((record) => ({
      purpose: 'dkim' as const,
      type: 'CNAME' as const,
      name: `${record.label}.${domain}`,
      label: record.label,
      value: record.value,
    })),
    {
      purpose: 'dmarc',
      type: 'TXT',
      name: `_dmarc.${domain}`,
      label: '_dmarc',
      value: 'v=DMARC1; p=none',
    },
  ];
}

/**
 * Tells whether a TXT answer satisfies a sender record without asking the merchant to drop
 * what they have: an SPF record that includes the platform among others, or any DMARC
 * policy.
 *
 * @param record - The SPF or DMARC record expected.
 * @param text - One TXT answer, its chunks joined.
 * @param targets - The platform's sending hosts.
 * @returns Whether it counts as found.
 */
export function isSenderTextAccepted(
  record: SenderRecord,
  text: string,
  targets: SenderDnsTargets,
): boolean {
  const terms = text.trim().toLowerCase().split(/\s+/u);
  if (record.purpose === 'spf')
    return terms[0] === 'v=spf1' && terms.includes(`include:${targets.spfInclude.toLowerCase()}`);
  if (record.purpose === 'dmarc') return /^v=dmarc1\s*(;|$)/u.test(text.trim().toLowerCase());
  return false;
}
