// Fakes of the ports for the unit tests (plan 2, Task 5), and makeDeps, which wires them with a
// MemoryStore. Each fake records what the use cases did, and makeDeps returns the fakes with their
// own types (ruling F29), so a test reads deps.queue.runs, deps.jira.mirrored or calls
// deps.clock.advance(ms) without a cast.
import type { Language } from "../../engine";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import type { AttachmentInfo, GateState, IssueRef } from "../domain/types";
import type { Clock, Deps, Ids, IssueAccess, JiraGateway, JobQueue, Logger, MirrorMarks } from "../ports";
import { MemoryStore } from "./memoryStore";

export interface FakeJira extends JiraGateway {
  /** Every mirrorGate call, in order. */
  readonly mirrored: { issueId: string; gate: GateState; marks: MirrorMarks }[];
  /** Every attachText call, in order, with the attachment id it returned. */
  readonly attached: { issueId: string; filename: string; text: string; id: string }[];
}

/**
 * A Jira with the same `attachments` on every work item; downloadAttachment returns the bytes of
 * `files[id]` and throws for an id without an entry there (an attachment deleted or replaced).
 */
export function fakeJira(attachments: readonly AttachmentInfo[] = [], files: Readonly<Record<string, Uint8Array>> = {}): FakeJira {
  const mirrored: FakeJira["mirrored"] = [];
  const attached: FakeJira["attached"] = [];
  return {
    mirrored,
    attached,
    async listAttachments() {
      return attachments.map((a) => ({ ...a }));
    },
    async downloadAttachment(attachmentId) {
      const bytes = Object.hasOwn(files, attachmentId) ? files[attachmentId] : undefined;
      if (!bytes) throw new Error(`fakeJira: the attachment ${attachmentId} cannot be read`);
      return bytes.slice();
    },
    async mirrorGate(issueId, gate, marks) {
      mirrored.push({ issueId, gate: { ...gate }, marks: { ...marks } });
    },
    async attachText(issueId, filename, text) {
      const id = String(20000 + attached.length);
      attached.push({ issueId, filename, text, id });
      return id;
    },
  };
}

export interface FakeQueue extends JobQueue {
  /** The run ids of every enqueueRun call, in order. */
  readonly runs: string[];
  /** Every enqueueRecord call, in order. */
  readonly records: { runId: string; lang: Language; jobId: string }[];
}

export function fakeQueue(): FakeQueue {
  const runs: string[] = [];
  const records: FakeQueue["records"] = [];
  return {
    runs,
    records,
    async enqueueRun(runId) {
      runs.push(runId);
    },
    async enqueueRecord(runId, lang, jobId) {
      records.push({ runId, lang, jobId });
    },
  };
}

export interface FixedClock extends Clock {
  /** Moves the clock forward by `ms` milliseconds. */
  advance(ms: number): void;
}

/** A clock that stands at `iso` until advanced. */
export function fixedClock(iso = "2026-12-01T10:00:00.000Z"): FixedClock {
  let t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`fixedClock: not a time: ${iso}`);
  return {
    now: () => new Date(t).toISOString(),
    advance: (ms) => {
      t += ms;
    },
  };
}

/** Ids 1, 2, 3, ... as 32 lower-case hex characters, so that later ids compare greater. */
export function counterIds(): Ids {
  let n = 0;
  return { next: () => (n += 1).toString(16).padStart(32, "0") };
}

export interface FakeLog extends Logger {
  /** Every error logged, in order. */
  readonly entries: { event: string; fields: Record<string, string> }[];
}

/** A log that keeps what it is given and writes nothing. */
export function fakeLog(): FakeLog {
  const entries: FakeLog["entries"] = [];
  return {
    entries,
    error(event, fields) {
      entries.push({ event, fields: { ...fields } });
    },
  };
}

export interface FakeAccess extends IssueAccess {
  /** The argument of every browse call, in order. */
  readonly checked: string[];
  /** Work items (by id or key) the user may not browse: browse answers null. */
  readonly denied: Set<string>;
  /** Work items (by id or key) whose check throws, as a failing request would (the adapter answers null then; the use cases must cope too). */
  readonly failing: Set<string>;
}

/**
 * A user who may browse every work item except the denied ones (added in plan 2, Task 7). A granted
 * check of a work item in `issues` (named by its id or its key) answers that work item's ref, as Jira
 * does (plan 2, Task 12: the agent's actions name work items by key and read the store by the id);
 * any other granted check answers a ref that echoes the argument as id and key.
 */
export function fakeAccess(issues: readonly IssueRef[] = []): FakeAccess {
  const checked: string[] = [];
  const denied = new Set<string>();
  const failing = new Set<string>();
  return {
    checked,
    denied,
    failing,
    async browse(issueIdOrKey) {
      checked.push(issueIdOrKey);
      if (failing.has(issueIdOrKey)) throw new Error(`fakeAccess: the check of ${issueIdOrKey} failed`);
      if (denied.has(issueIdOrKey)) return null;
      const known = issues.find((i) => i.id === issueIdOrKey || i.key === issueIdOrKey);
      return known ? { ...known } : { id: issueIdOrKey, key: issueIdOrKey, projectId: "" };
    },
  };
}

export interface TestDeps extends Deps { store: MemoryStore; jira: FakeJira; queue: FakeQueue; clock: FixedClock; log: FakeLog; access: FakeAccess }

/**
 * A MemoryStore, a Jira without attachments, an empty queue, a clock at 2026-12-01T10:00:00.000Z,
 * counter ids, the bundled demo, a log that keeps its entries and a user who may browse every work
 * item; `over` replaces any of them.
 */
export function makeDeps(over: Partial<TestDeps> = {}): TestDeps {
  return {
    store: new MemoryStore(),
    jira: fakeJira(),
    queue: fakeQueue(),
    clock: fixedClock(),
    ids: counterIds(),
    demo: { old: DEMO_OLD, new: DEMO_NEW, fixed: DEMO_FIXED },
    log: fakeLog(),
    access: fakeAccess(),
    ...over,
  };
}
