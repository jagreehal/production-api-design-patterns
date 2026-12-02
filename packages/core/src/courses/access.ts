import { z } from 'zod';
import { Uuid } from './schema.ts';

/** A user's rights on one institution: admin, and a catalogue right (Edit, View, Approval, None). */
export const InstitutionRights = z.looseObject({
  admin: z.boolean().nullish(),
  catalogue: z.string().nullish(),
});

export type InstitutionRights = z.infer<typeof InstitutionRights>;

/**
 * The caller, as the legacy app signs it into the token. Rights hold one entry, for the
 * institution the user is logged into.
 */
export const CatalogueUser = z.object({
  id: Uuid,
  institutionId: z.string().nullish(),
  /** Set when the user is a student: students use the student portal, never the catalogue. */
  studentId: z.string().nullish(),
  /** Platform staff, who support every institution. */
  internal: z.boolean().nullish(),
  rights: z.record(z.string(), InstitutionRights.nullish()).nullish(),
  /** Legacy signs the institution's unpaid-subscription flag into the token; its routes then answer 402. */
  lockedForNonPayment: z.boolean().nullish(),
});

export type CatalogueUser = z.infer<typeof CatalogueUser>;

export type Access = 'none' | 'read' | 'write';

/**
 * Edit (registrars) writes; View (teachers) and Approval (the curriculum committee) read; a
 * missing right or None sees nothing. A Map, so a right named after an Object.prototype key
 * ('constructor') finds nothing.
 */
const RIGHTS = new Map<string, Access>([
  ['Edit', 'write'],
  ['View', 'read'],
  ['Approval', 'read'],
]);

/**
 * What a user may do with an institution's course catalogue. The same decision the legacy app's
 * access check makes for every course route.
 */
export function catalogueAccess(user: CatalogueUser, institutionId: string): Access {
  const loggedIntoInstitution = user.institutionId === institutionId;

  // Platform staff, on the institution they are logged into.
  if (user.internal === true && loggedIntoInstitution) {
    return 'write';
  }

  // Students never see the catalogue; every other allow needs the course's institution.
  if (!loggedIntoInstitution || isStudent(user)) {
    return 'none';
  }

  return rightsAccess(user.rights?.[institutionId]);
}

const isStudent = (user: CatalogueUser): boolean => (user.studentId ?? '') !== '';

/** An institution admin has every right; otherwise the catalogue right decides. */
const rightsAccess = (rights: InstitutionRights | null | undefined): Access =>
  rights?.admin === true ? 'write' : (RIGHTS.get(rights?.catalogue ?? '') ?? 'none');
