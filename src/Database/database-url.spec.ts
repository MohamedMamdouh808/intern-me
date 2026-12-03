import { describe, expect, it } from 'vitest';
import { validateDatabaseUrl } from './database-url.js';

function captureError(callback: () => unknown): Error {
  try {
    callback();
  } catch (error) {
    return error as Error;
  }

  throw new Error('Expected validateDatabaseUrl to throw');
}

describe('validateDatabaseUrl', () => {
  it('accepts postgresql and postgres URLs and returns them unchanged', () => {
    const postgresql = 'postgresql://user:secret@localhost:5432/pharmacy_dev';
    const postgres = 'postgres://user:secret@db:5432/app';

    expect(validateDatabaseUrl(postgresql)).toBe(postgresql);
    expect(validateDatabaseUrl(postgres)).toBe(postgres);
  });

  it('trims surrounding whitespace', () => {
    expect(validateDatabaseUrl('  postgresql://u:p@localhost/app  ')).toBe(
      'postgresql://u:p@localhost/app',
    );
  });

  it.each([undefined, '', '   '])(
    'throws when the URL is missing (%j)',
    (value) => {
      expect(() => validateDatabaseUrl(value)).toThrow(
        'DATABASE_URL is not defined',
      );
    },
  );

  it('rejects a malformed URL', () => {
    expect(() => validateDatabaseUrl('not a url')).toThrow(
      'DATABASE_URL is not a valid URL',
    );
  });

  it('rejects a non-postgres protocol', () => {
    expect(() => validateDatabaseUrl('mysql://u:p@localhost:3306/app')).toThrow(
      'must use the postgres:// or postgresql:// protocol',
    );
  });

  it('rejects a URL without a host', () => {
    expect(() => validateDatabaseUrl('postgresql:///app')).toThrow(
      'must include a host',
    );
  });

  it.each([
    'postgresql://u:p@localhost:5432',
    'postgresql://u:p@localhost:5432/',
  ])('rejects a URL without a database name (%s)', (value) => {
    expect(() => validateDatabaseUrl(value)).toThrow(
      'must include a database name',
    );
  });

  it('does not leak the variable name, credentials, or user in errors', () => {
    const secret = 'super-secret-password';
    const badUrls = [
      `mysql://user:${secret}@localhost:3306/app`,
      `postgresql://user:${secret}@localhost:5432`,
      `postgresql://user:${secret}@:5432/app`,
    ];

    for (const value of badUrls) {
      const message = captureError(() =>
        validateDatabaseUrl(value, 'DATABASE_URL_TEST'),
      ).message;

      expect(message).toContain('DATABASE_URL_TEST');
      expect(message).not.toContain(secret);
      expect(message).not.toContain('user');
    }
  });
});
