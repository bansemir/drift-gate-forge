// The Forge wiring of the ports (plan 2, Task 8; the Jira gateway since Task 9; Confluence and the
// user's searches since plan 3, Task 1). The Jira gateway and the Confluence gateway work as the app
// (adapters/jiraGateway.ts, adapters/confluenceGateway.ts). The issue access check and the user's
// searches default to ones that deny everything: a queue consumer, the workflow validator and
// anything else without a user must never get an asUser call, so only the resolvers (and, for the
// access check, the Rovo actions) replace them, per invocation, with the user's (UserIssueAccess,
// ForgeUserSearch; resolvers.ts, actions.ts; ruling F5).
import { ForgeConfluenceGateway } from "../adapters/confluenceGateway";
import { ForgeJiraGateway } from "../adapters/jiraGateway";
import { SqlStore } from "../adapters/sqlStore";
import { ForgeJobQueue } from "../adapters/jobQueue";
import { consoleLog, randomIds, systemClock } from "../adapters/system";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import { noUserError, type Deps, type IssueAccess, type UserSearch } from "../ports";

/** The access check of an invocation without a user: no work item may be browsed (fail closed). */
export const denyAllAccess: IssueAccess = {
  async browse() {
    return null;
  },
};

/**
 * The searches of an invocation without a user (plan 3, Task 1; ruling F5): every search refuses with
 * the NO_USER error (since plan 3, Task 6: an empty answer would read as "nothing found"), and no page
 * may be created anywhere (fail closed).
 */
export const denyAllSearch: UserSearch = {
  async listSpaces() {
    throw noUserError("listSpaces");
  },
  async searchPages() {
    throw noUserError("searchPages");
  },
  async searchIssues() {
    throw noUserError("searchIssues");
  },
  async canCreatePages() {
    return false;
  },
};

/**
 * The ports on Forge: the SQL store, the Jira gateway as the app, the job queue, the system clock,
 * random ids, the bundled demo, the function's log, the deny-all access check, the Confluence gateway
 * as the app and the deny-all searches; `over` replaces any of them (the resolvers pass the user's
 * access check and searches, the actions the user's access check).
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
    confluence: new ForgeConfluenceGateway(),
    search: denyAllSearch,
    ...over,
  };
}
