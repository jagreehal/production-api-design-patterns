import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { DEFAULT_DATABASE_URL, DEVELOPMENT_JWT_SECRET } from '@catalogue/core';
import type { ConfigDeps } from '@catalogue/core';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.ts';

// The core's settings (database, token keys, aws-sm references) are tested in packages/core.
const noSecrets: ConfigDeps = {
  references: {
    'aws-sm': {
      resolve: (reference) => {
        throw new Error(`no secret ${reference}`);
      },
    },
  },
};

describe('loadConfig', () => {
  it('runs on a laptop with nothing set but NODE_ENV', async () => {
    const config = await loadConfig({ NODE_ENV: 'development' }, noSecrets);

    expect(config).toMatchObject({
      environment: 'development',
      port: 3001,
      databaseUrl: DEFAULT_DATABASE_URL,
      tokenKeys: { secret: DEVELOPMENT_JWT_SECRET },
      outbox: { publisher: 'none', pollMs: 1000 },
    });
  });

  it.each([
    ['a port that is not a number', { PORT: 'eighty' }, '- PORT:'],
    ['an unknown outbox publisher', { OUTBOX_PUBLISHER: 'kafka' }, 'OUTBOX_PUBLISHER'],
    ['a short JWT secret', { JWT_SECRET: 'too-short' }, 'at least 32 characters'], // ner-scan-ignore: test fixture
  ])('refuses %s', async (_name, env, message) => {
    await expect(loadConfig({ NODE_ENV: 'development', ...env }, noSecrets)).rejects.toThrow(
      message,
    );
  });
});

describe('.env.example', () => {
  it('runs as it is: a developer can copy it to .env and start', async () => {
    // Arrange: the file, parsed the way `node --env-file` and dotenv read it.
    const env = parseEnv(readFileSync(new URL('../.env.example', import.meta.url), 'utf8'));

    // Act
    const config = await loadConfig(env, noSecrets);

    // Assert
    expect(config).toMatchObject({
      environment: 'development',
      databaseUrl: DEFAULT_DATABASE_URL,
      tokenKeys: { secret: DEVELOPMENT_JWT_SECRET },
    });
  });
});
