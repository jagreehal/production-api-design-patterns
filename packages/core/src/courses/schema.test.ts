import { describe, expect, it } from 'vitest';
import { buildInstitution, buildCourse, seededFaker } from '../seed/builders.ts';
import { COURSE_LIMITS, Course, CourseInput } from './schema.ts';

describe('CourseInput and Course', () => {
  // Rules that bind what a caller sends (the CLI parses CourseInput directly), not what is stored.
  it.each([
    ['a negative weight', { assessments: [{ name: 'Exam', weight: -10 }] }],
    ['a weight over 100', { assessments: [{ name: 'Exam', weight: 120 }] }],
    ['a title over the limit', { title: 'x'.repeat(COURSE_LIMITS.text + 1) }],
    [
      'too many previousCodes',
      { previousCodes: Array.from({ length: COURSE_LIMITS.previousCodes + 1 }, String) },
    ],
  ])('refuses %s as input but reads it from a stored course', (_case, fields) => {
    // Arrange
    const f = seededFaker(7);
    const stored = { ...buildCourse(f, buildInstitution(f)), ...fields };

    // Act
    const input = CourseInput.safeParse(stored);
    const course = Course.safeParse(stored);

    // Assert
    expect(input.success).toBe(false);
    expect(course.success).toBe(true);
  });
});
