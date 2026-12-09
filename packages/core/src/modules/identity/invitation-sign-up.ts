/**
 * Joining a team from an invitation link (screen 55) without the email-code step: the link
 * was sent to the address, so it proves ownership. The address comes from the invitation,
 * never from the request, so this cannot verify an address the caller does not control.
 * @module identity
 */
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { z } from 'zod';

/** The path the API exposes for it. */
export const INVITATION_SIGN_UP_PATH = '/invitation/sign-up';

/**
 * Finds the address a pending invitation was sent to (the team module answers it; identity
 * cannot import team, which depends on it).
 *
 * @param token - The token from the invitation link.
 * @returns The address, or `null` when the token is unknown, used, revoked or expired.
 */
export type ReadInvitedEmail = (token: string) => Promise<string | null>;

/** What the admin sends: the link's token, the person's name, and their new password. */
const INVITATION_SIGN_UP_BODY = z.object({
  token: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(1000),
});

/**
 * A Better Auth plugin adding `POST /invitation/sign-up`: creates the invited person with a
 * verified address and a password (the password policy and leak check apply), then signs
 * them in. The invitation itself is accepted afterwards, signed in, over GraphQL.
 *
 * @param readInvitedEmail - Resolves the token to its address.
 * @returns The plugin.
 * @throws APIError `INVITATION_INVALID` for an unusable token, `USER_EXISTS` when the address
 *   already has an account (the person signs in instead).
 * @see readInvitedEmail - team module.
 */
export function createInvitationSignUpPlugin(readInvitedEmail: ReadInvitedEmail): BetterAuthPlugin {
  return {
    id: 'zkzok-invitation-sign-up',
    endpoints: {
      signUpFromInvitation: createAuthEndpoint(
        INVITATION_SIGN_UP_PATH,
        { method: 'POST', body: INVITATION_SIGN_UP_BODY },
        async (context) => {
          const { token, name, password } = context.body;
          const email = await readInvitedEmail(token);
          if (!email) {
            throw new APIError('BAD_REQUEST', {
              code: 'INVITATION_INVALID',
              message: 'This invitation can no longer be used.',
            });
          }
          if (await context.context.internalAdapter.findUserByEmail(email)) {
            throw new APIError('CONFLICT', {
              code: 'USER_EXISTS',
              message: 'This address already has an account; sign in to accept.',
            });
          }
          const hash = await context.context.password.hash(password);
          const user = await context.context.internalAdapter.createUser(
            { email, name, emailVerified: true },
            { method: 'email-password' },
          );
          await context.context.internalAdapter.linkAccount({
            userId: user.id,
            providerId: 'credential',
            accountId: user.id,
            password: hash,
          });
          const session = await context.context.internalAdapter.createSession(user.id, false);
          await setSessionCookie(context, { session, user });
          return context.json({ userId: user.id });
        },
      ),
    },
  };
}
