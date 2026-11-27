// Fakes of the ports for the unit tests (plan 2, Task 5), and makeDeps, which wires them with a
// MemoryStore. Each fake records what the use cases did, and makeDeps returns the fakes with their
// own types (ruling F29), so a test reads deps.queue.runs, deps.jira.mirrored or calls
// deps.clock.advance(ms) without a cast.
import type { Language } from "../../engine";
import { DEMO_FIXED, DEMO_NEW, DEMO_OLD } from "../demo/demoWave";
import type { AttachmentInfo, GateState, IssueRef } from "../domain/types";
import type {
  Clock, ConfluenceGateway, Deps, Ids, IssueAccess, IssueHit, JiraGateway, JobQueue, Logger, MirrorMarks, PageHit, PageRef, SpaceInfo, UserSearch,
} from "../ports";
import { MemoryStore } from "./memoryStore";

export interface FakeJira extends JiraGateway {
  /** Every mirrorGate call, in order. */
  readonly mirrored: { issueId: string; gate: GateState; marks: MirrorMarks }[];
  /** Every attachText call, in order, with the attachment id it returned. */
  readonly attached: { issueId: string; filename: string; text: string; id: string }[];
  /** Every linkRecord call, in order (plan 3, Task 3). */
  readonly linked: { issueId: string; url: string; title: string; globalId: string }[];
}

/**
 * A Jira with the same `attachments` on every work item; downloadAttachment returns the bytes of
 * `files[id]` and throws for an id without an entry there (an attachment deleted or replaced).
 */
export function fakeJira(attachments: readonly AttachmentInfo[] = [], files: Readonly<Record<string, Uint8Array>> = {}): FakeJira {
  const mirrored: FakeJira["mirrored"] = [];
  const attached: FakeJira["attached"] = [];
  const linked: FakeJira["linked"] = [];
  return {
    mirrored,
    attached,
    linked,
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
    async linkRecord(issueId, url, title, globalId) {
      linked.push({ issueId, url, title, globalId });
    },
  };
}

export interface FakeQueue extends JobQueue {
  /** The run ids of every enqueueRun call, in order. */
  readonly runs: string[];
  /** Every enqueueRecord call, in order. */
  readonly records: { runId: string; lang: Language; jobId: string; projectId: string }[];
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
    async enqueueRecord(runId, lang, jobId, projectId) {
      records.push({ runId, lang, jobId, projectId });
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

export interface FakeConfluence extends ConfluenceGateway {
  /** Every createPage call that wrote a page, in order, with the page it made (ids 90001, 90002, ...). */
  readonly created: { spaceId: string; title: string; storageBody: string; id: string; url: string }[];
  /** Every updatePage call that wrote a version, in order, with the version it made (2 for the first update of a page). */
  readonly updated: { pageId: string; title: string; storageBody: string; message: string; version: number; url: string }[];
  /** Deletes a page this fake made, as a person can in Confluence (plan 3, Task 3): its update then answers 404, its title is free. */
  remove(pageId: string): void;
}

/** What fakeConfluence is made of: connected or not (default not), and writes that fail. */
export interface FakeConfluenceOptions { connected?: boolean; failCreate?: boolean; failUpdate?: boolean }

/**
 * A Confluence as the app (plan 3, Task 1): `connected` says whether it is connected (default false,
 * the Jira-only installation); createPage records the page and answers a new id, and refuses a title
 * that a current page of the space has (status 400, as Confluence keeps titles unique in a space; plan
 * 3, Task 3); updatePage records the next version of a page it made and throws with status 404 for any
 * other page (a page deleted or never made); `failCreate` and `failUpdate` make the writes throw, as a
 * refused or unreachable space does. A fake that is not connected still records what it is asked, so
 * that a test can assert that nothing was. findPageByTitle finds a current page this fake made, by
 * space and exact title.
 */
export function fakeConfluence(options: FakeConfluenceOptions = {}): FakeConfluence {
  const created: FakeConfluence["created"] = [];
  const updated: FakeConfluence["updated"] = [];
  const current = new Map<string, { spaceId: string; title: string; version: number }>();
  const url = (id: string): string => `https://example.atlassian.net/wiki/spaces/QA/pages/${id}`;
  return {
    created,
    updated,
    connected: () => options.connected === true,
    async createPage(spaceId, title, storageBody): Promise<PageRef> {
      if (options.failCreate) throw new Error(`fakeConfluence: the space ${spaceId} refused the page`);
      for (const page of current.values()) {
        if (page.spaceId === spaceId && page.title === title) {
          throw Object.assign(new Error(`fakeConfluence: a page with this title already exists in the space ${spaceId}`), { status: 400 });
        }
      }
      const id = String(90001 + created.length);
      created.push({ spaceId, title, storageBody, id, url: url(id) });
      current.set(id, { spaceId, title, version: 1 });
      return { id, url: url(id) };
    },
    async updatePage(pageId, title, storageBody, message): Promise<PageRef> {
      const page = current.get(pageId);
      if (options.failUpdate) throw new Error(`fakeConfluence: the page ${pageId} cannot be updated`);
      if (!page) throw Object.assign(new Error(`fakeConfluence: there is no page ${pageId}`), { status: 404 });
      page.version += 1;
      page.title = title;
      updated.push({ pageId, title, storageBody, message, version: page.version, url: url(pageId) });
      return { id: pageId, url: url(pageId) };
    },
    async findPageByTitle(spaceId, title): Promise<PageRef | null> {
      for (const [id, page] of current) if (page.spaceId === spaceId && page.title === title) return { id, url: url(id) };
      return null;
    },
    remove(pageId) {
      current.delete(pageId);
    },
  };
}

export interface FakeSearch extends UserSearch {
  /** Every call, in order: which search, its query ("" for listSpaces, the space id for canCreatePages) and its limit (0 for both). */
  readonly searched: { kind: "spaces" | "pages" | "issues" | "operations"; query: string; limit: number }[];
}

/**
 * What fakeSearch answers: the user's spaces, pages and work items, the spaces where the user may create
 * pages (`writable`; default: every space of `spaces`), and which searches fail.
 */
export interface FakeSearchOptions {
  spaces?: readonly SpaceInfo[]; pages?: readonly PageHit[]; issues?: readonly IssueHit[]; writable?: readonly string[];
  failSpaces?: boolean; failPages?: boolean; failIssues?: boolean; failWritable?: boolean;
}

/**
 * The searches of a user (plan 3, Task 1; ruling F5): listSpaces answers `spaces`, searchPages and
 * searchIssues the first `limit` of `pages` and `issues` whatever the query; canCreatePages (plan 3,
 * Task 3) whether the space is among `writable`; each `fail...` makes that call throw, as a refused or
 * unreachable request does (for canCreatePages: as a missing consent does, the one error the adapter
 * passes on). Every call is recorded.
 */
export function fakeSearch(options: FakeSearchOptions = {}): FakeSearch {
  const searched: FakeSearch["searched"] = [];
  return {
    searched,
    async listSpaces() {
      searched.push({ kind: "spaces", query: "", limit: 0 });
      if (options.failSpaces) throw new Error("fakeSearch: the spaces cannot be listed");
      return (options.spaces ?? []).map((sp) => ({ ...sp }));
    },
    async searchPages(cql, limit) {
      searched.push({ kind: "pages", query: cql, limit });
      if (options.failPages) throw new Error("fakeSearch: the page search failed");
      return (options.pages ?? []).slice(0, Math.max(0, limit)).map((p) => ({ ...p }));
    },
    async searchIssues(jql, limit) {
      searched.push({ kind: "issues", query: jql, limit });
      if (options.failIssues) throw new Error("fakeSearch: the work item search failed");
      return (options.issues ?? []).slice(0, Math.max(0, limit)).map((i) => ({ ...i }));
    },
    async canCreatePages(spaceId) {
      searched.push({ kind: "operations", query: spaceId, limit: 0 });
      if (options.failWritable) throw new Error("fakeSearch: the space's permitted operations cannot be read");
      return (options.writable ?? (options.spaces ?? []).map((sp) => sp.id)).includes(spaceId);
    },
  };
}

export interface TestDeps extends Deps {
  store: MemoryStore; jira: FakeJira; queue: FakeQueue; clock: FixedClock; log: FakeLog; access: FakeAccess; confluence: FakeConfluence; search: FakeSearch;
}

/**
 * A MemoryStore, a Jira without attachments, an empty queue, a clock at 2026-12-01T10:00:00.000Z,
 * counter ids, the bundled demo, a log that keeps its entries, a user who may browse every work item,
 * a Confluence that is not connected (plan 3's Global Constraints: the Jira-only installation is the
 * default) and a user whose searches find nothing; `over` replaces any of them.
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
    confluence: fakeConfluence(),
    search: fakeSearch(),
    ...over,
  };
}
