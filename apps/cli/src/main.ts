#!/usr/bin/env node
/**
 * `catalogue`: the core from a terminal. No HTTP: the CLI opens the core itself, like the API and the
 * web app, and only maps argv to a core call and the result to stdout and an exit code.
 *
 *   catalogue <domain> <command> [args] [options]      e.g. catalogue courses get <id>
 *
 * Who: --token or CATALOGUE_TOKEN (`pnpm --filter @catalogue/api dev-token <institutionId>`), and --institution for
 * an API key covering several institutions. Same token, same rules as the API.
 * Out: the result as JSON on stdout, exit 0. Refused: the core's error as JSON on stderr, exit 1.
 * Usage or sign-in problems: exit 2.
 *
 * Every run is one trace with service.name catalogue-cli: the command is the root span, and the core's
 * spans (saveCourse, SQL) are its children.
 *
 * A new domain is a file beside courses.ts exporting a Domain (command.ts), and one key in `domains`.
 */
import { parseArgs } from 'node:util';
import { loadConfig, openCore } from '@catalogue/core';
import type { Core } from '@catalogue/core';
import { initTelemetry } from '@catalogue/core/telemetry';
import { shutdown, span } from 'autotel';
import { UsageError, commandOf } from './command.ts';
import type { Domain, Outcome } from './command.ts';
import { courses } from './courses.ts';

// A CLI flushes and exits on its own, so no crash handlers.
initTelemetry({ service: 'catalogue-cli', fatalErrors: false });

const OPTIONS = {
  token: { type: 'string' },
  institution: { type: 'string' },
  'if-match': { type: 'string' },
  file: { type: 'string', short: 'f' },
} as const;

const domains = new Map<string, Domain>([['courses', courses]]);

const usage = () =>
  `usage: ${[...domains.values()]
    .map((domain) => domain.usage)
    .join(
      '\n       ',
    )}\noptions: --token <jwt> (or CATALOGUE_TOKEN), --institution <institutionId>`;

const { values, positionals } = parseArgs({ allowPositionals: true, options: OPTIONS });
const [domainName = '', commandName = '', ...args] = positionals;

async function runCommand(core: Core): Promise<Outcome> {
  const command = commandOf(domains.get(domainName), commandName);

  if (command === undefined) {
    throw new UsageError(usage());
  }

  const user = await core.signIn(
    values.token ?? process.env['CATALOGUE_TOKEN'],
    values.institution,
  );

  if (!user) {
    throw new UsageError('not signed in: pass --token or set CATALOGUE_TOKEN to a valid token');
  }

  return command({ core, user, args, options: values });
}

const exitCode = await span({ name: `catalogue ${domainName} ${commandName}` }, async (root) => {
  root.setAttributes({ 'cli.domain': domainName, 'cli.command': commandName });
  const core = await openCore(await loadConfig(process.env));

  try {
    const { refused, json } = await runCommand(core);

    root.setAttribute('cli.outcome', refused ? 'refused' : 'ok');
    (refused ? process.stderr : process.stdout).write(`${JSON.stringify(json, null, 2)}\n`);

    return refused ? 1 : 0;
  } catch (error) {
    if (!(error instanceof UsageError)) {
      throw error;
    }

    root.setAttribute('cli.outcome', 'usage');
    process.stderr.write(`${error.message}\n`);

    return 2;
  } finally {
    await core.close();
  }
});

await shutdown();

process.exitCode = exitCode;
