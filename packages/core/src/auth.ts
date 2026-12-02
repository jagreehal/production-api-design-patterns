/**
 * Who the caller is, from their token. Every app verifies here, however the token reached
 * it (a bearer header, a --token flag, a cookie), so the same rules hold everywhere.
 *
 * Two issuers, for the migration:
 * - An identity provider signing RS256 (as backend-services does). Only it holds the private
 *   key, so a service that can verify tokens cannot mint them. Checked for issuer and audience.
 * - Legacy, signing HS256 with its shared secret. Anyone holding the
 *   secret can mint a token for any user. Unset JWT_SECRET once clients use the IdP.
 * Each key accepts only its own algorithm, so the RSA public key can never verify an HS256
 * token (the algorithm-confusion attack), and `alg: none` passes neither.
 */
import { createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { JWTVerifyOptions } from 'jose';
import { requestCtx } from 'autotel';
import type { UserStore } from './db/users.ts';
import { CatalogueUser } from './courses/access.ts';
import { Uuid } from './courses/schema.ts';

export type IdentityProvider = { publicKeyPem: string; issuer: string; audience: string };

export type TokenKeys = {
  /** The legacy app's HS256 shared secret. */
  secret?: string | undefined;
  identityProvider?: IdentityProvider | undefined;
};

type Verifier = { key: Uint8Array | KeyObject; options: JWTVerifyOptions; issuer: string };

const idpVerifier = (idp: IdentityProvider): Verifier => ({
  key: createPublicKey(idp.publicKeyPem),
  options: {
    algorithms: ['RS256'],
    issuer: idp.issuer,
    audience: idp.audience,
    requiredClaims: ['exp'],
  },
  issuer: 'idp',
});

const legacyVerifier = (secret: string): Verifier => ({
  key: new TextEncoder().encode(secret),
  options: { algorithms: ['HS256'], requiredClaims: ['exp'] },
  issuer: 'legacy',
});

/** The user a token names, or undefined for any token this service must not trust. */
export function catalogueTokenVerifier(
  keys: TokenKeys,
): (token: string | undefined) => Promise<CatalogueUser | undefined> {
  const verifiers = [
    ...(keys.identityProvider === undefined ? [] : [idpVerifier(keys.identityProvider)]),
    ...(keys.secret === undefined ? [] : [legacyVerifier(keys.secret)]),
  ];

  if (verifiers.length === 0) {
    throw new Error('no token keys: set JWT_SECRET, an identity provider, or both');
  }

  return async (token) => {
    if (token === undefined) {
      return undefined;
    }

    for (const { key, options, issuer } of verifiers) {
      try {
        const { payload } = await jwtVerify(token, key, options);

        // Which issuer signed it shows how far the IdP migration has got.
        requestCtx.setAttribute('auth.issuer', issuer);

        // An MFA step token carries an email and no user id, so it is not a user.
        const user = CatalogueUser.safeParse(payload);

        return user.success ? user.data : undefined;
      } catch {
        // Not this issuer's token; the next verifier may accept it.
      }
    }

    return undefined;
  };
}

const hasInstitution = (user: CatalogueUser): boolean =>
  user.institutionId !== undefined && user.institutionId !== null && user.institutionId !== '';

/**
 * The legacy app's `institutionid` header, for any caller. An API key that covers several
 * institutions gets a token with no institution, and the caller names one per request. It counts only when
 * the token names no institution and the institution is one of the user's `institutionIds`; the user then has
 * that institution's rights from their user document. Anything else leaves the user with no institution,
 * which sees no courses.
 */
export async function withInstitution(
  user: CatalogueUser | undefined,
  requested: string | undefined,
  users: UserStore,
): Promise<CatalogueUser | undefined> {
  const header = Uuid.safeParse(requested);

  if (user === undefined || hasInstitution(user) || !header.success) {
    return user;
  }

  const institutions = await users.findUserInstitutions(user.id);
  const institutionId = header.data;

  if (institutions === undefined || !institutions.institutionIds.includes(institutionId)) {
    requestCtx.setAttribute('auth.institution_header', 'refused');

    return user;
  }

  requestCtx.setAttribute('auth.institution_header', 'accepted');

  return {
    ...user,
    institutionId,
    rights: { [institutionId]: institutions.rights[institutionId] ?? null },
  };
}

/** A token as legacy would sign it. For dev tools and tests; production tokens come from legacy. */
export function signCatalogueToken(
  user: CatalogueUser,
  { secret, expiresIn = '1h' }: { secret: string; expiresIn?: string },
): Promise<string> {
  return new SignJWT({ ...user })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(new TextEncoder().encode(secret));
}
