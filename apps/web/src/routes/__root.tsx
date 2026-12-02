import type { ReactNode } from 'react';
import { HeadContent, Link, Outlet, Scripts, createRootRoute } from '@tanstack/react-router';

const css = `
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; line-height: 1.5; }
  body { margin: 0 auto; max-width: 40rem; padding: 2rem 1rem; }
  label { display: grid; gap: .25rem; margin-bottom: .75rem; }
  input, textarea, button { font: inherit; padding: .4rem .6rem; }
  .error { border-left: 4px solid crimson; padding: .25rem .75rem; }
  .warn { border-left: 4px solid orange; padding: .25rem .75rem; }
  code { font-size: .9em; }
`;

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Course catalogue' },
    ],
  }),
  component: () => (
    <Document>
      <Outlet />
    </Document>
  ),
});

function Document({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        <style>{css}</style>
      </head>
      <body>
        <nav>
          <Link to="/">Course catalogue</Link>
        </nav>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
