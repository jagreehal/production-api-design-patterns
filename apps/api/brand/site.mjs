// Pre-bundle the catalog map's visualiser in `ac site --dev`. Unbundled, its zustand
// default-imports the CommonJS `use-sync-external-store/shim/with-selector` and the map
// throws "does not provide an export named 'default'".
// ponytail: workaround for autocatalog-docs-astro@0.18.0; drop once upstream pre-bundles it.
export default {
  name: 'visualiser-deps',
  integrations: [
    {
      name: 'visualiser-deps',
      hooks: {
        'astro:config:setup': ({ updateConfig }) =>
          updateConfig({ vite: { optimizeDeps: { include: ['@eventcatalog/visualiser'] } } }),
      },
    },
  ],
};
