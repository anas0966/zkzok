import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ConfigError, loadConfig } from '../src/index.ts';

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.url(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  SECRET_TOKEN: z.string().min(32),
});

describe('loadConfig', () => {
  it('returns typed values with defaults applied', () => {
    const config = loadConfig(schema, {
      DATABASE_URL: 'postgres://app@localhost/db',
      SECRET_TOKEN: 'x'.repeat(32),
    });
    expect(config).toEqual({
      PORT: 3000,
      DATABASE_URL: 'postgres://app@localhost/db',
      LOG_LEVEL: 'info',
      SECRET_TOKEN: 'x'.repeat(32),
    });
  });

  it('reports every invalid variable at once, by name, never with its value', () => {
    const secret = 'short-secret-value';
    let error: unknown;
    try {
      loadConfig(schema, { PORT: 'abc', LOG_LEVEL: 'loud', SECRET_TOKEN: secret });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const { message, variables } = error as ConfigError;
    expect(variables).toEqual(['DATABASE_URL', 'LOG_LEVEL', 'PORT', 'SECRET_TOKEN']);
    for (const name of variables) expect(message).toContain(name);
    expect(message).not.toContain(secret);
    expect(message).not.toContain('loud');
  });
});
