// Load test for /v1/courses. Needs a running course-catalogue-api and a seeded database:
//   pnpm seed university-catalogue && pnpm dev
//   INSTITUTION_ID=<an institution id from the seed output> TOKEN=$(pnpm -s dev-token <that institution id>) pnpm load
// Plain JS so it runs on any k6 (TypeScript needs k6 0.52+).
import http from 'k6/http';
import { check, fail } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';

const INSTITUTION_ID =
  __ENV.INSTITUTION_ID || fail('set INSTITUTION_ID to a seeded institution id');

const COURSES = Number(__ENV.COURSES || 20);

const TOKEN = __ENV.TOKEN || fail('set TOKEN: pnpm -s dev-token <INSTITUTION_ID>');

const HEADERS = {
  'content-type': 'application/json',
  authorization: `Bearer ${TOKEN}`,
};

export const options = {
  scenarios: {
    courses: {
      executor: 'ramping-vus',
      stages: [
        { duration: '20s', target: Number(__ENV.VUS || 20) },
        { duration: __ENV.DURATION || '1m', target: Number(__ENV.VUS || 20) },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:GET /v1/courses/:id}': ['p(95)<200'],
    // A replace runs every rule and a transaction of three writes.
    'http_req_duration{name:PUT /v1/courses/:id}': ['p(95)<500'],
  },
};

/** Courses of our own to read and replace, so the run never collides with seeded course codes. */
export function setup() {
  const ids = [];

  for (let i = 0; i < COURSES; i++) {
    const res = http.post(
      `${BASE_URL}/v1/courses`,
      JSON.stringify({ institutionId: INSTITUTION_ID, title: `k6 course ${i}`, credits: 15 }),
      { headers: Object.assign({}, HEADERS, { 'idempotency-key': `k6-setup-${Date.now()}-${i}` }) },
    );

    if (res.status !== 201) {
      fail(`setup: POST /v1/courses returned ${res.status}: ${res.body}`);
    }

    ids.push(res.json('course.id'));
  }

  return { ids };
}

// 80% reads, 20% read-then-replace, the way an institution edits.
export default function ({ ids }) {
  const id = ids[Math.floor(Math.random() * ids.length)];

  const read = http.get(`${BASE_URL}/v1/courses/${id}`, {
    headers: HEADERS,
    tags: { name: 'GET /v1/courses/:id' },
  });

  check(read, { 'GET 200': (r) => r.status === 200 });

  if (Math.random() < 0.8) {
    return;
  }

  const res = http.put(
    `${BASE_URL}/v1/courses/${id}`,
    JSON.stringify({ institutionId: INSTITUTION_ID, title: `k6 ${__VU}-${__ITER}`, credits: 15 }),
    {
      headers: Object.assign({}, HEADERS, { 'if-match': read.headers['Etag'] }),
      tags: { name: 'PUT /v1/courses/:id' },
      // Two VUs editing the same course from the same read: the second gets 412, as designed.
      responseCallback: http.expectedStatuses(200, 412),
    },
  );

  check(res, {
    'PUT 200 or 412': (r) => r.status === 200 || r.status === 412,
    'PUT not stale': (r) => r.status === 200,
  });
}
