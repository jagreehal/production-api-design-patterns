import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DATABASE_URL, DEVELOPMENT_JWT_SECRET, loadConfig } from './config.ts';
import type { ConfigDeps } from './config.ts';

const SECRET = 'a-production-secret-of-at-least-32-chars'; // ner-scan-ignore: test fixture
const POSTGRES = 'postgres://catalogue@db.internal:5432/course_catalogue';

/** Secrets Manager, as a map from reference to value. */
const secretsManager = (secrets: Record<string, string>): ConfigDeps => ({
  references: {
    'aws-sm': {
      resolve: (reference) => {
        const value = secrets[reference];

        if (value === undefined) {
          throw new Error(`no secret ${reference}`);
        }

        return value;
      },
    },
  },
});

const noSecrets = secretsManager({});

describe('loadConfig', () => {
  it('runs on a laptop with nothing set but NODE_ENV', async () => {
    const config = await loadConfig({ NODE_ENV: 'development' }, noSecrets);

    expect(config).toMatchObject({
      environment: 'development',
      databaseUrl: DEFAULT_DATABASE_URL,
      tokenKeys: { secret: DEVELOPMENT_JWT_SECRET },
    });
  });

  it('treats an unset NODE_ENV as production, which refuses to start without its settings', async () => {
    await expect(loadConfig({ JWT_SECRET: SECRET }, noSecrets)).rejects.toThrow(
      'production needs DATABASE_URL',
    );
    await expect(loadConfig({ DATABASE_URL: POSTGRES }, noSecrets)).rejects.toThrow(
      'production needs JWT_SECRET',
    );
  });

  it('resolves production secrets from aws-sm:// references, never taking the reference as the value', async () => {
    // Arrange
    const deps = secretsManager({
      'aws-sm://course-catalogue-api/jwt-secret': SECRET,
      'aws-sm://course-catalogue-api/database-url': POSTGRES,
    });

    // Act
    const config = await loadConfig(
      {
        JWT_SECRET: 'aws-sm://course-catalogue-api/jwt-secret',
        DATABASE_URL: 'aws-sm://course-catalogue-api/database-url',
      },
      deps,
    );

    // Assert
    expect(config).toMatchObject({
      environment: 'production',
      databaseUrl: POSTGRES,
      tokenKeys: { secret: SECRET },
    });
  });

  it('refuses PGlite in production, and any URL that is neither', async () => {
    await expect(
      loadConfig({ JWT_SECRET: SECRET, DATABASE_URL: 'pglite:memory' }, noSecrets),
    ).rejects.toThrow('production needs DATABASE_URL');
    await expect(
      loadConfig({ NODE_ENV: 'development', DATABASE_URL: 'mysql://localhost/db' }, noSecrets),
    ).rejects.toThrow('postgres:// or pglite:');
  });

  it('fails when a referenced secret cannot be fetched', async () => {
    await expect(
      loadConfig({ NODE_ENV: 'development', JWT_SECRET: 'aws-sm://missing' }, noSecrets),
    ).rejects.toThrow('no secret aws-sm://missing');
  });

  it.each([
    ['a short JWT secret', { JWT_SECRET: 'too-short' }, 'at least 32 characters'], // ner-scan-ignore: test fixture
    ['half an identity provider', { JWT_ISSUER: 'https://idp.example' }, 'go together'],
    [
      'a key file that does not exist',
      { JWT_PUBLIC_KEY_FILE: './no-such-key.pem' },
      'Failed to read file',
    ],
  ])('refuses %s', async (_name, env, message) => {
    await expect(loadConfig({ NODE_ENV: 'development', ...env }, noSecrets)).rejects.toThrow(
      message,
    );
  });

  it('reads the identity provider key from its file, and drops the dev secret', async () => {
    // Arrange
    const keyFile = join(mkdtempSync(join(tmpdir(), 'course-catalogue-api-')), 'idp.pem');
    writeFileSync(keyFile, '-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----\n');

    // Act
    const config = await loadConfig(
      {
        NODE_ENV: 'development',
        JWT_PUBLIC_KEY_FILE: keyFile,
        JWT_ISSUER: 'https://idp.example',
        JWT_AUDIENCE: 'course-catalogue-api',
      },
      noSecrets,
    );

    // Assert
    expect(config.tokenKeys).toEqual({
      secret: undefined,
      identityProvider: {
        publicKeyPem: '-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----',
        issuer: 'https://idp.example',
        audience: 'course-catalogue-api',
      },
    });
  });
});
