/**
 * `pnpm dev:memory`: the server on PGlite, Postgres compiled to WASM and run inside this
 * process, seeded and ready, with no database to install. Data lasts as long as the process.
 *
 *   pnpm dev:memory                          # university-catalogue, seed 1
 *   pnpm dev:memory -- --scenario training-provider --seed 42
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { connect } from '@catalogue/core';
import { isScenarioName, seedScenario } from '@catalogue/core/seed';

const { values } = parseArgs({
  options: {
    scenario: { type: 'string', default: 'university-catalogue' },
    seed: { type: 'string', default: '1' },
  },
});

if (!isScenarioName(values.scenario)) {
  throw new Error(`unknown scenario '${values.scenario}': see pnpm seed --list`);
}

// A directory, not pglite:memory: the server opens its own connection once the seed closes this one.
// shortcut: the directory is left in the OS temp folder; delete it if disk matters.
const url = `pglite:${mkdtempSync(join(tmpdir(), 'course-catalogue-'))}`;

process.env['DATABASE_URL'] = url;

const { db, close } = await connect(url);
const graph = await seedScenario(db, values.scenario, { seed: Number(values.seed) });

await close();

process.stdout.write(
  `PGlite at ${url.slice('pglite:'.length)}, seeded '${values.scenario}' (seed ${values.seed}):\n${graph.courses
    .map(
      (course) =>
        `  course ${course.id}  institution ${course.institutionId}  ${course.title ?? ''}`,
    )
    .join('\n')}\n`,
);

// The server reads DATABASE_URL when it loads.
await import('./server.ts');
