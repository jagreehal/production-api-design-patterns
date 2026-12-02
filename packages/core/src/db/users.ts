import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { InstitutionRights } from '../courses/access.ts';
import type { Uuid } from '../courses/schema.ts';
import type { Db } from './connection.ts';
import { users } from './schema.ts';

/** A user's institutions and their rights per institution, as legacy stores them. */
export type UserInstitutions = {
  institutionIds: Array<string>;
  rights: Record<string, InstitutionRights | null>;
};

export type UserStore = {
  findUserInstitutions: (userId: Uuid) => Promise<UserInstitutions | undefined>;
};

// A malformed entry counts as no rights on that institution.
const StoredRights = z
  .record(z.string(), InstitutionRights.nullable().or(z.unknown().transform(() => null)))
  .nullish();

export function createUserStore({ db }: { db: Db }): UserStore {
  return {
    async findUserInstitutions(userId) {
      const [row] = await db
        .select({ institutionIds: users.institutionIds, rights: users.rights })
        .from(users)
        .where(eq(users.id, userId));

      if (row === undefined) {
        return undefined;
      }

      return {
        // Legacy drops empty entries the same way.
        institutionIds: (row.institutionIds ?? []).filter((id) => id !== ''),
        rights: StoredRights.parse(row.rights) ?? {},
      };
    },
  };
}
