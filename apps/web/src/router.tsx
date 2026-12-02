import { createRouter } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';

const createAppRouter = () => createRouter({ routeTree, scrollRestoration: true });

/** A fresh router per request on the server; TanStack Start calls this. */
export const getRouter = (): ReturnType<typeof createAppRouter> => createAppRouter();
