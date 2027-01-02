/**
 * Public entry of @zkzok/testing.
 * @module testing
 */
export {
  TEST_BROWSERS,
  TEST_COLOR_SCHEMES,
  TEST_LOCALES,
  buildTestMatrixProjects,
  readTestMatrix,
  type TestBrowser,
  type TestColorScheme,
  type TestLocale,
  type TestMatrixCell,
} from './matrix.ts';
export { expectDocumentDirection, expectNoAccessibilityViolations } from './assertions.ts';
export { collectPolicyViolations } from './csp.ts';
export { waitForEmail, type CapturedEmail, type WaitForEmailOptions } from './mailpit.ts';
export {
  TEST_PASSWORD,
  createTestEmail,
  createVerifiedAccount,
  readVerificationCode,
} from './accounts.ts';
export { generateTotpCode, generateUnusedTotpCode, readTotpSecretFromUri } from './totp.ts';
export {
  createSoftwareAuthenticator,
  type CredentialCreationOptionsJson,
  type CredentialRequestOptionsJson,
  type SoftwareAuthenticator,
  type SoftwareAuthenticatorOptions,
} from './webauthn.ts';
export { addVirtualPasskeyAuthenticator } from './virtual-authenticator.ts';
export * from './shop-orders.ts';
