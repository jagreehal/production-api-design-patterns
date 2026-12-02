/**
 * Prints a token for local calls, signed with the same secret `pnpm dev` verifies with.
 *   pnpm dev-token <institutionId> [--right Edit|View|Approval|None] [--admin] [--internal]
 */
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { DEVELOPMENT_JWT_SECRET, loadConfig, Uuid, signCatalogueToken } from '@catalogue/core';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    right: { type: 'string', default: 'Edit' },
    admin: { type: 'boolean', default: false },
    internal: { type: 'boolean', default: false },
    user: { type: 'string', default: randomUUID() },
  },
});

const institutionId = positionals[0];

if (institutionId === undefined) {
  process.stderr.write(
    'usage: pnpm dev-token <institutionId> [--right Edit|View|Approval|None] [--admin] [--internal]\n',
  );
  process.exit(1);
}

const config = await loadConfig({ NODE_ENV: 'development', ...process.env });

const token = await signCatalogueToken(
  {
    id: Uuid.parse(values.user),
    institutionId,
    internal: values.internal,
    rights: { [institutionId]: { catalogue: values.right, admin: values.admin } },
  },
  { secret: config.tokenKeys.secret ?? DEVELOPMENT_JWT_SECRET, expiresIn: '8h' },
);

process.stdout.write(`${token}\n`);
