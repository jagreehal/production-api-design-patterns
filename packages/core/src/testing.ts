import { afterAll, beforeAll } from 'vitest';
import { connect } from './db/connection.ts';
import type { Database, Db } from './db/connection.ts';

/**
 * A fresh in-memory database for this test file, migrated, closed afterwards. Files run in
 * parallel without sharing state; tests inside a file seed a known state first.
 */
export function withTestDb(): () => Db {
  let database: Database | undefined;

  beforeAll(async () => {
    database = await connect('pglite:memory');
  });

  afterAll(async () => {
    await database?.close();
  });

  return () => {
    if (!database) {
      throw new Error('withTestDb() is read inside a test, after beforeAll');
    }

    return database.db;
  };
}
