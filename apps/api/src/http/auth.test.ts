import { generateKeyPairSync } from 'node:crypto';
import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import express from 'express';
import { z } from 'zod';
import { serve } from '../../test/http.ts';
import { catalogueTokenVerifier, Uuid, signCatalogueToken, withInstitution } from '@catalogue/core';
import type { CatalogueUser } from '@catalogue/core';
import { fromHeaders, tokenOf } from './auth.ts';

const SECRET = 'test-secret-that-is-at-least-32-characters'; // ner-scan-ignore: test fixture

const USER = {
  id: Uuid.parse('00000000-0000-4000-8000-aaaaaaaaaaaa'),
  institutionId: '00000000-0000-4000-8000-bbbbbbbbbbbb',
};

const verify = catalogueTokenVerifier({ secret: SECRET });
const key = new TextEncoder().encode(SECRET);

const headers =
  (values: Record<string, string>) =>
  (name: string): string | undefined =>
    values[name];

describe('tokenOf', () => {
  it("reads a bearer token, then legacy's token header, and never anything else", () => {
    expect(tokenOf(headers({ authorization: 'Bearer abc' }))).toBe('abc');
    expect(tokenOf(headers({ token: 'abc' }))).toBe('abc');
    expect(tokenOf(headers({ authorization: 'Basic abc' }))).toBeUndefined();
    expect(tokenOf(headers({ 'x-user-id': USER.id }))).toBeUndefined();
  });
});

describe('catalogueTokenVerifier', () => {
  it('accepts a token legacy would sign', async () => {
    const token = await signCatalogueToken(USER, { secret: SECRET });

    expect(await verify(token)).toMatchObject(USER);
  });

  it.each<[string, () => Promise<string | undefined>]>([
    ['no token', () => Promise.resolve(undefined)],
    ['garbage', () => Promise.resolve('not-a-jwt')],
    ['another secret', () => signCatalogueToken(USER, { secret: `${SECRET}-other` })],
    ['an expired token', () => signCatalogueToken(USER, { secret: SECRET, expiresIn: '-1m' })],
    [
      'alg none',
      () => Promise.resolve(new UnsecuredJWT({ ...USER }).setExpirationTime('1h').encode()),
    ],
    ['no expiry', () => new SignJWT({ ...USER }).setProtectedHeader({ alg: 'HS256' }).sign(key)],
    [
      'an MFA step token (email, no user id)',
      () =>
        new SignJWT({ email: 'a@example.com', mfaRequired: true })
          .setProtectedHeader({ alg: 'HS256' })
          .setExpirationTime('15m')
          .sign(key),
    ],
  ])('rejects %s', async (_name, makeToken) => {
    expect(await verify(await makeToken())).toBeUndefined();
  });
});

describe('identity provider tokens (RS256)', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

  const idp = {
    publicKeyPem,
    issuer: 'https://idp.example.test',
    audience: 'course-catalogue-api',
  };

  const verifyBoth = catalogueTokenVerifier({ secret: SECRET, identityProvider: idp });

  const signed = (claims: { iss?: string; aud?: string }) =>
    new SignJWT({ ...USER })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(claims.iss ?? idp.issuer)
      .setAudience(claims.aud ?? idp.audience)
      .setExpirationTime('1h')
      .sign(privateKey);

  it('accepts an IdP token, and a legacy token alongside it during the migration', async () => {
    expect(await verifyBoth(await signed({}))).toMatchObject(USER);
    expect(await verifyBoth(await signCatalogueToken(USER, { secret: SECRET }))).toMatchObject(
      USER,
    );
  });

  it.each<[string, () => Promise<string>]>([
    ['another issuer', () => signed({ iss: 'https://evil.test' })],
    ['another audience', () => signed({ aud: 'another-api' })],
    [
      'HS256 signed with the public key as the secret (algorithm confusion)',
      () =>
        new SignJWT({ ...USER })
          .setProtectedHeader({ alg: 'HS256' })
          .setExpirationTime('1h')
          .sign(new TextEncoder().encode(publicKeyPem)),
    ],
  ])('rejects %s', async (_name, makeToken) => {
    expect(await verifyBoth(await makeToken())).toBeUndefined();
  });

  it('rejects legacy tokens once JWT_SECRET is unset', async () => {
    const idpOnly = catalogueTokenVerifier({ identityProvider: idp });

    expect(await idpOnly(await signCatalogueToken(USER, { secret: SECRET }))).toBeUndefined();
  });
});

describe('the institutionid header (as the legacy app reads it)', () => {
  const A = '00000000-0000-4000-8000-aaaaaaaaaaaa';
  const B = '00000000-0000-4000-8000-bbbbbbbbbbbb';
  const MULTI = { id: Uuid.parse('00000000-0000-4000-8000-cccccccccccc') };
  const lookups: Array<string> = [];

  /** The user's document: institutions A and B, Edit on A, View on B. */
  const findUserInstitutions = (userId: string) => {
    lookups.push(userId);

    return Promise.resolve({
      institutionIds: [A, B],
      rights: { [A]: { catalogue: 'Edit' }, [B]: { catalogue: 'View' } },
    });
  };

  /** Answers with whoever the authenticator resolved, so the test reads it over HTTP. */
  const baseUrl = serve(() => {
    const authenticate = fromHeaders(async (token, institutionId) =>
      withInstitution(await verify(token), institutionId, { findUserInstitutions }),
    );

    const app = express();
    app.get('/whoami', async (request, response) => {
      response.json({ user: (await authenticate(request)) ?? null });
    });

    return app;
  });

  const whoami = async (user: CatalogueUser, institutionid?: string) => {
    const token = await signCatalogueToken(user, { secret: SECRET });

    const response = await fetch(`${baseUrl()}/whoami`, {
      headers: {
        authorization: `Bearer ${token}`,
        ...(institutionid !== undefined && { institutionid }),
      },
    });

    return z.object({ user: z.unknown() }).parse(await response.json()).user;
  };

  it("gives a multi-institution user the named institution and that institution's rights", async () => {
    expect(await whoami(MULTI, B)).toMatchObject({
      id: MULTI.id,
      institutionId: B,
      rights: { [B]: { catalogue: 'View' } },
    });
  });

  it('keeps the rights of the named institution only', async () => {
    expect(await whoami(MULTI, A)).toEqual({
      id: MULTI.id,
      institutionId: A,
      rights: { [A]: { catalogue: 'Edit' } },
    });
  });

  it("refuses an institution outside the user's institutionIds: the user keeps no institution", async () => {
    const user = await whoami(MULTI, '00000000-0000-4000-8000-dddddddddddd');

    expect(user).toMatchObject({ id: MULTI.id });
    expect(user).not.toHaveProperty('institutionId');
  });

  it('ignores the header when the token already names an institution, and never looks the user up', async () => {
    lookups.length = 0;

    expect(await whoami({ ...MULTI, institutionId: A }, B)).toMatchObject({ institutionId: A });
    expect(lookups).toEqual([]);
  });

  it('ignores a header that is not an id', async () => {
    expect(await whoami(MULTI, '{ $ne: null }')).not.toHaveProperty('institutionId');
  });
});
