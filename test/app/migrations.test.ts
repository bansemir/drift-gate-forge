// The migration functions of plan 2, Task 8 without Forge: the trigger pushes one event with an
// object body and answers 204 (the scheduled trigger's success), and the runner holds the schema's
// migrations in order. @forge/events is replaced by a recording queue in this file only.
import { expect, test, vi } from "vitest";

const pushed = vi.hoisted(() => [] as { key: string; event: unknown }[]);
vi.mock("@forge/events", () => ({
  Queue: class {
    constructor(private readonly params: { key: string }) {}
    async push(event: unknown) {
      pushed.push({ key: this.params.key, event });
      return { jobId: "job-1" };
    }
  },
}));

import { enqueueMigration, MIGRATION_QUEUE, MIGRATIONS, migrations } from "../../src/app/forge/migrations";

test("the trigger pushes one event with an object body to the migration queue and answers 204", async () => {
  expect(await enqueueMigration()).toEqual({ statusCode: 204 });
  expect(pushed).toEqual([{ key: MIGRATION_QUEUE, event: { body: { kind: "migrate" } } }]);
});

test("the runner holds the schema's migrations, in order, once each", () => {
  expect(migrations.getEnqueued()).toEqual(MIGRATIONS.map(([name, statement]) => ({ name, statement })));
});
