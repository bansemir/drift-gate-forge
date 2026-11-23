// The Forge wiring of the ports (plan 2, Task 8; the Jira gateway since Task 9). The Jira gateway works
// as the app (adapters/jiraGateway.ts). The issue access check defaults to one that denies every work
// item: a queue consumer, the workflow validator and anything else without a user must never get an
// asUser check, so only the resolvers and the Rovo actions replace it, per invocation, with the user's
// (UserIssueAccess; resolvers.ts, actions.ts).
import { ForgeJiraGateway } from "../adapters/jiraGateway";
import { SqlStore } from "../adapters/sqlStore";
import { ForgeJobQueue } from "../adapters/jobQueue";
import { consoleLog, randomIds, systemClock } from "../adapters/system";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import type { Deps, IssueAccess } from "../ports";

/** The access check of an invocation without a user: no work item may be browsed (fail closed). */
export const denyAllAccess: IssueAccess = {
  async browse() {
    return null;
  },
};

/**
 * The ports on Forge: the SQL store, the Jira gateway as the app, the job queue, the system clock,
 * random ids, the bundled demo, the function's log and the deny-all access check; `over` replaces any
 * of them (the resolvers and the actions pass the user's access check).
 */
export function makeForgeDeps(over: Partial<Deps> = {}): Deps {
  return {
    store: new SqlStore(),
    jira: new ForgeJiraGateway(),
    queue: new ForgeJobQueue(),
    clock: systemClock,
    ids: randomIds,
    demo: { old: DEMO_OLD, new: DEMO_NEW, fixed: DEMO_FIXED },
    log: consoleLog,
    access: denyAllAccess,
    ...over,
  };
}
