---
title: "Generate the OpenAPI document, then test it"
summary: "Why the OpenAPI document is generated from the same Zod schemas that validate requests, committed, and checked by a test so it cannot drift."
sidebar:
  order: 10
---

This part is about the contract: the OpenAPI document clients, generators and agents read. It
covers where the document comes from, what it must say to be useful, what `/v1` promises as it
changes, and the conventions the earlier parts add up to.

**First attempt.** Write `openapi.yaml` by hand next to the code.

The YAML and the code drift. A field gets added to the handler and not to the document, and a
generated client silently drops it.

**What we kept.** express-zod-api builds the document from the same Zod schemas that validate
requests. `pnpm -C apps/api contracts` writes it to `apps/api/contracts/openapi.json`, and a test
fails when the committed file differs from what the code produces.

```ts
// apps/api/src/http/contract.test.ts
it('matches the routing, so docs and drift checks see what the API serves (run pnpm contracts)', () => {
  expect(readFileSync(CONTRACT_PATH, 'utf8')).toBe(contractText());
});
```

**Why.** The schemas cannot drift from the handlers, because they are the handlers' input
validation. The committed file makes every contract change a reviewable diff, and a
breaking-change check compares it against the base branch (see
[Compatibility](./compatibility.md)).
