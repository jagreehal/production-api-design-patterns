import { describe, expect, it } from 'vitest';
import { buildInstitution, buildCourse, seededFaker } from '@catalogue/core/seed';
import { COURSE_LIMITS, Course, CourseInput } from '@catalogue/core';
import { CourseBody, toCourseView } from './course-contract.ts';

describe('course contract (HTTP to core)', () => {
  it('maps every body field onto a core input field, so a core rename fails here, not in production', () => {
    // Act
    const unmapped = Object.keys(CourseBody.shape).filter((key) => !(key in CourseInput.shape));

    // Assert
    expect(unmapped).toEqual([]);
  });

  it('keeps fields the core holds but the contract does not name out of the response', () => {
    // Arrange
    const f = seededFaker(3);

    const course = {
      ...buildCourse(f, buildInstitution(f)),
      enrolledCount: 42,
      roomBookings: ['B12'],
    };

    // Act
    const view = toCourseView(course);

    // Assert
    expect(view).not.toHaveProperty('enrolledCount');
    expect(view).not.toHaveProperty('roomBookings');
    expect(view.id).toBe(course.id);
  });

  it('sends timestamps as ISO 8601, and leaves them out when legacy stored none', () => {
    // Arrange
    const f = seededFaker(6);
    const built = buildCourse(f, buildInstitution(f));
    const createdAt = new Date('2026-06-01T09:30:00.000Z');
    const updatedAt = new Date('2026-06-01T09:30:04.512Z');

    // Act
    const view = toCourseView({ ...built, createdAt, updatedAt });
    const legacy = toCourseView(built);

    // Assert
    expect(view).toMatchObject({
      createdAt: '2026-06-01T09:30:00.000Z',
      updatedAt: '2026-06-01T09:30:04.512Z',
    });
    expect(legacy.createdAt).toBeUndefined(); // and JSON leaves it out
    expect(CourseBody.parse(view)).not.toHaveProperty('updatedAt'); // a PUT of a GET body drops them
  });

  it.each([
    ['a top-level operator', { $where: 'sleep(1000)' }],
    ['a nested operator', { rules: { $where: 'sleep(1000)' } }],
    ['an operator inside an array', { grades: [{ min: 1 }, { $set: { min: 100 } }] }],
    ['a dotted key, nested', { rules: { 'a.b': 1 } }],
    ['a prototype key, nested', { rules: JSON.parse('{"__proto__": {"admin": true}}') }],
  ])('refuses a prerequisite with %s, at any depth', (_case, prerequisite) => {
    // Act
    const result = CourseBody.safeParse({
      institutionId: '00000000-0000-4000-8000-aaaaaaaaaaaa',
      prerequisites: [prerequisite],
    });

    // Assert
    expect(result.success).toBe(false);
  });

  it('keeps a prerequisite whose nested fields are ordinary', () => {
    // Arrange
    const prerequisite = { courseId: 'c1', rules: { minimumGrade: 'C', grades: [{ min: 50 }] } };

    // Act
    const body = CourseBody.parse({
      institutionId: '00000000-0000-4000-8000-aaaaaaaaaaaa',
      prerequisites: [prerequisite],
    });

    // Assert
    expect(body.prerequisites).toEqual([prerequisite]);
  });

  const long = 'x'.repeat(COURSE_LIMITS.text + 1);

  const tooManyPreviousCodes = Array.from(
    { length: COURSE_LIMITS.previousCodes + 1 },
    (_, i) => `OLD${i}`,
  );

  // Each row breaks one rule that binds new input only. Legacy may have stored any of them.
  const legacyOnly = [
    ['negative credits', { credits: -1 }],
    ['a dotted prerequisite key', { prerequisites: [{ 'a.b': 1 }] }],
    ['a negative weight', { assessments: [{ name: 'Exam', weight: -10 }] }],
    ['a weight over 100', { assessments: [{ name: 'Exam', weight: 120 }] }],
    ['a title over the limit', { title: long }],
    ['a department over the limit', { department: long }],
    [
      'a previous code over the limit',
      { previousCodes: ['x'.repeat(COURSE_LIMITS.identifier + 1)] },
    ],
    ['more previous codes than the limit', { previousCodes: tooManyPreviousCodes }],
  ] as const;

  it.each(legacyOnly)('refuses %s in a save', (_case, fields) => {
    // Act
    const result = CourseBody.safeParse({
      institutionId: '00000000-0000-4000-8000-aaaaaaaaaaaa',
      ...fields,
    });

    // Assert
    expect(result.success).toBe(false);
  });

  it.each(legacyOnly)(
    'still reads a legacy course with %s, and refuses it sent back',
    (_case, fields) => {
      // Arrange
      const f = seededFaker(5);
      const legacy = { ...buildCourse(f, buildInstitution(f)), ...fields };

      // Act
      const view = toCourseView(Course.parse(legacy));

      // Assert
      expect(view).toMatchObject(fields);
      expect(CourseBody.safeParse(view).success).toBe(false);
    },
  );

  it('accepts a save at every limit', () => {
    // Act
    const result = CourseBody.safeParse({
      institutionId: '00000000-0000-4000-8000-aaaaaaaaaaaa',
      title: 'x'.repeat(COURSE_LIMITS.text),
      previousCodes: tooManyPreviousCodes.slice(1),
      assessments: [
        { name: 'Exam', weight: 100 },
        { name: 'Quiz', weight: 0 },
      ],
      credits: 0,
    });

    // Assert
    expect(result.success).toBe(true);
  });
});
