// The Jira adapters of plan 2, Task 9 without Forge: ForgeJiraGateway (as the app), UserIssueAccess
// and readMyPermissions (as the user), each over a scripted request function that records every call.
// Which request function is used (asApp or asUser) is the constructor's default; these tests pin the
// paths, methods, headers, bodies and the reading of every answer.
import { NeedsAuthenticationError } from "@forge/api";
import type { APIResponse, RequestInit } from "@forge/api";
import { describe, expect, test } from "vitest";
import {
  encodeMultipart, ForgeJiraGateway, MIRROR_PROPERTY, readMyPermissions, readProjectAdmin, TEXT_MEDIA_TYPE, toAttachmentInfo, UserIssueAccess,
  type JiraRequest,
} from "../../src/app/adapters/jiraGateway";
import type { GateState } from "../../src/app/domain/types";
import { fakeLog, fixedClock } from "../../src/app/testing/fakes";

type Call = { path: string; init: RequestInit | undefined };

/** A request function that answers from `answers` in order (an Error is thrown) and records every call. */
function scripted(...answers: (Response | Error)[]): { calls: Call[]; request: JiraRequest } {
  const calls: Call[] = [];
  const request: JiraRequest = async (path, init) => {
    calls.push({ path: path.value, init });
    const a = answers.shift();
    if (a === undefined) throw new Error("scripted: no answer left");
    if (a instanceof Error) throw a;
    return a as unknown as APIResponse;
  };
  return { calls, request };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const empty = (status: number): Response => new Response(null, { status });

const GATE: GateState = { status: "blocked", reason: "fail_objects", runId: "r1", waveVerdict: "fail", fails: 6, rejected: 0, openReviews: 2 };
const NO_MARKS = { isDemo: false, identicalInputs: false } as const;

describe("ForgeJiraGateway (as the app)", () => {
  test("linkRecord posts one remote link with the global id, the relationship, the page's title and link; 201 and 200 both succeed (plan 3, Task 3)", async () => {
    const { calls, request } = scripted(json({ id: 10000, self: "s" }, 201), json({ id: 10000, self: "s" }, 200));
    const g = new ForgeJiraGateway({ request });
    const url = "https://x.atlassian.net/wiki/spaces/DGR/pages/4325377/Drift+Gate+record";
    await g.linkRecord("10001", url, "Drift Gate record \u2014 GEC-1", "drift-gate-record-r1");
    await g.linkRecord("10001", url, "Drift Gate record \u2014 GEC-1", "drift-gate-record-r1");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.path).toBe("/rest/api/3/issue/10001/remotelink");
    expect(calls[0]!.init).toMatchObject({ method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" } });
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
      globalId: "drift-gate-record-r1", relationship: "Drift Gate record", object: { url, title: "Drift Gate record \u2014 GEC-1" },
    });
  });

  test("linkRecord throws with Jira's status and text on any other status (no Link issues permission, a work item the app cannot see)", async () => {
    await expect(new ForgeJiraGateway({ request: scripted(json({ errorMessages: ["No Link Issue Permission for issue '10001'."] }, 403)).request })
      .linkRecord("10001", "https://x/p", "T", "g")).rejects.toThrow(/Jira remote link of 10001: HTTP 403 .*No Link Issue Permission/);
    await expect(new ForgeJiraGateway({ request: scripted(empty(404)).request }).linkRecord("10001", "https://x/p", "T", "g")).rejects.toThrow(/HTTP 404/);
  });

  test("listAttachments reads the issue's attachment field and maps every well-formed entry", async () => {
    const { calls, request } = scripted(json({
      id: "10001", key: "CCR-1",
      fields: {
        attachment: [
          { id: "20001", filename: "before.zip", size: 9500, created: "2026-11-23T01:00:00.000+0000", mimeType: "application/zip" },
          { id: 20002, filename: "after.zip", size: 9600, created: 1764000000000 },
          { id: "20003", filename: "no-size.zip" },
          { filename: "no-id.zip", size: 1 },
          { id: "20004", filename: 7, size: 1 },
          { id: "20005", filename: "negative.zip", size: -1 },
          null,
        ],
      },
    }));
    const list = await new ForgeJiraGateway({ request }).listAttachments("10001");
    expect(list).toEqual([
      { id: "20001", filename: "before.zip", size: 9500, created: "2026-11-23T01:00:00.000+0000" },
      { id: "20002", filename: "after.zip", size: 9600, created: new Date(1764000000000).toISOString() },
    ]);
    expect(calls).toEqual([{ path: "/rest/api/3/issue/10001?fields=attachment", init: { headers: { Accept: "application/json" } } }]);
  });

  test("listAttachments answers no attachments for an issue without the field, and throws on any status but 200", async () => {
    expect(await new ForgeJiraGateway({ request: scripted(json({ id: "10001", fields: {} })).request }).listAttachments("10001")).toEqual([]);
    await expect(new ForgeJiraGateway({ request: scripted(json({ errorMessages: ["Issue does not exist"] }, 404)).request }).listAttachments("10001"))
      .rejects.toThrow(/HTTP 404.*Issue does not exist/);
  });

  test("downloadAttachment reads the content without a redirect and answers the bytes; any status but 200 throws", async () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]);
    const { calls, request } = scripted(new Response(bytes, { status: 200 }), empty(404), empty(303));
    const g = new ForgeJiraGateway({ request });
    expect(await g.downloadAttachment("20001")).toEqual(bytes);
    await expect(g.downloadAttachment("20001")).rejects.toThrow(/HTTP 404/);
    await expect(g.downloadAttachment("20001")).rejects.toThrow(/HTTP 303/);
    expect(calls.map((c) => c.path)).toEqual(Array(3).fill("/rest/api/3/attachment/content/20001?redirect=false"));
    expect(calls[0]!.init).toBeUndefined();
  });

  test("mirrorGate puts the gate's fields, the run's marks and the clock's time into the issue property aiGate", async () => {
    const { calls, request } = scripted(empty(201), empty(200), json({ errorMessages: ["no"] }, 403));
    const g = new ForgeJiraGateway({ request, clock: fixedClock("2026-11-23T02:00:00.000Z") });
    await g.mirrorGate("10001", GATE, { isDemo: true, identicalInputs: false });
    await g.mirrorGate("10001", { ...GATE, runId: null, waveVerdict: null }, { isDemo: false, identicalInputs: true });
    await expect(g.mirrorGate("10001", GATE, NO_MARKS)).rejects.toThrow(/HTTP 403/);
    expect(MIRROR_PROPERTY).toBe("aiGate");
    expect(calls[0]!.path).toBe("/rest/api/3/issue/10001/properties/aiGate");
    expect(calls[0]!.init).toMatchObject({ method: "PUT", headers: { "Content-Type": "application/json", Accept: "application/json" } });
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({
      status: "blocked", reason: "fail_objects", runId: "r1", waveVerdict: "fail", fails: 6, rejected: 0, openReviews: 2, isDemo: true, identicalInputs: false,
      updatedAt: "2026-11-23T02:00:00.000Z",
    });
    // the brief's eight fields in its order, the two marks of the final fix wave (I1 (b)) before the time
    expect(Object.keys(JSON.parse(String(calls[1]!.init!.body)))).toEqual([
      "status", "reason", "runId", "waveVerdict", "fails", "rejected", "openReviews", "isDemo", "identicalInputs", "updatedAt",
    ]);
    expect(JSON.parse(String(calls[1]!.init!.body))).toMatchObject({ runId: null, waveVerdict: null, isDemo: false, identicalInputs: true });
  });

  test("issueForKey resolves a key to the work item's id and project as the app, and throws on any other answer (plan 2, Task 11; the project since the final fix wave)", async () => {
    const { calls, request } = scripted(
      json({ id: "10001", key: "CCR-1", fields: { project: { id: "10202", key: "CCR" } } }), json({ id: "10002", fields: {} }),
      json({ errorMessages: ["gone"] }, 404), json({ key: "CCR-1" }), json({ id: "" }),
    );
    const g = new ForgeJiraGateway({ request });
    expect(await g.issueForKey("CCR-1")).toEqual({ id: "10001", projectId: "10202" });
    expect(await g.issueForKey("CCR-2")).toEqual({ id: "10002", projectId: null });
    await expect(g.issueForKey("CCR-1")).rejects.toThrow(/HTTP 404/);
    await expect(g.issueForKey("CCR-1")).rejects.toThrow(/names no id/);
    await expect(g.issueForKey("CCR-1")).rejects.toThrow(/names no id/);
    expect(calls[0]).toEqual({ path: "/rest/api/3/issue/CCR-1?fields=project", init: { headers: { Accept: "application/json" } } });
  });

  test("writeMirrorValue puts the value as it is, and throws on a refusal", async () => {
    const { calls, request } = scripted(empty(200), empty(403));
    const g = new ForgeJiraGateway({ request });
    await g.writeMirrorValue("10001", { status: "cleared" });
    await expect(g.writeMirrorValue("10001", { status: "cleared" })).rejects.toThrow(/HTTP 403/);
    expect(calls[0]!.path).toBe("/rest/api/3/issue/10001/properties/aiGate");
    expect(calls[0]!.init).toMatchObject({ method: "PUT" });
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ status: "cleared" });
  });

  test("readMirror answers the property's value, null for a work item without it, and throws on another status", async () => {
    const value = { status: "none", reason: "no_run" };
    const { calls, request } = scripted(json({ key: "aiGate", value }), json({ errorMessages: ["not found"] }, 404), empty(401));
    const g = new ForgeJiraGateway({ request });
    expect(await g.readMirror("10001")).toEqual(value);
    expect(await g.readMirror("10001")).toBeNull();
    await expect(g.readMirror("10001")).rejects.toThrow(/HTTP 401/);
    expect(calls[0]).toEqual({ path: "/rest/api/3/issue/10001/properties/aiGate", init: { headers: { Accept: "application/json" } } });
  });

  test("attachText (buffer) posts one multipart file `file` with its own boundary, no-check token and the text as UTF-8", async () => {
    const text = "# Record\n\nGr\u00fc\u00dfe, \u00e4\u00f6\u00fc.\n";
    const { calls, request } = scripted(json([{ id: "30001", filename: "r.md", size: 30, created: 1764000000000, mimeType: "text/markdown" }]));
    expect(await new ForgeJiraGateway({ request }).attachText("10001", "r.md", text)).toBe("30001");
    expect(calls).toHaveLength(1);
    const { path, init } = calls[0]!;
    expect(path).toBe("/rest/api/3/issue/10001/attachments");
    expect(init!.method).toBe("POST");
    expect(init!.headers).toMatchObject({ Accept: "application/json", "X-Atlassian-Token": "no-check" });
    const contentType = init!.headers!["Content-Type"]!;
    expect(contentType).toMatch(/^multipart\/form-data; boundary=\S+$/);
    expect(init!.body).toBeInstanceOf(ArrayBuffer);
    // the body parses back as a form whose one field `file` is the text, its name and media type
    const form = await new Response(init!.body as ArrayBuffer, { headers: { "content-type": contentType } }).formData();
    expect([...form.keys()]).toEqual(["file"]);
    const file = form.get("file") as File;
    expect(file.name).toBe("r.md");
    expect(file.type).toBe(TEXT_MEDIA_TYPE);
    expect(await file.text()).toBe(text);
    const raw = new TextDecoder().decode(init!.body as ArrayBuffer);
    expect(raw).toContain('Content-Disposition: form-data; name="file"; filename="r.md"');
    expect(raw).toContain("Content-Type: text/markdown; charset=utf-8");
  });

  test("attachText (formdata) passes the FormData itself and sets no Content-Type, so that the fetch writes the boundary", async () => {
    const { calls, request } = scripted(json([{ id: "30002", filename: "r.md", size: 3, created: "2026-11-23T02:00:00.000Z" }]));
    expect(await new ForgeJiraGateway({ request, upload: "formdata" }).attachText("10001", "r.md", "abc")).toBe("30002");
    const init = calls[0]!.init!;
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Accept: "application/json", "X-Atlassian-Token": "no-check" });
    expect(init.body).toBeInstanceOf(FormData);
    const file = (init.body as unknown as FormData).get("file") as File;
    expect([file.name, file.type, await file.text()]).toEqual(["r.md", TEXT_MEDIA_TYPE, "abc"]);
  });

  test("attachText throws on any status but 200 and on an answer that names no attachment", async () => {
    const g = (r: Response) => new ForgeJiraGateway({ request: scripted(r).request });
    await expect(g(json({ errorMessages: ["too large"] }, 413)).attachText("10001", "r.md", "x")).rejects.toThrow(/HTTP 413.*too large/);
    await expect(g(empty(403)).attachText("10001", "r.md", "x")).rejects.toThrow(/HTTP 403/);
    await expect(g(json([])).attachText("10001", "r.md", "x")).rejects.toThrow(/names no attachment/);
    await expect(g(json({ id: "1" })).attachText("10001", "r.md", "x")).rejects.toThrow(/names no attachment/);
  });

  test("a path parameter that tries to leave its segment is refused before any request (Forge's route guard)", async () => {
    const { calls, request } = scripted(json({}));
    const g = new ForgeJiraGateway({ request });
    await expect(g.listAttachments("../10001")).rejects.toThrow(/path manipulation/);
    await expect(g.mirrorGate("10001/comment", GATE, NO_MARKS)).rejects.toThrow(/path manipulation/);
    await expect(g.downloadAttachment("1?x=1")).rejects.toThrow(/path manipulation/);
    expect(calls).toEqual([]);
  });

  test("encodeMultipart and toAttachmentInfo", async () => {
    const { body, contentType } = await encodeMultipart("a.md", "x");
    expect(contentType).toMatch(/^multipart\/form-data; boundary=/);
    expect(body.byteLength).toBeGreaterThan(0);
    expect(toAttachmentInfo({ id: "1", filename: "a.zip", size: 0, created: null })).toEqual({ id: "1", filename: "a.zip", size: 0, created: "" });
    expect(toAttachmentInfo([])).toBeNull();
    expect(toAttachmentInfo({ id: "", filename: "a.zip", size: 1 })).toBeNull();
    expect(toAttachmentInfo({ id: "1", filename: "a.zip", size: Number.POSITIVE_INFINITY })).toBeNull();
  });
});

describe("UserIssueAccess (as the user)", () => {
  test("a 200 that names an id answers the ref; the path asks for the project only", async () => {
    const { calls, request } = scripted(json({ id: "10002", key: "SAP-2", fields: { project: { id: "10000", key: "SAP" } } }));
    const log = fakeLog();
    expect(await new UserIssueAccess(request, log).browse("10002")).toEqual({ id: "10002", key: "SAP-2", projectId: "10000" });
    expect(calls).toEqual([{ path: "/rest/api/3/issue/10002?fields=project", init: { headers: { Accept: "application/json" } } }]);
    expect(log.entries).toEqual([]);
  });

  test("anything but an explicit 200 with a string id answers null: other statuses, bodies without an id, exceptions", async () => {
    const answers: (Response | Error)[] = [
      json({ errorMessages: ["You do not have the permission to see the specified issue."] }, 403),
      json({ errorMessages: ["Issue does not exist or you do not have permission to see it."] }, 404),
      empty(401), empty(204), json({ id: "10002" }, 201),
      json({}), json({ id: 10002, key: "SAP-2" }), json({ id: "" }), json([{ id: "10002" }]), new Response("not json", { status: 200 }),
      new Error("fetch failed"), new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key"),
    ];
    const count = answers.length;
    const log = fakeLog();
    const access = new UserIssueAccess(scripted(...answers).request, log);
    for (let i = 0; i < count; i += 1) expect(await access.browse("10002"), `answer ${i}`).toBeNull();
    // a ref without a key or project still has its id (the history needs only the id)
    expect(await new UserIssueAccess(scripted(json({ id: "10002" })).request, fakeLog()).browse("10002")).toEqual({ id: "10002", key: "", projectId: "" });
    // every null is logged with the work item asked about: a status, or the error (plan 2, Task 12; ruling F18)
    expect(log.entries.map((e) => `${e.event} ${e.fields.status ?? e.fields.errorName}`)).toEqual([
      "access_check_denied 403", "access_check_denied 404", "access_check_denied 401", "access_check_denied 204", "access_check_denied 201",
      "access_check_denied 200 without an id", "access_check_denied 200 without an id", "access_check_denied 200 without an id",
      "access_check_denied 200 without an id", "access_check_error SyntaxError", "access_check_error Error", "access_check_error NEEDS_AUTHENTICATION_ERR",
    ]);
    expect(log.entries.every((e) => e.fields.issue === "10002")).toBe(true);
    expect(log.entries.at(-2)!.fields).toMatchObject({ errorMessage: "fetch failed" });
    // no answer body reaches the log
    expect(JSON.stringify(log.entries)).not.toContain("permission to see");
  });

  test("a path parameter that tries to leave its segment answers null without a request", async () => {
    const { calls, request } = scripted(json({ id: "1" }));
    const log = fakeLog();
    expect(await new UserIssueAccess(request, log).browse("../../rest/api/3/myself")).toBeNull();
    expect(calls).toEqual([]);
    expect(log.entries.map((e) => e.event)).toEqual(["access_check_error"]);
  });
});

describe("readMyPermissions (as the user)", () => {
  const perms = (edit: unknown, transition: unknown) => json({
    permissions: {
      EDIT_ISSUES: { id: "12", key: "EDIT_ISSUES", type: "PROJECT", havePermission: edit },
      TRANSITION_ISSUES: { id: "46", key: "TRANSITION_ISSUES", type: "PROJECT", havePermission: transition },
    },
  });

  test("asks mypermissions for the work item's EDIT_ISSUES and TRANSITION_ISSUES and reads havePermission", async () => {
    const { calls, request } = scripted(perms(true, true), perms(true, false), perms(false, true));
    expect(await readMyPermissions("10001", request)).toEqual({ canEdit: true, canTransition: true, error: null });
    expect(await readMyPermissions("10001", request)).toEqual({ canEdit: true, canTransition: false, error: null });
    expect(await readMyPermissions("10001", request)).toEqual({ canEdit: false, canTransition: true, error: null });
    expect(calls[0]).toEqual({
      path: "/rest/api/3/mypermissions?issueId=10001&permissions=EDIT_ISSUES,TRANSITION_ISSUES", init: { headers: { Accept: "application/json" } },
    });
  });

  test("only `havePermission: true` grants: a string, a missing entry or another body denies", async () => {
    const request = scripted(perms("true", 1), json({ permissions: {} }), json({}), json({ permissions: [] })).request;
    for (let i = 0; i < 4; i += 1) expect(await readMyPermissions("10001", request)).toEqual({ canEdit: false, canTransition: false, error: null });
  });

  test("another status or an exception denies both and reports why; a missing consent is passed on", async () => {
    expect(await readMyPermissions("10001", scripted(json({ errorMessages: ["bad"] }, 400)).request)).toMatchObject({ canEdit: false, canTransition: false, error: "HTTP 400" });
    expect(await readMyPermissions("10001", scripted(empty(404)).request)).toMatchObject({ canEdit: false, canTransition: false, error: "HTTP 404" });
    expect(await readMyPermissions("10001", scripted(new TypeError("fetch failed")).request)).toEqual({ canEdit: false, canTransition: false, error: "TypeError: fetch failed" });
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    await expect(readMyPermissions("10001", scripted(consent).request)).rejects.toBe(consent);
  });
});

describe("readProjectAdmin (as the user; plan 2, Task 13)", () => {
  const admin = (have: unknown) => json({ permissions: { ADMINISTER_PROJECTS: { id: "23", key: "ADMINISTER_PROJECTS", type: "PROJECT", havePermission: have } } });

  test("asks mypermissions for the project's ADMINISTER_PROJECTS and the global ADMINISTER in one request; each is true only for `havePermission: true`", async () => {
    const { calls, request } = scripted(
      admin(true), admin(false), admin("true"), json({ permissions: {} }), json([]),
      json({ permissions: { ADMINISTER_PROJECTS: { havePermission: false }, ADMINISTER: { havePermission: true } } }),
    );
    expect(await readProjectAdmin("10000", request)).toEqual({ administerProjects: true, administerJira: false, answer: "ADMINISTER_PROJECTS=true ADMINISTER=missing", error: null });
    expect(await readProjectAdmin("10000", request)).toEqual({ administerProjects: false, administerJira: false, answer: "ADMINISTER_PROJECTS=false ADMINISTER=missing", error: null });
    expect(await readProjectAdmin("10000", request)).toEqual({ administerProjects: false, administerJira: false, answer: "ADMINISTER_PROJECTS=other ADMINISTER=missing", error: null });
    for (let i = 0; i < 2; i += 1) {
      expect(await readProjectAdmin("10000", request)).toEqual({ administerProjects: false, administerJira: false, answer: "ADMINISTER_PROJECTS=missing ADMINISTER=missing", error: null });
    }
    // a Jira administrator without the project permission (the site's admin, SITE step 5)
    expect(await readProjectAdmin("10000", request)).toEqual({ administerProjects: false, administerJira: true, answer: "ADMINISTER_PROJECTS=false ADMINISTER=true", error: null });
    expect(calls[0]).toEqual({
      path: "/rest/api/3/mypermissions?projectId=10000&permissions=ADMINISTER_PROJECTS,ADMINISTER", init: { headers: { Accept: "application/json" } },
    });
  });

  test("another status or an exception denies and reports why; a missing consent is passed on; the project id is encoded", async () => {
    expect(await readProjectAdmin("10000", scripted(empty(403)).request)).toEqual({ administerProjects: false, administerJira: false, answer: "", error: "HTTP 403" });
    expect(await readProjectAdmin("10000", scripted(new TypeError("fetch failed")).request))
      .toEqual({ administerProjects: false, administerJira: false, answer: "", error: "TypeError: fetch failed" });
    const string = scripted(json({ permissions: { ADMINISTER_PROJECTS: { havePermission: "true" }, ADMINISTER: { havePermission: 1 } } })).request;
    expect(await readProjectAdmin("10000", string)).toEqual({ administerProjects: false, administerJira: false, answer: "ADMINISTER_PROJECTS=other ADMINISTER=other", error: null });
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    await expect(readProjectAdmin("10000", scripted(consent).request)).rejects.toBe(consent);
    const { calls, request } = scripted(admin(true));
    await readProjectAdmin("1&permissions=ADMINISTER", request);
    expect(calls[0]!.path).toBe("/rest/api/3/mypermissions?projectId=1%26permissions%3DADMINISTER&permissions=ADMINISTER_PROJECTS,ADMINISTER");
  });
});
