import { describe, expect, it } from 'vitest';
import { buildInstitution, buildCourse, uuid, seededFaker } from '../seed/builders.ts';
import { historyOps } from './history.ts';
import { CourseInput } from './schema.ts';
import {
  clashesFrom,
  hardViolations,
  merge,
  normalise,
  softValidation,
  structureViolation,
  totalWeight,
  warningsOf,
} from './rules.ts';

const f = seededFaker(7);
const institution = buildInstitution(f);

describe('normalise', () => {
  it('stores a course code upper case without separators, and rounds the credits', () => {
    // Arrange
    const course = buildCourse(f, institution);

    // Act
    const result = normalise({
      ...course,
      code: 'cs-101',
      previousCodes: ['ma 20'],
      credits: 14.6,
    });

    // Assert
    expect(result).toMatchObject({ code: 'CS101', previousCodes: ['MA20'], credits: 15 });
  });

  it('clears the course code when the course uses an external code', () => {
    // Arrange
    const course = { ...buildCourse(f, institution), useExternalCode: true, externalCode: 'EXT-1' };

    // Act
    const result = normalise(course);

    // Assert
    expect(result).toMatchObject({ code: null, externalCode: 'EXT-1' });
  });
});

describe('totalWeight', () => {
  it('rounds each weight to 4 places and the total to 2, so thirds total 100', () => {
    expect(totalWeight([{ weight: 33.33333 }, { weight: 33.33333 }, { weight: 33.33333 }])).toBe(
      100,
    );
  });
});

describe('softValidation', () => {
  it('lets a training provider course through without assessments', () => {
    // Arrange
    const provider = buildInstitution(f, { kind: 'TrainingProvider' });
    const course = buildCourse(f, provider, { assessments: [] });

    // Act / Assert
    expect(softValidation(course, provider)).toEqual([]);
  });

  it('flags a university course with no assessments, but still allows it as a draft', () => {
    // Arrange
    const course = buildCourse(f, institution, { assessments: [] });

    // Act / Assert
    expect(softValidation(course, institution)).toEqual(['At least one assessment is required']);
    expect(hardViolations(course, institution, clashesFrom(course, []))).toEqual([]);
  });
});

describe('structureViolation', () => {
  it('reports a duplicate assessment before anything else, like legacy', () => {
    // Arrange
    const course = buildCourse(f, institution);

    const broken = {
      ...course,
      assessments: [
        { name: 'Exam', weight: 50 },
        { name: 'exam', weight: 50 },
      ],
      prerequisites: [{ courseId: undefined }],
    };

    // Act / Assert
    expect(structureViolation(broken)?.code).toBe('DUPLICATE_ASSESSMENT');
  });

  it('refuses weights that do not total 100', () => {
    // Arrange
    const course = buildCourse(f, institution);

    const broken = {
      ...course,
      assessments: [
        { name: 'Exam', weight: 60 },
        { name: 'Coursework', weight: 30 },
      ],
    };

    // Act / Assert
    expect(structureViolation(broken)).toEqual({
      code: 'WEIGHTS_MUST_TOTAL_100',
      message: 'Assessment weights must total 100, not 90',
    });
  });

  it('accepts a zero weight', () => {
    const course = buildCourse(f, institution, {
      assessments: [
        { name: 'Exam', weight: 100 },
        { name: 'Formative quiz', weight: 0 },
      ],
    });

    expect(structureViolation(course)).toBeUndefined();
  });

  it('refuses a course listed as its own prerequisite', () => {
    const course = buildCourse(f, institution);

    expect(structureViolation({ ...course, prerequisites: [{ courseId: course.id }] })?.code).toBe(
      'INVALID_PREREQUISITE',
    );
  });
});

describe('clashesFrom', () => {
  it('names the course holding each identifier, checking codes against previous codes both ways', () => {
    // Arrange
    const course = buildCourse(f, institution, { code: 'AAA111', previousCodes: ['BBB222'] });
    const holder = { id: 'holder', code: 'BBB222', previousCodes: ['AAA111'] };

    // Act
    const clashes = clashesFrom(course, [holder]);

    // Assert
    expect(hardViolations(course, institution, clashes).map((v) => v.code)).toEqual([
      'CODE_MATCHES_PREVIOUS_CODE',
      'PREVIOUS_CODE_MATCHES_CODE',
    ]);
  });
});

describe('historyOps', () => {
  it('records the changed field with the value it replaced', () => {
    // Arrange
    const before = buildCourse(f, institution, { title: 'Old title' });

    // Act
    const ops = historyOps(before, { ...before, title: 'New title' });

    // Assert
    expect(ops).toEqual([
      { op: 'replace', path: '/title', value: 'New title', originalValue: 'Old title' },
    ]);
  });

  it('records nothing when nothing changed', () => {
    const course = buildCourse(f, institution);
    expect(historyOps(course, structuredClone(course))).toEqual([]);
  });
});

describe('merge (a save replaces every input field)', () => {
  it('clears an input field the input leaves out, and keeps server and legacy-only fields', () => {
    // Arrange
    const f = seededFaker(21);

    const stored = {
      ...buildCourse(f, buildInstitution(f)),
      enrolledCount: 42,
      createdBy: uuid(f),
    };

    const input = CourseInput.parse({ institutionId: stored.institutionId, title: 'Replaced' });

    // Act
    const merged = merge(input, stored, stored.id);

    // Assert
    expect(merged).toMatchObject({
      title: 'Replaced',
      previousCodes: [],
      assessments: [],
      enrolledCount: 42,
      createdBy: stored.createdBy,
      id: stored.id,
    });
    expect(merged).not.toHaveProperty('department');
  });
});

describe('warningsOf', () => {
  it('gives each stored soft-rule message its code, and OTHER to wording it does not know', () => {
    // Act
    const warnings = warningsOf(['A title is required', 'Something legacy once said']);

    // Assert
    expect(warnings).toEqual([
      { code: 'TITLE_REQUIRED', message: 'A title is required' },
      { code: 'OTHER', message: 'Something legacy once said' },
    ]);
  });
});
