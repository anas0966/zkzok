// The adapters' shared HTTP helpers (P5-06): amounts in each currency's decimals, and the
// provider's refusals read as a status and a code without the request.
import { describe, expect, it } from 'vitest';
import {
  ProviderRequestError,
  formatMajorAmount,
  readCredentialProblem,
  readMinorAmount,
  requestProvider,
} from '../src/http.ts';
import { createProviderFake } from './provider-fake.ts';

describe('amounts', () => {
  it('writes and reads two-, three- and zero-decimal currencies', () => {
    expect(formatMajorAmount(52_000, 'JOD')).toBe('52.000');
    expect(formatMajorAmount(5, 'KWD')).toBe('0.005');
    expect(formatMajorAmount(1999, 'USD')).toBe('19.99');
    expect(formatMajorAmount(7, 'EUR')).toBe('0.07');
    expect(formatMajorAmount(500, 'JPY')).toBe('500');
    expect(readMinorAmount('52.000', 'JOD')).toBe(52_000);
    expect(readMinorAmount(52.5, 'JOD')).toBe(52_500);
    expect(readMinorAmount('19.9', 'USD')).toBe(1990);
    expect(readMinorAmount('20', 'USD')).toBe(2000);
    expect(() => readMinorAmount('1e3', 'USD')).toThrow();
  });
});

describe('provider calls', () => {
  it('keeps the request out of its error, and tells refused keys from a provider down', async () => {
    const fake = createProviderFake({
      'GET /refused': () => ({ status: 401, json: { error: { code: 'invalid_api_key' } } }),
      'GET /down': () => null,
      'GET /broken': () => ({ status: 503 }),
    });
    const call = (path: string) =>
      requestProvider(
        fake.fetch,
        {
          method: 'GET',
          url: `https://p.test${path}`,
          headers: { authorization: 'Bearer sk_secret' },
        },
        (answer) => (answer as { error?: { code?: string } } | null)?.error?.code ?? null,
      );
    const refused = await call('/refused').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ProviderRequestError);
    expect(refused).toMatchObject({ status: 401, code: 'invalid_api_key' });
    expect(String(refused)).not.toContain('sk_secret');
    expect(readCredentialProblem(refused)).toBe('invalid');
    expect(readCredentialProblem(await call('/down').catch((error: unknown) => error))).toBe(
      'unreachable',
    );
    expect(readCredentialProblem(await call('/broken').catch((error: unknown) => error))).toBe(
      'unreachable',
    );
  });
});
