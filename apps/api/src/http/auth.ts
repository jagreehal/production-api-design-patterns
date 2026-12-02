/**
 * Who is calling, from the request's headers. Verifying the token is the core's job (`signIn`),
 * shared with the CLI and the web app; this file only says where HTTP carries the token and the
 * institution. Kong decides whether a client may reach a route; only this service decides which courses
 * a user may see, and it cannot take a forwarded header's word for who the user is.
 */
import type { Core } from '@catalogue/core';
import type { Request } from 'express';
import type { Authenticate } from './factories.ts';

type Header = (name: string) => string | undefined;

/** The bearer token, or legacy's `token` header. Never the query string: URLs land in logs. */
export const tokenOf = (header: Header): string | undefined =>
  /^Bearer (\S+)$/i.exec(header('authorization') ?? '')?.[1] ?? header('token');

/** The token, and the legacy app's `institutionid` header, handed to the core. */
export const fromHeaders =
  (signIn: Core['signIn']): Authenticate =>
  (request: Request) =>
    signIn(
      tokenOf((name) => request.header(name)),
      request.header('institutionid'),
    );
