import { describe, it, expect } from '@jest/globals';
import { parseDatabaseUrl } from '../../scripts/lib/parse-database-url';

// All URLs below are invented for these tests; none points to a real database.

function captureError(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error('Expected the call to throw');
}

describe('parseDatabaseUrl', () => {
  it('decodes a password containing encoded @ : / # % and a space', () => {
    const info = parseDatabaseUrl(
      'postgresql://app_user:p%40ss%3Aw%2Frd%23x%25y%20z@db.example.test:6543/app_db'
    );

    expect(info.password).toBe('p@ss:w/rd#x%y z');
  });

  it('keeps a password without special characters unchanged', () => {
    const info = parseDatabaseUrl('postgresql://app_user:plainPassword123@db.example.test/app_db');

    expect(info.password).toBe('plainPassword123');
  });

  it('returns an empty password when the URL has none', () => {
    const info = parseDatabaseUrl('postgresql://app_user@db.example.test/app_db');

    expect(info.password).toBe('');
  });

  it('rejects an invalid percent sequence with an "Invalid database URL format" error that does not contain the password', () => {
    const error = captureError(() =>
      parseDatabaseUrl('postgresql://app_user:bad%zzSecret@db.example.test/app_db')
    );

    expect(error.message).toMatch(/^Invalid database URL format:/);
    expect(error.message).not.toContain('bad%zzSecret');
    expect(error.message).not.toContain('zzSecret');
  });

  it('rejects an unparseable URL with the same error, without the password or the URL in the message', () => {
    const url = 'postgresql://app_user:se#cretValue@db.example.test/app_db';

    const error = captureError(() => parseDatabaseUrl(url));

    expect(error.message).toMatch(/^Invalid database URL format:/);
    expect(error.message).not.toContain('se#cretValue');
    expect(error.message).not.toContain('cretValue');
    expect(error.message).not.toContain(url);
    expect(error.message).not.toContain('db.example.test');
  });

  it('keeps an encoded username unchanged', () => {
    const info = parseDatabaseUrl('postgresql://app%40user:secret@db.example.test/app_db');

    expect(info.username).toBe('app%40user');
  });

  it('reads host, port, database and sslmode as before', () => {
    const explicit = parseDatabaseUrl(
      'postgresql://app_user:secret@db.example.test:6543/my%20db?sslmode=disable'
    );

    expect(explicit.host).toBe('db.example.test');
    expect(explicit.port).toBe('6543');
    expect(explicit.database).toBe('my%20db');
    expect(explicit.username).toBe('app_user');
    expect(explicit.sslMode).toBe('disable');

    const defaults = parseDatabaseUrl('postgresql://app_user:secret@db.example.test/app_db');

    expect(defaults.port).toBe('5432');
    expect(defaults.database).toBe('app_db');
    expect(defaults.sslMode).toBe('require');
  });
});
