import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { instrumentDrizzleClient } from 'autotel-drizzle';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import * as schema from './schema.ts';

/**
 * The database every store takes as a dependency: Drizzle, typed by the schema. The same type
 * whether Postgres or PGlite is behind it, and a transaction is one too, so a store function
 * runs unchanged inside `db.transaction`.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type Database = { db: Db; close: () => Promise<void> };

/** The SQL drizzle-kit generates from schema.ts, found from the package root: src/ and dist/ sit at different depths. */
export const MIGRATIONS = join(
  dirname(createRequire(import.meta.url).resolve('@catalogue/core/package.json')),
  'drizzle',
);

/** Query spans named `SELECT courses`, without values: Drizzle sends them as parameters. */
const instrument = <T>(db: T, dbName: string): T =>
  instrumentDrizzleClient(db, {
    dbSystem: 'postgresql',
    dbName,
    spanNaming: 'semconv',
    captureQueryText: true,
  });

/**
 * Applies the migrations in `drizzle/` that the database has not seen, all in one transaction.
 * Production runs it once per deploy, before the new version starts (`pnpm -C apps/api migrate`,
 * or the image's `node src/migrate.ts`), never from each pod on boot: pods would race, and a slow
 * migration would fail their readiness. PGlite migrates on connect, so this only opens and closes.
 */
export async function migrateDatabase(url: string): Promise<void> {
  if (url.startsWith('pglite:')) {
    await (await connect(url)).close();

    return;
  }

  const pool = new Pool({ connectionString: url, max: 1 });

  try {
    await migratePg(drizzlePg(pool, { schema }), { migrationsFolder: MIGRATIONS });
  } finally {
    await pool.end();
  }
}

/**
 * `postgres://...`: a pool on a real Postgres, migrated beforehand (`migrateDatabase`).
 * `pglite:memory` or `pglite:<directory>`: Postgres compiled to WASM, in this process, migrated
 * here. For tests and `pnpm dev:memory`; a directory lets one process seed what the next reads.
 */
export async function connect(url: string): Promise<Database> {
  if (url.startsWith('pglite:')) {
    const location = url.slice('pglite:'.length);
    const client = new PGlite(location === 'memory' ? undefined : location);
    const db = drizzlePglite(client, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS });

    return { db: instrument(db, 'pglite'), close: () => client.close() };
  }

  const pool = new Pool({ connectionString: url });

  return {
    db: instrument(drizzlePg(pool, { schema }), new URL(url).pathname.slice(1)),
    close: () => pool.end(),
  };
}
