import { useState } from 'react';
import { createFileRoute, useNavigate, useRouter } from '@tanstack/react-router';
import { signIn, signOut } from '../server/courses.ts';

export const Route = createFileRoute('/')({ component: Home });

/** Sign in with the same token the API and the CLI take, then open a course by id. */
function Home() {
  const navigate = useNavigate();
  const router = useRouter();
  const [token, setToken] = useState('');
  const [courseId, setCourseId] = useState('');

  return (
    <main>
      <h1>Courses</h1>
      <p>
        This page's server functions call <code>@catalogue/core</code> directly, not the API. Get a
        token with <code>pnpm --filter @catalogue/api dev-token &lt;institutionId&gt;</code>.
      </p>

      <form
        onSubmit={async (event) => {
          event.preventDefault();
          await signIn({ data: { token } });
          await router.invalidate();
        }}
      >
        <label>
          Token
          <textarea
            rows={3}
            value={token}
            onChange={(event) => setToken(event.target.value)}
            required
          />
        </label>
        <button type="submit">Sign in</button>{' '}
        <button type="button" onClick={async () => signOut()}>
          Sign out
        </button>
      </form>

      <form
        onSubmit={async (event) => {
          event.preventDefault();
          await navigate({ to: '/courses/$id', params: { id: courseId.trim() } });
        }}
      >
        <label>
          Course id
          <input value={courseId} onChange={(event) => setCourseId(event.target.value)} required />
        </label>
        <button type="submit">Open</button>
      </form>
    </main>
  );
}
