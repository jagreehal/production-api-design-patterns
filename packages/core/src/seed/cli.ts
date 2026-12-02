import { parseArgs } from 'node:util';
import { connect } from '../db/connection.ts';
import { DEFAULT_DATABASE_URL } from '../config.ts';
import { isScenarioName, scenarios } from './scenarios.ts';
import { seedScenario } from './seed.ts';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Seeding empties tables. Never point it at anything but a local database. */
function assertLocal(url: string) {
  if (url.startsWith('pglite:')) {
    return;
  }

  const host = new URL(url).hostname;

  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`refusing to seed ${host}: only a local database can be reset`);
  }
}

/** DATABASE_URL, or the local Postgres when it is unset or empty. */
function databaseUrl(): string {
  const fromEnv = process.env['DATABASE_URL'];

  return fromEnv === undefined || fromEnv === '' ? DEFAULT_DATABASE_URL : fromEnv;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      seed: { type: 'string', default: '1' },
      'no-reset': { type: 'boolean', default: false },
      'allow-invalid': { type: 'boolean', default: false },
      list: { type: 'boolean', default: false },
    },
  });

  if (values.list) {
    for (const [name, scenario] of Object.entries(scenarios)) {
      console.log(
        `${name.padEnd(26)} ${'invalid' in scenario ? '[invalid] ' : ''}${scenario.description}`,
      );
    }

    return;
  }

  const [name] = positionals;

  if (name === undefined || !isScenarioName(name)) {
    throw new Error(
      'usage: pnpm seed <scenario> [--seed 1] [--no-reset] [--allow-invalid]\n       pnpm seed --list',
    );
  }

  const url = databaseUrl();
  assertLocal(url);
  const { db, close } = await connect(url);

  try {
    const graph = await seedScenario(db, name, {
      seed: Number(values.seed),
      reset: !values['no-reset'],
      allowInvalid: values['allow-invalid'],
    });

    console.log(
      `seeded '${name}' (seed ${values.seed}): ${graph.institutions.length} institutions, ${graph.courses.length} courses`,
    );

    for (const course of graph.courses) {
      console.log(
        `  course ${course.id}  institution ${course.institutionId}  code ${course.code ?? '-'}  ${course.title ?? ''}`,
      );
    }
  } finally {
    await close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
