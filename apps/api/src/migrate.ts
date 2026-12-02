/**
 * Applies pending database migrations, then exits. Run once per deploy, before the new version
 * starts: `pnpm migrate` here, `node src/migrate.ts` in the image (a Kubernetes Job or a
 * pre-deploy step). Reads only DATABASE_URL, through the same resolver as the server, so an
 * `aws-sm://` reference works and the job needs no token keys.
 */
import { DEFAULT_DATABASE_URL, migrateDatabase, resolveEnv, schema } from '@catalogue/core';
import { logger } from './logger.ts';

const { DATABASE_URL } = await resolveEnv(process.env, { DATABASE_URL: schema.DATABASE_URL });
const started = performance.now();

await migrateDatabase(DATABASE_URL ?? DEFAULT_DATABASE_URL);

logger.info('migrations applied', { duration_ms: Math.round(performance.now() - started) });
