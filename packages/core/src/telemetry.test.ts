import { createStringRedactor } from 'autotel';
import { describe, expect, it } from 'vitest';
import { ATTRIBUTE_REDACTOR } from './telemetry.ts';

const redact = createStringRedactor(ATTRIBUTE_REDACTOR);

describe('ATTRIBUTE_REDACTOR', () => {
  it.each([
    [
      'Key (institution_id, code)=(0193a1f0-2b3c-7d4e-8f5a-6b7c8d9e0f1a, SECRET1) already exists.',
      'Key (institution_id, code)=([REDACTED]) already exists.',
    ],
    ['invalid input syntax for type uuid: "SECRET-ID"', 'for type uuid: "[REDACTED]"'],
  ])('keeps the row values in Postgres error text out of telemetry: %s', (text, kept) => {
    const redacted = redact(text);

    expect(redacted).not.toMatch(/SECRET/);
    expect(redacted).toContain(kept);
  });

  it('keeps the shape of an error without values', () => {
    expect(
      redact('duplicate key value violates unique constraint "courses_institution_code_key"'),
    ).toBe('duplicate key value violates unique constraint "courses_institution_code_key"');
  });
});
