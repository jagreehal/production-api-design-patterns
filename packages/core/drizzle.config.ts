import { env } from 'node:process';
import { defineConfig } from 'drizzle-kit';

/** `pnpm db:generate` writes SQL from schema.ts; `pnpm db:migrate` applies it to DATABASE_URL. */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: env['DATABASE_URL'] ?? 'postgres://localhost:5432/course_catalogue',
  },
});
