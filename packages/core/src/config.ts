/**
 * What every caller of the core needs to open it: where Postgres is and which token issuers to trust.
 * An app (the API, the CLI, the web app) spreads `schema` into its own and adds its own settings.
 *
 * Secrets marked here (secret()) are masked in node-env-resolver's debug views and
 * checks. In production give them as references, `JWT_SECRET=aws-sm://courses/jwt-secret`, so
 * the value lives in AWS Secrets Manager and never in the deployment's environment.
 */
import { resolveAsync } from 'node-env-resolver';
import type { InferSimpleSchema, ReferenceHandler, SimpleEnvSchema } from 'node-env-resolver';
import { awsSecretHandler } from 'node-env-resolver-aws';
import { fromObject } from 'node-env-resolver/resolvers';
import { enumOf, file, secret, string, withMeta } from 'node-env-resolver/validators';
import type { TokenKeys } from './auth.ts';

/** A local Postgres, migrated with `pnpm --filter @catalogue/core db:migrate`. */
export const DEFAULT_DATABASE_URL = 'postgres://localhost:5432/course_catalogue';

/** A real Postgres; `pglite:` (in-process, for tests and dev:memory) never serves production. */
const POSTGRES_URL = /^postgres(ql)?:\/\//;

/** Signs and verifies tokens on a laptop. Never valid anywhere else: production must set its own. */
export const DEVELOPMENT_JWT_SECRET =
  'course-catalogue-api-development-only-secret-not-for-production'; // ner-scan-ignore: dev-only secret, refused in production

export const schema = {
  NODE_ENV: withMeta(
    enumOf(['development', 'test', 'production'] as const, { default: 'production' }),
    {
      description:
        'Unset means production, so a forgotten NODE_ENV fails closed. `pnpm dev` sets development.',
    },
  ),
  // secret(): a connection string carries its password.
  DATABASE_URL: withMeta(secret({ optional: true }), {
    description:
      'postgres://user:password@host:5432/db. Required in production. Defaults to a local Postgres elsewhere; pglite:memory runs one in-process.',
    example: DEFAULT_DATABASE_URL,
  }),
  JWT_SECRET: withMeta(secret({ optional: true }), {
    description:
      "The legacy app's shared secret, verifying its HS256 tokens. At least 32 characters. Unset it once clients use the identity provider. Unset locally: a dev-only secret is used.",
    // Empty in .env.example, so a copied .env runs locally. Production: aws-sm://courses/jwt-secret.
    example: '',
  }),
  // file() reads the key from the path at startup; a missing file stops the process.
  JWT_PUBLIC_KEY_FILE: withMeta(file({ optional: true }), {
    description:
      "Path to an identity provider's RS256 public key (PEM). Set with JWT_ISSUER and JWT_AUDIENCE.",
    example: '',
  }),
  JWT_ISSUER: withMeta(string({ optional: true }), {
    description: 'The iss the identity provider signs.',
    example: '',
  }),
  JWT_AUDIENCE: withMeta(string({ optional: true }), {
    description: 'The aud the identity provider signs for this API.',
    example: '',
  }),
};

export type Env = Record<string, string | undefined>;

export type CoreConfig = {
  environment: 'development' | 'test' | 'production';
  databaseUrl: string;
  tokenKeys: TokenKeys;
};

/** How `aws-sm://` references resolve. Tests pass a fake; production uses AWS_REGION's client. */
export type ConfigDeps = { references: Record<string, ReferenceHandler> };

export const defaultConfigDeps: ConfigDeps = { references: { 'aws-sm': awsSecretHandler } };

/** `JWT_SECRET=` in an env file means unset, as in .env.example, not an empty secret. */
const withoutEmpty = (env: Env): Env =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));

/** Resolve any node-env-resolver schema against an env: references fetched, values validated. */
export const resolveEnv = <S extends SimpleEnvSchema>(
  env: Env,
  envSchema: S,
  deps: ConfigDeps = defaultConfigDeps,
): Promise<InferSimpleSchema<S>> =>
  resolveAsync({
    resolvers: [[fromObject(withoutEmpty(env)), envSchema]],
    references: { handlers: deps.references },
  });

/**
 * The core's settings, resolved once at startup, then the rules that span variables. A bad value
 * stops the process before it does anything.
 */
export async function loadConfig(
  env: Env,
  deps: ConfigDeps = defaultConfigDeps,
): Promise<CoreConfig> {
  const resolved = await resolveEnv(env, schema, deps);
  const production = resolved.NODE_ENV === 'production';
  const identityProvider = identityProviderFrom(resolved);
  const secret = jwtSecretFrom(resolved.JWT_SECRET, { production, identityProvider });

  const databaseUrl = resolved.DATABASE_URL ?? DEFAULT_DATABASE_URL;

  if (production && (resolved.DATABASE_URL === undefined || !POSTGRES_URL.test(databaseUrl))) {
    throw new Error('production needs DATABASE_URL, a postgres:// URL');
  }

  if (!POSTGRES_URL.test(databaseUrl) && !databaseUrl.startsWith('pglite:')) {
    throw new Error('DATABASE_URL must be a postgres:// or pglite: URL');
  }

  return {
    environment: resolved.NODE_ENV,
    databaseUrl,
    tokenKeys: { secret, identityProvider },
  };
}

/**
 * Legacy's secret, checked. A laptop with no keys at all gets the dev secret, so
 * `pnpm dev-token` works; production must name at least one issuer.
 */
function jwtSecretFrom(
  secret: string | undefined,
  {
    production,
    identityProvider,
  }: { production: boolean; identityProvider: TokenKeys['identityProvider'] },
): string | undefined {
  if (secret !== undefined && secret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters');
  }

  if (secret !== undefined || identityProvider !== undefined) {
    return secret;
  }

  if (production) {
    throw new Error(
      'production needs JWT_SECRET, or JWT_PUBLIC_KEY_FILE with JWT_ISSUER and JWT_AUDIENCE',
    );
  }

  return DEVELOPMENT_JWT_SECRET;
}

/** All three or none: a key without an issuer and audience would accept another service's tokens. */
function identityProviderFrom(resolved: {
  JWT_PUBLIC_KEY_FILE?: string | undefined;
  JWT_ISSUER?: string | undefined;
  JWT_AUDIENCE?: string | undefined;
}): TokenKeys['identityProvider'] {
  // JWT_PUBLIC_KEY_FILE resolves to the file's contents: file() in the schema reads it.
  const {
    JWT_PUBLIC_KEY_FILE: publicKeyPem,
    JWT_ISSUER: issuer,
    JWT_AUDIENCE: audience,
  } = resolved;

  if (publicKeyPem === undefined && issuer === undefined && audience === undefined) {
    return undefined;
  }

  if (publicKeyPem === undefined || issuer === undefined || audience === undefined) {
    throw new Error('JWT_PUBLIC_KEY_FILE, JWT_ISSUER and JWT_AUDIENCE go together');
  }

  return { publicKeyPem, issuer, audience };
}
