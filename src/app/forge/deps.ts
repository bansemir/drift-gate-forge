// The Forge wiring of the ports (plan 2, Task 8). Until Task 9 the Jira gateway and the issue access
// are placeholders: the gateway's reads and its upload throw "not wired yet", its mirror is a logged
// no-op (ruling F3: the mirror is best effort, so an audit can finish `done` without it), and the
// access check denies every work item (fail closed: an object history then shows only the viewed
// work item's own runs).
import { SqlStore } from "../adapters/sqlStore";
import { ForgeJobQueue } from "../adapters/jobQueue";
import { consoleLog, randomIds, systemClock } from "../adapters/system";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import type { Deps, IssueAccess, JiraGateway } from "../ports";

const notWired = (what: string): Error => new Error(`Drift Gate: the Jira gateway is not wired yet (${what}; plan 2, Task 9)`);

/** The placeholder gateway of Task 8. */
export const notWiredJira: JiraGateway = {
  async listAttachments() {
    throw notWired("listAttachments");
  },
  async downloadAttachment() {
    throw notWired("downloadAttachment");
  },
  async mirrorGate(issueId, gate) {
    console.log(JSON.stringify({ event: "mirror_not_wired", issueId, status: gate.status, reason: gate.reason, runId: gate.runId ?? "" }));
  },
  async attachText() {
    throw notWired("attachText");
  },
};

/** The placeholder access check of Task 8: no work item may be browsed (Task 9 reads the issue as the user). */
export const denyAllAccess: IssueAccess = {
  async browse() {
    return null;
  },
};

/** The ports on Forge: the SQL store, the job queue, the system clock, random ids, the bundled demo and the function's log; `over` replaces any of them. */
export function makeForgeDeps(over: Partial<Deps> = {}): Deps {
  return {
    store: new SqlStore(),
    jira: notWiredJira,
    queue: new ForgeJobQueue(),
    clock: systemClock,
    ids: randomIds,
    demo: { old: DEMO_OLD, new: DEMO_NEW, fixed: DEMO_FIXED },
    log: consoleLog,
    access: denyAllAccess,
    ...over,
  };
}
