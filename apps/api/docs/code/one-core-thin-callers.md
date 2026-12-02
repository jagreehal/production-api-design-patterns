---
title: "One core, thin callers"
summary: "Why every business rule lives in one in-process core, and each app (HTTP, web, CLI) only translates its own input and output."
sidebar:
  order: 10
---

This part is about the shape of the code behind the HTTP API: where the rules live, how
functions get what they need, how failures travel as values, and how they turn into HTTP. Each
page takes one decision, shows the first attempt, and says what we kept and why.

**First attempt.** The HTTP API owns the rules. The CLI and the web app call the HTTP API.

```ts
// apps/web: the browser's server calls our own API over HTTP
const response = await fetch(`${API_URL}/v1/courses/${id}`, { headers: { authorization } });
```

You pay for that in three places. Each web request makes a second network hop. Each rule
depends on Express being up. A batch job or a queue consumer would have to fake HTTP requests to
save a course.

**What we kept.** Every rule lives in `@catalogue/core`. Each app maps its own input to a core call and
maps the result back to its own output.

```ts
// apps/api/src/server.ts
const core = await openCore(config);
const app = createApp({
  saveCourse: core.courses.save,
  updateCourse: core.courses.update,
  getCourse: core.courses.get,
  findCourses: core.courses.find,
  // ...
});

// apps/web/src/server/courses.ts: the same call, in-process
const result = await core.courses.get({ courseId: courseIdOf(data.id), user });
```

**Why.** The HTTP layer stays a translation: status codes, headers, JSON. You can read
`packages/core/src/courses/save-course.ts` and know every rule a save applies, with no Express in
sight. A fourth caller (a worker, a migration script) costs one file.
