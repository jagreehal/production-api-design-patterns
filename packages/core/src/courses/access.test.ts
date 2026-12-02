import { describe, expect, it } from 'vitest';
import { catalogueAccess } from './access.ts';
import type { Access, CatalogueUser } from './access.ts';
import { Uuid } from './schema.ts';

const A = '00000000-0000-4000-8000-aaaaaaaaaaaa';
const B = '00000000-0000-4000-8000-bbbbbbbbbbbb';
const ID = Uuid.parse('00000000-0000-4000-8000-cccccccccccc');

const user = (fields: Omit<CatalogueUser, 'id'>): CatalogueUser => ({ id: ID, ...fields });

/** Each row is a case the legacy access check decides; the port must agree. */
const cases: Array<[string, CatalogueUser, Access]> = [
  [
    'an Edit user on their institution',
    user({ institutionId: A, rights: { [A]: { catalogue: 'Edit' } } }),
    'write',
  ],
  [
    'a View user on their institution',
    user({ institutionId: A, rights: { [A]: { catalogue: 'View' } } }),
    'read',
  ],
  [
    'an Approval user on their institution',
    user({ institutionId: A, rights: { [A]: { catalogue: 'Approval' } } }),
    'read',
  ],
  ['a None user', user({ institutionId: A, rights: { [A]: { catalogue: 'None' } } }), 'none'],
  ['a user with no rights entry', user({ institutionId: A, rights: {} }), 'none'],
  ['an institution admin', user({ institutionId: A, rights: { [A]: { admin: true } } }), 'write'],
  [
    'an Edit user on another institution',
    user({ institutionId: B, rights: { [B]: { catalogue: 'Edit' } } }),
    'none',
  ],
  [
    'an admin of another institution',
    user({ institutionId: B, rights: { [B]: { admin: true } } }),
    'none',
  ],
  [
    'an internal user logged into the institution',
    user({ institutionId: A, internal: true }),
    'write',
  ],
  [
    'an internal user logged into another institution',
    user({ institutionId: B, internal: true }),
    'none',
  ],
  ['an internal user with no institution', user({ internal: true }), 'none'],
  [
    'a student of the institution',
    user({ institutionId: A, studentId: ID, rights: { [A]: { catalogue: 'Edit' } } }),
    'none',
  ],
  ['a user with no institution', user({}), 'none'],
];

describe('catalogueAccess', () => {
  it.each(cases)('%s on institution A: %s', (_name, caller, expected) => {
    expect(catalogueAccess(caller, A)).toBe(expected);
  });
});
