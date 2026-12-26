/**
 * A virtual passkey authenticator for end-to-end tests (P1-03, P5-04): Chromium's DevTools
 * protocol only; other engines have none.
 * @module testing
 */
import type { Page } from '@playwright/test';

/**
 * Adds a platform authenticator to the page, like Touch ID: it verifies the user and keeps
 * discoverable keys, and answers without a prompt.
 *
 * @param page - The test page (Chromium).
 * @returns Resolves once the authenticator is in place.
 */
export async function addVirtualPasskeyAuthenticator(page: Page): Promise<void> {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('WebAuthn.enable');
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}
