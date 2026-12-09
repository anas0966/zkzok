/**
 * The team invitation email (screen 171) in the inviter's language: the stores and the role
 * offered in each, what stays out of reach, and the link to accept.
 * @module team
 */
import { createTranslator, type SupportedLocale } from '@zkzok/i18n';
import { renderEmailDocument, type EmailBlock } from '../mail/index.ts';
import { PERMISSION_AREAS, type PermissionArea, type RoleTemplate } from '../permissions/index.ts';
import ar from './messages/ar.json' with { type: 'json' };
import en from './messages/en.json' with { type: 'json' };

/** Team catalogs; English is the reference. */
export type TeamEmailCatalog = typeof en;

/** Catalogs per language, checked for parity by the tests. */
export const TEAM_EMAIL_CATALOGS: Readonly<Record<SupportedLocale, TeamEmailCatalog>> = { en, ar };

/** A store an invitation offers, and the role there. */
interface InvitedStoreRole {
  readonly storeName: string;
  /** The role's own name (custom roles), used when it has no template. */
  readonly roleName: string;
  readonly roleTemplate: RoleTemplate | null;
}

/** What the invitation email needs. */
export interface TeamInviteEmail {
  readonly accountName: string;
  readonly inviterName: string;
  readonly inviterEmail: string;
  readonly stores: readonly InvitedStoreRole[];
  /** Areas no offered role reaches. */
  readonly excludedAreas: readonly PermissionArea[];
  readonly twoFactorRequired: boolean;
  /** The link that opens screen 55. */
  readonly url: string;
  readonly expiresInDays: number;
}

/** A rendered email, ready for `Mailer.sendMail`. */
export interface RenderedTeamEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * Renders the team invitation in a language.
 *
 * @param email - Account, inviter, stores and roles, and the link.
 * @param locale - The language (the inviter's).
 * @returns Subject, plain text and HTML.
 * @see renderEmailDocument - the shared layout.
 * @see inviteTeamMember - sends it.
 */
export function renderTeamEmail(
  email: TeamInviteEmail,
  locale: SupportedLocale,
): RenderedTeamEmail {
  const t = createTranslator(locale, TEAM_EMAIL_CATALOGS[locale]);
  const names = { account: email.accountName, inviter: email.inviterName };
  const rows = email.stores.map((store) => ({
    label: store.storeName,
    value: store.roleTemplate ? t(`role.${store.roleTemplate}`) : store.roleName,
  }));
  if (email.excludedAreas.length > 0) {
    // Keep the catalog's order so the list reads the same in every email.
    const excluded = PERMISSION_AREAS.filter((area) => email.excludedAreas.includes(area));
    rows.push({
      label: t('email.invite.notIncluded'),
      value: excluded.map((area) => t(`area.${area}`)).join(locale === 'ar' ? '، ' : ', '),
    });
  }
  const blocks: EmailBlock[] = [
    { type: 'paragraph', text: t('email.invite.heading', names) },
    {
      type: 'paragraph',
      text: t('email.invite.intro', {
        inviter: email.inviterName,
        inviterEmail: email.inviterEmail,
      }),
    },
    { type: 'rows', rows },
    ...(email.twoFactorRequired
      ? [{ type: 'paragraph' as const, text: t('email.invite.twoFactor') }]
      : []),
    { type: 'link', label: t('email.invite.action'), url: email.url },
    { type: 'paragraph', text: t('email.invite.expiry', { days: email.expiresInDays }) },
    { type: 'paragraph', text: t('email.footer') },
  ];
  return { subject: t('email.invite.subject', names), ...renderEmailDocument(blocks, locale) };
}
