import { useState } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { getCourse, updateCourse } from '../server/courses.ts';
import type { Refused, CourseView } from '../server/courses.ts';

export const Route = createFileRoute('/courses/$id')({
  loader: ({ params }) => getCourse({ data: { id: params.id } }),
  component: CoursePage,
});

const isRefused = (value: CourseView | Refused): value is Refused => 'error' in value;

function CoursePage() {
  const loaded = Route.useLoaderData();

  return isRefused(loaded) ? <Problem error={loaded.error} /> : <CourseEditor loaded={loaded} />;
}

/** The core's course, and a form whose save goes through the core's rules. */
function CourseEditor({ loaded }: { loaded: CourseView }) {
  const [course, setCourse] = useState(loaded);

  const [fields, setFields] = useState({
    title: loaded.title,
    department: loaded.department,
    code: loaded.code,
  });

  const [refused, setRefused] = useState<Refused['error'] | undefined>();

  const input = (name: keyof typeof fields) => (
    <input
      value={fields[name]}
      onChange={(event) => setFields({ ...fields, [name]: event.target.value })}
    />
  );

  return (
    <main>
      <h1>{course.title === '' ? 'Untitled course' : course.title}</h1>
      <p>
        <code>{course.id}</code> · institution <code>{course.institutionId}</code> · version{' '}
        <code>{course.version}</code>
      </p>

      {course.warnings.length > 0 && (
        <div className="warn">Saved, but not valid: {course.warnings.join(', ')}</div>
      )}
      {refused && <Problem error={refused} />}

      <form
        onSubmit={async (event) => {
          event.preventDefault();

          const result = await updateCourse({
            // If-Match, as the API takes it: a save by anyone since this read is refused.
            data: { id: course.id, version: course.version, changes: fields },
          });

          if (isRefused(result)) {
            setRefused(result.error);
          } else {
            setRefused(undefined);
            setCourse(result);
          }
        }}
      >
        <label>Title {input('title')}</label>
        <label>Department {input('department')}</label>
        <label>Code {input('code')}</label>
        <button type="submit">Save</button>
      </form>
    </main>
  );
}

function Problem({ error }: { error: Refused['error'] }) {
  return (
    <div className="error" role="alert">
      <strong>{error.type}</strong>: {error.message}
      {Array.isArray(error.violations) && (
        <ul>
          {error.violations.map((violation: { code: string; message: string }) => (
            <li key={violation.code}>{violation.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
