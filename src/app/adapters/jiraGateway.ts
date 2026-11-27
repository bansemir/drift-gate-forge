// The Jira adapters (plan 2, Task 9): the JiraGateway port on Jira's REST API as the app, the
// IssueAccess port as the user, and the user's own permissions on a work item as the user.
//
// - ForgeJiraGateway: every call `api.asApp()` (the brief; the consumer has no user, and the panel's
//   reads of the viewed work item's attachments need none). Attachments of a work item, the bytes of
//   one, the mirror (the issue property `aiGate`, ruling F3; the store stays the truth), a text file
//   attached to the work item (multipart/form-data, field `file`, header `X-Atlassian-Token: no-check`),
//   and since plan 3, Task 3 the remote link to the record's Confluence page (`POST
//   /rest/api/3/issue/{id}/remotelink`, scope write:jira-work; created or, by its `globalId`, updated;
//   it needs the "Browse projects" and "Link issues" permissions and issue linking switched on).
// - UserIssueAccess: may the user of the current invocation (a resolver or a Rovo action) browse a work
//   item? Read as the user (`api.asUser()`, never as the app), a ref only on an explicit 200 that names
//   an id; null on any other status and on any exception, each logged (plan 2, Task 7's security fix;
//   the Task 9 carry; the log since Task 12). Built per invocation; a queue consumer has no user and
//   never gets one.
// - readMyPermissions: EDIT_ISSUES and TRANSITION_ISSUES of the user on a work item, through
//   `GET /rest/api/3/mypermissions` as the user (digest 7.4), for the resolvers' actorFor.
// - readProjectAdmin (plan 2, Task 13): ADMINISTER_PROJECTS of the user on a project and the global
//   ADMINISTER, through the same endpoint as the user, for the settings resolvers' projectAdminFor.
//
// Paths are built with `route` (Forge's path guard). The request functions are injected, so that the
// unit tests (test/app/jiraGateway.test.ts) run without Forge.
import api, { NeedsAuthenticationError, route } from "@forge/api";
import type { APIResponse, RequestInit, Route } from "@forge/api";
import type { AttachmentInfo, GateState, IssueRef } from "../domain/types";
import type { Clock, IssueAccess, JiraGateway, Logger, MirrorMarks } from "../ports";
import { consoleLog, systemClock } from "./system";

/** A product request of `@forge/api`: `api.asApp().requestJira` or `api.asUser().requestJira`. */
export type JiraRequest = (path: Route, init?: RequestInit) => Promise<APIResponse>;

/** The issue property the gate is mirrored to (spec 5.3; the store is the truth). */
export const MIRROR_PROPERTY = "aiGate";

/**
 * The value of the issue property `aiGate`: the gate's fields, the current run's marks (final fix
 * wave, I1 (b): `isDemo`, the bundled demo; `identicalInputs`, a done run on two identical archives)
 * and when they were written. manifest.yml's `jira:entityProperty` module indexes it for JQL (M6).
 */
export interface MirrorValue {
  status: GateState["status"]; reason: GateState["reason"]; runId: string | null; waveVerdict: GateState["waveVerdict"];
  fails: number; rejected: number; openReviews: number; isDemo: boolean; identicalInputs: boolean; updatedAt: string;
}

/**
 * How attachText sends its multipart body (the Task 9 site check decides; ruling F10):
 * - `buffer`: the runtime's global FormData encoded to bytes by `new Response(form)`, sent as an
 *   ArrayBuffer with its own `Content-Type: multipart/form-data; boundary=...` (the digest's
 *   getBuffer/getHeaders form, without the form-data package; ruling F29). The typed form.
 * - `formdata`: the FormData object itself as the body (the REST reference's Forge sample, `body: form`),
 *   so that the fetch writes the boundary; outside the typings of `RequestInit.body`.
 */
export type UploadVariant = "buffer" | "formdata";

/** The text file's media type (the brief: text/markdown; the charset, as the German record is UTF-8). */
export const TEXT_MEDIA_TYPE = "text/markdown; charset=utf-8";

const asApp: JiraRequest = (path, init) => api.asApp().requestJira(path, init);
const asUser: JiraRequest = (path, init) => api.asUser().requestJira(path, init);

/** At most this many characters of an error response go into an error message (Jira's own error text, never archive content). */
const ERROR_BODY_CHARS = 300;

const httpStatus = (res: APIResponse): string => (res.statusText ? `HTTP ${res.status} ${res.statusText}` : `HTTP ${res.status}`);

async function failure(what: string, res: APIResponse): Promise<Error> {
  let body = "";
  try {
    body = (await res.text()).slice(0, ERROR_BODY_CHARS);
  } catch {
    body = "";
  }
  return new Error(`Jira ${what}: ${httpStatus(res)}${body === "" ? "" : ` ${body}`}`);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * One attachment as the port has it, or null for an entry that lacks a string id or file name or a
 * finite size (such an entry cannot be chosen: fail closed). Jira writes `created` as an ISO string in
 * an issue's fields and as epoch milliseconds in the answer of an upload; both become ISO strings.
 */
export function toAttachmentInfo(a: unknown): AttachmentInfo | null {
  if (!isObject(a)) return null;
  const id = typeof a.id === "string" || typeof a.id === "number" ? String(a.id) : "";
  const size = typeof a.size === "number" ? a.size : Number.NaN;
  if (id === "" || typeof a.filename !== "string" || !Number.isFinite(size) || size < 0) return null;
  let created = "";
  if (typeof a.created === "string") created = a.created;
  else if (typeof a.created === "number" && Number.isFinite(a.created)) created = new Date(a.created).toISOString();
  return { id, filename: a.filename, size, created };
}

/** The multipart body of one file in the field `file`, as bytes with their content type (variant `buffer`). */
export async function encodeMultipart(filename: string, text: string): Promise<{ body: ArrayBuffer; contentType: string }> {
  const form = textForm(filename, text);
  const encoded = new Response(form);
  const contentType = encoded.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data; boundary=")) throw new Error(`the runtime encoded the form as ${JSON.stringify(contentType)}`);
  return { body: await encoded.arrayBuffer(), contentType };
}

function textForm(filename: string, text: string): FormData {
  const form = new FormData();
  form.append("file", new Blob([text], { type: TEXT_MEDIA_TYPE }), filename);
  return form;
}

export interface ForgeJiraGatewayOptions { request?: JiraRequest; clock?: Clock; upload?: UploadVariant }

/** The JiraGateway on Jira's REST API v3, every call as the app. */
export class ForgeJiraGateway implements JiraGateway {
  private readonly request: JiraRequest;
  private readonly clock: Clock;
  private readonly upload: UploadVariant;

  constructor(options: ForgeJiraGatewayOptions = {}) {
    this.request = options.request ?? asApp;
    this.clock = options.clock ?? systemClock;
    this.upload = options.upload ?? "buffer";
  }

  /** `GET /rest/api/3/issue/{id}?fields=attachment`; throws on any status but 200. */
  async listAttachments(issueId: string): Promise<AttachmentInfo[]> {
    const res = await this.request(route`/rest/api/3/issue/${issueId}?fields=attachment`, { headers: { Accept: "application/json" } });
    if (res.status !== 200) throw await failure(`attachments of ${issueId}`, res);
    const body: unknown = await res.json();
    const list = isObject(body) && isObject(body.fields) && Array.isArray(body.fields.attachment) ? body.fields.attachment : [];
    return list.map(toAttachmentInfo).filter((a): a is AttachmentInfo => a !== null);
  }

  /** `GET /rest/api/3/attachment/content/{id}?redirect=false` (the bytes, no redirect); throws on any status but 200. */
  async downloadAttachment(attachmentId: string): Promise<Uint8Array> {
    const res = await this.request(route`/rest/api/3/attachment/content/${attachmentId}?redirect=false`);
    if (res.status !== 200) throw await failure(`attachment ${attachmentId}`, res);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** `PUT /rest/api/3/issue/{id}/properties/aiGate` with the gate, the run's marks and the clock's time; throws on any status but 200 and 201. */
  async mirrorGate(issueId: string, gate: GateState, marks: MirrorMarks): Promise<void> {
    const value: MirrorValue = {
      status: gate.status, reason: gate.reason, runId: gate.runId, waveVerdict: gate.waveVerdict,
      fails: gate.fails, rejected: gate.rejected, openReviews: gate.openReviews,
      isDemo: marks.isDemo === true, identicalInputs: marks.identicalInputs === true, updatedAt: this.clock.now(),
    };
    await this.putMirror(issueId, value);
  }

  private async putMirror(issueId: string, value: unknown): Promise<void> {
    const res = await this.request(route`/rest/api/3/issue/${issueId}/properties/${MIRROR_PROPERTY}`, {
      method: "PUT", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(value),
    });
    if (res.status !== 200 && res.status !== 201) throw await failure(`mirror of ${issueId}`, res);
  }

  /**
   * Writes `value` as it is to the mirror property. Not part of the port: only the dev-only `diag`
   * check `forgeMirror` uses it (Task 11), to show on the site that the workflow validator reads the
   * store and ignores this property.
   */
  async writeMirrorValue(issueId: string, value: unknown): Promise<void> {
    await this.putMirror(issueId, value);
  }

  /**
   * The id and the project of the work item with the key `issueKey` (`GET
   * /rest/api/3/issue/{key}?fields=project`, as the app; the project since the final fix wave, I1, so
   * that the validator applies the work item's own project's "Allow demo runs"). Not part of the port:
   * the workflow validator's payload carries the key only, and the store is keyed by the id. Throws on
   * any status but 200 and on an answer without a string id; a missing project id is null (the run's
   * project then decides).
   */
  async issueForKey(issueKey: string): Promise<{ id: string; projectId: string | null }> {
    const res = await this.request(route`/rest/api/3/issue/${issueKey}?fields=project`, { headers: { Accept: "application/json" } });
    if (res.status !== 200) throw await failure(`work item ${issueKey}`, res);
    const body: unknown = await res.json();
    if (!isObject(body) || typeof body.id !== "string" || body.id === "") throw new Error(`Jira work item ${issueKey}: the answer names no id`);
    const project = isObject(body.fields) && isObject(body.fields.project) ? body.fields.project : {};
    return { id: body.id, projectId: typeof project.id === "string" && project.id !== "" ? project.id : null };
  }

  /**
   * The mirror's value as Jira holds it, or null when the work item has no such property (404).
   * Not part of the port: the dev-only `diag` reads it back on the site (Task 9).
   */
  async readMirror(issueId: string): Promise<unknown> {
    const res = await this.request(route`/rest/api/3/issue/${issueId}/properties/${MIRROR_PROPERTY}`, { headers: { Accept: "application/json" } });
    if (res.status === 404) return null;
    if (res.status !== 200) throw await failure(`mirror of ${issueId}`, res);
    const body: unknown = await res.json();
    return isObject(body) ? (body.value ?? null) : null;
  }

  /**
   * `POST /rest/api/3/issue/{id}/attachments`: the text as one file `filename` of TEXT_MEDIA_TYPE in
   * the multipart field `file`, with `X-Atlassian-Token: no-check`, sent in this gateway's upload
   * variant. Returns the new attachment's id; throws on any status but 200, and on an answer without
   * an attachment id.
   */
  async attachText(issueId: string, filename: string, text: string): Promise<string> {
    const headers: Record<string, string> = { Accept: "application/json", "X-Atlassian-Token": "no-check" };
    let body: RequestInit["body"];
    if (this.upload === "buffer") {
      const encoded = await encodeMultipart(filename, text);
      headers["Content-Type"] = encoded.contentType;
      body = encoded.body;
    } else {
      // the documented sample's form: the fetch encodes the FormData and sets the boundary itself
      body = textForm(filename, text) as unknown as RequestInit["body"];
    }
    const res = await this.request(route`/rest/api/3/issue/${issueId}/attachments`, { method: "POST", headers, body });
    if (res.status !== 200) throw await failure(`upload to ${issueId}`, res);
    const answer: unknown = await res.json();
    const first = Array.isArray(answer) ? toAttachmentInfo(answer[0]) : null;
    if (!first) throw new Error(`Jira upload to ${issueId}: the answer names no attachment`);
    return first.id;
  }

  /**
   * `POST /rest/api/3/issue/{id}/remotelink` with `globalId`, the relationship RECORD_RELATIONSHIP and
   * the object's `url` and `title` (live REST reference, Create or update remote issue link: "If a
   * globalId is provided and a remote issue link with that global ID is found it is updated"; any field
   * not sent is set to null). 201 (created) and 200 (updated) succeed; any other status throws with
   * Jira's own error text.
   */
  async linkRecord(issueId: string, url: string, title: string, globalId: string): Promise<void> {
    const res = await this.request(route`/rest/api/3/issue/${issueId}/remotelink`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ globalId, relationship: RECORD_RELATIONSHIP, object: { url, title } }),
    });
    if (res.status !== 200 && res.status !== 201) throw await failure(`remote link of ${issueId}`, res);
  }
}

/** The relationship of the record page's remote link, which Jira shows as the link's group: the product's name, like the page title, in every language. */
export const RECORD_RELATIONSHIP = "Drift Gate record";

/**
 * The IssueAccess of the user of the current invocation (a resolver or a Rovo action): `GET
 * /rest/api/3/issue/{idOrKey}?fields=project` as the user. A ref only on an explicit 200 whose body
 * names a string id (and key); null on any other status (403, 404, ...) and on any exception, a
 * refused consent included: the history then leaves the work item out and the agent refuses (fail
 * closed), and actorFor, which runs first in every resolver, is where a missing consent reaches the
 * platform. Each null is logged with the id or key asked about (ruling F18; plan 2, Task 12, so that
 * the site can tell Jira's 404 from a request that could not be made as the user): another status as
 * `access_check_denied` with the status, an exception as `access_check_error` with its name, message
 * and stack. Never anything of the answer's body.
 */
export class UserIssueAccess implements IssueAccess {
  constructor(
    private readonly request: JiraRequest = asUser,
    private readonly log: Logger = consoleLog,
  ) {}

  async browse(issueIdOrKey: string): Promise<IssueRef | null> {
    try {
      const res = await this.request(route`/rest/api/3/issue/${issueIdOrKey}?fields=project`, { headers: { Accept: "application/json" } });
      if (res.status !== 200) {
        this.log.error("access_check_denied", { issue: issueIdOrKey, status: String(res.status) });
        return null;
      }
      const body: unknown = await res.json();
      if (!isObject(body) || typeof body.id !== "string" || body.id === "") {
        this.log.error("access_check_denied", { issue: issueIdOrKey, status: "200 without an id" });
        return null;
      }
      const project = isObject(body.fields) && isObject(body.fields.project) ? body.fields.project : {};
      return { id: body.id, key: typeof body.key === "string" ? body.key : "", projectId: typeof project.id === "string" ? project.id : "" };
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      this.log.error("access_check_error", { issue: issueIdOrKey, errorName: e.name, errorMessage: e.message, errorStack: e.stack ?? "" });
      return null;
    }
  }
}

/** The two permissions an actor needs (spec 5.3 item 4). */
export interface WorkItemPermissions { canEdit: boolean; canTransition: boolean }

/** What a failed permission read reports, so that the resolver can log it (ruling F18). */
export type PermissionReadResult = WorkItemPermissions & { error: string | null };

const NO_PERMISSIONS: WorkItemPermissions = { canEdit: false, canTransition: false };

/**
 * EDIT_ISSUES and TRANSITION_ISSUES of the user on the work item `issueId`, through
 * `GET /rest/api/3/mypermissions?issueId=...&permissions=EDIT_ISSUES,TRANSITION_ISSUES` as the user.
 * Each is true only when the answer is a 200 that says `havePermission: true` for it. Any other status,
 * body or exception gives both false with the reason in `error`; a missing consent (Forge's
 * NeedsAuthenticationError) is rethrown, so that the platform asks the user to allow access.
 */
export async function readMyPermissions(issueId: string, request: JiraRequest = asUser): Promise<PermissionReadResult> {
  try {
    const res = await request(route`/rest/api/3/mypermissions?issueId=${issueId}&permissions=EDIT_ISSUES,TRANSITION_ISSUES`, {
      headers: { Accept: "application/json" },
    });
    if (res.status !== 200) return { ...NO_PERMISSIONS, error: httpStatus(res) };
    const body: unknown = await res.json();
    const perms = isObject(body) && isObject(body.permissions) ? body.permissions : {};
    const has = (key: string): boolean => isObject(perms[key]) && (perms[key] as Record<string, unknown>).havePermission === true;
    return { canEdit: has("EDIT_ISSUES"), canTransition: has("TRANSITION_ISSUES"), error: null };
  } catch (err) {
    if (err instanceof NeedsAuthenticationError) throw err;
    return { ...NO_PERMISSIONS, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  }
}

/**
 * What a project permission read reports: ADMINISTER_PROJECTS on the project, the global ADMINISTER
 * (Jira administrator), a summary of the answer for the log (`answer`: each permission asked for and
 * `true`, `false`, `missing` or `other`; the permission data of Jira's answer, nothing else of it; ""
 * when there was no 200 answer), and the reason of a failed read (ruling F18).
 */
export interface ProjectAdminReadResult { administerProjects: boolean; administerJira: boolean; answer: string; error: string | null }

/** The permissions the project admin read asks for, in one request (ruling P22: either one lets a person change the settings). */
const PROJECT_ADMIN_PERMISSIONS = ["ADMINISTER_PROJECTS", "ADMINISTER"] as const;

/**
 * ADMINISTER_PROJECTS of the user on the project `projectId` and the global ADMINISTER (plan 2, Task
 * 13: who may change the project's settings), through one
 * `GET /rest/api/3/mypermissions?projectId=...&permissions=ADMINISTER_PROJECTS,ADMINISTER` as the user
 * (scope read:jira-work, as for readMyPermissions). Each flag is true only when the answer is a 200
 * that says `havePermission: true` for it; any other status, body or exception gives both false with
 * the reason in `error`; a missing consent is rethrown, so that the platform asks the user to allow
 * access.
 */
export async function readProjectAdmin(projectId: string, request: JiraRequest = asUser): Promise<ProjectAdminReadResult> {
  try {
    const res = await request(route`/rest/api/3/mypermissions?projectId=${projectId}&permissions=ADMINISTER_PROJECTS,ADMINISTER`, {
      headers: { Accept: "application/json" },
    });
    if (res.status !== 200) return { administerProjects: false, administerJira: false, answer: "", error: httpStatus(res) };
    const body: unknown = await res.json();
    const perms = isObject(body) && isObject(body.permissions) ? body.permissions : {};
    const state = (key: string): string => {
      const p = perms[key];
      if (!isObject(p)) return "missing";
      return p.havePermission === true ? "true" : p.havePermission === false ? "false" : "other";
    };
    const answer = PROJECT_ADMIN_PERMISSIONS.map((k) => `${k}=${state(k)}`).join(" ");
    return { administerProjects: state("ADMINISTER_PROJECTS") === "true", administerJira: state("ADMINISTER") === "true", answer, error: null };
  } catch (err) {
    if (err instanceof NeedsAuthenticationError) throw err;
    return { administerProjects: false, administerJira: false, answer: "", error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  }
}
