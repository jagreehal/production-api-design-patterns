import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [tanstackStart(), viteReact()],
  // The core and its Node-only dependencies (pg, PGlite, autotel) stay runtime imports of the
  // server bundle; only server functions and *.server.ts reach them.
  ssr: { external: ['@catalogue/core', 'autotel', 'pg', '@electric-sql/pglite'] },
});
