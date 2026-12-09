/**
 * A software passkey authenticator for tests: creates ES256 credentials with "none"
 * attestation and signs assertions, producing the same JSON a browser returns, so tests
 * exercise the server's real WebAuthn verification (P1-03).
 * @module testing
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/** Authenticator-data flags: user present, user verified, attested credential data. */
const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_DATA = 0x40;

/** COSE identifiers for an EC2 P-256 key used with ES256. */
const COSE_KEY_TYPE_EC2 = 2;
const COSE_ALG_ES256 = -7;
const COSE_CURVE_P256 = 1;

/** A value the minimal CBOR encoder accepts. */
type CborValue =
  number | string | Uint8Array | readonly CborValue[] | ReadonlyMap<CborValue, CborValue>;

/**
 * Encodes a CBOR head: major type and length or value.
 *
 * @param major - CBOR major type (0–7).
 * @param value - Length or unsigned value.
 * @returns The head bytes.
 */
function encodeCborHead(major: number, value: number): Buffer {
  if (value < 24) return Buffer.from([(major << 5) | value]);
  if (value < 0x100) return Buffer.from([(major << 5) | 24, value]);
  if (value < 0x10000) {
    const head = Buffer.alloc(3);
    head[0] = (major << 5) | 25;
    head.writeUInt16BE(value, 1);
    return head;
  }
  const head = Buffer.alloc(5);
  head[0] = (major << 5) | 26;
  head.writeUInt32BE(value, 1);
  return head;
}

/**
 * Encodes the subset of CBOR WebAuthn needs: integers, byte and text strings, arrays, maps.
 *
 * @param value - The value.
 * @returns The CBOR bytes.
 */
function encodeCbor(value: CborValue): Buffer {
  if (typeof value === 'number') {
    return value >= 0 ? encodeCborHead(0, value) : encodeCborHead(1, -1 - value);
  }
  if (typeof value === 'string') {
    const text = Buffer.from(value, 'utf8');
    return Buffer.concat([encodeCborHead(3, text.length), text]);
  }
  if (value instanceof Uint8Array) return Buffer.concat([encodeCborHead(2, value.length), value]);
  if (Array.isArray(value)) {
    const items = value as readonly CborValue[];
    return Buffer.concat([encodeCborHead(4, items.length), ...items.map(encodeCbor)]);
  }
  const map = value as ReadonlyMap<CborValue, CborValue>;
  const parts = [...map].flatMap(([key, item]) => [encodeCbor(key), encodeCbor(item)]);
  return Buffer.concat([encodeCborHead(5, map.size), ...parts]);
}

/**
 * Hashes with SHA-256.
 *
 * @param input - Bytes or text.
 * @returns The digest.
 */
function hashSha256(input: Uint8Array | string): Buffer {
  return createHash('sha256').update(input).digest();
}

/** One credential the authenticator holds. */
interface StoredCredential {
  readonly id: Buffer;
  readonly privateKey: KeyObject;
  readonly rpId: string;
  /** The account's user handle, returned for username-less sign-in. */
  readonly userHandle: string;
  counter: number;
}

/** What `createSoftwareAuthenticator` needs. */
export interface SoftwareAuthenticatorOptions {
  /** Origin the browser would report, e.g. `http://admin.test`. */
  readonly origin: string;
}

/** Creation options as the server sends them (WebAuthn JSON). */
export interface CredentialCreationOptionsJson {
  readonly challenge: string;
  readonly rp: { readonly id?: string; readonly name: string };
  readonly user: { readonly id: string };
}

/** Request options as the server sends them (WebAuthn JSON). */
export interface CredentialRequestOptionsJson {
  readonly challenge: string;
  readonly rpId?: string;
  readonly allowCredentials?: readonly { readonly id: string }[];
}

/** A software authenticator; see `createSoftwareAuthenticator`. */
export interface SoftwareAuthenticator {
  /**
   * Answers `navigator.credentials.create()`.
   *
   * @param options - Creation options from the server.
   * @returns The registration response JSON.
   */
  createCredential(options: CredentialCreationOptionsJson): Record<string, unknown>;
  /**
   * Answers `navigator.credentials.get()` with the first matching credential.
   *
   * @param options - Request options from the server.
   * @returns The authentication response JSON.
   * @throws Error when no credential matches.
   */
  getAssertion(options: CredentialRequestOptionsJson): Record<string, unknown>;
  /** Ids (base64url) of the credentials it holds. */
  readonly credentialIds: readonly string[];
}

/**
 * Creates a software passkey authenticator: user-verifying, discoverable, ES256, "none"
 * attestation. Each instance is one device.
 *
 * @param options - The origin it reports.
 * @returns The authenticator.
 */
export function createSoftwareAuthenticator({
  origin,
}: SoftwareAuthenticatorOptions): SoftwareAuthenticator {
  const credentials: StoredCredential[] = [];
  const defaultRpId = new URL(origin).hostname;
  return {
    get credentialIds() {
      return credentials.map((credential) => credential.id.toString('base64url'));
    },
    createCredential(options) {
      const rpId = options.rp.id ?? defaultRpId;
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const jwk = publicKey.export({ format: 'jwk' });
      const id = randomBytes(32);
      credentials.push({ id, privateKey, rpId, userHandle: options.user.id, counter: 0 });
      const coseKey = new Map<CborValue, CborValue>([
        [1, COSE_KEY_TYPE_EC2],
        [3, COSE_ALG_ES256],
        [-1, COSE_CURVE_P256],
        [-2, Buffer.from(jwk.x ?? '', 'base64url')],
        [-3, Buffer.from(jwk.y ?? '', 'base64url')],
      ]);
      const idLength = Buffer.alloc(2);
      idLength.writeUInt16BE(id.length);
      const authData = Buffer.concat([
        hashSha256(rpId),
        Buffer.from([FLAG_USER_PRESENT | FLAG_USER_VERIFIED | FLAG_ATTESTED_DATA]),
        Buffer.alloc(4),
        Buffer.alloc(16), // AAGUID: unknown model.
        idLength,
        id,
        encodeCbor(coseKey),
      ]);
      const attestationObject = encodeCbor(
        new Map<CborValue, CborValue>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData],
        ]),
      );
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: 'webauthn.create',
          challenge: options.challenge,
          origin,
          crossOrigin: false,
        }),
      );
      return {
        id: id.toString('base64url'),
        rawId: id.toString('base64url'),
        type: 'public-key',
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attestationObject.toString('base64url'),
          transports: ['internal'],
        },
      };
    },
    getAssertion(options) {
      const rpId = options.rpId ?? defaultRpId;
      const allowed = new Set((options.allowCredentials ?? []).map((item) => item.id));
      const credential = credentials.find(
        (item) =>
          item.rpId === rpId && (allowed.size === 0 || allowed.has(item.id.toString('base64url'))),
      );
      if (!credential) throw new Error('no passkey for this site');
      credential.counter += 1;
      const counter = Buffer.alloc(4);
      counter.writeUInt32BE(credential.counter);
      const authData = Buffer.concat([
        hashSha256(rpId),
        Buffer.from([FLAG_USER_PRESENT | FLAG_USER_VERIFIED]),
        counter,
      ]);
      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: 'webauthn.get',
          challenge: options.challenge,
          origin,
          crossOrigin: false,
        }),
      );
      const signature = sign(
        'sha256',
        Buffer.concat([authData, hashSha256(clientDataJSON)]),
        credential.privateKey,
      );
      return {
        id: credential.id.toString('base64url'),
        rawId: credential.id.toString('base64url'),
        type: 'public-key',
        authenticatorAttachment: 'platform',
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authData.toString('base64url'),
          signature: signature.toString('base64url'),
          userHandle: credential.userHandle,
        },
      };
    },
  };
}
