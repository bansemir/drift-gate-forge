// Fixed scenarios for the acceptance record (plan 3, Task 2; preflight ruling F1): every branch of
// the record's own sections (each notice, the run lines with and without a demo step and a written
// time, every gate reason the scenarios reach, the decisions table with its wave-ack label, its
// self-approval and replaced notes and a decision outside the type, the hashes, the engine report
// whole and its absence) in both languages. test/app/record-page.test.ts renders them as Markdown and
// pins the digest of the result, so that factoring the record model out of domain/record.ts provably
// leaves the Markdown record byte-identical; the same scenarios feed the page's tests.
import { fitHeaderForStorage } from "../../src/app/domain/storageFit";
import type { RecordOptions } from "../../src/app/domain/record";
import type { Decision, ObjectResult, Run } from "../../src/app/domain/types";
import { makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { decide } from "../../src/app/usecases/decide";
import { executeRun } from "../../src/app/usecases/executeRun";
import { getPanelState } from "../../src/app/usecases/panel";
import { startDemoRun } from "../../src/app/usecases/startRun";
import { defaultWaveConfig } from "../../src/engine";
import type { Language } from "../../src/engine";

/** One call of a record builder: its inputs, named. */
export interface RecordScenario {
  name: string;
  run: Run;
  objects: ObjectResult[];
  decisions: Decision[];
  lang: Language;
  options: RecordOptions;
}

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
const alice = { accountId: "alice", canEdit: true, canTransition: true };
const bob = { accountId: "bob", canEdit: true, canTransition: true };
const ALLOWED = { demoRunsAllowed: true, independentApproval: true } as const;
const LANGS = ["en", "de"] as const;

/** The stored run with its header, its object results in seq order and its decisions, as exportRecord reads them. */
export async function storedRun(deps: TestDeps, runId: string): Promise<{ run: Run; objects: ObjectResult[]; decisions: Decision[] }> {
  const run = { ...(await deps.store.getRun(runId))!, auditHeader: await deps.store.getRunHeader(runId) };
  const objects: ObjectResult[] = [];
  for (const r of await deps.store.listObjectRows(runId)) objects.push((await deps.store.getObjectResult(runId, r.objType, r.objName))!);
  return { run, objects, decisions: await deps.store.listDecisions(runId) };
}

/** A done demo run of `step` on a fresh set of fakes. */
export async function demoRun(step: 1 | 2 = 1): Promise<{ deps: TestDeps; runId: string }> {
  const deps = makeDeps();
  const runId = ((await startDemoRun(deps, alice, issue, step)) as { runId: string }).runId;
  await executeRun(deps, runId);
  return { deps, runId };
}

/** A done run on attachments with one PASS object, the fields of record.test.ts's baseRun. */
export function plainRun(over: Partial<Run> = {}): Run {
  return {
    id: "r".repeat(32), issueId: "10001", issueKey: "SAP-1", projectId: "10000", status: "done", isDemo: false, demoStep: null,
    startedBy: "alice", startedAt: "2026-12-01T10:00:00.000Z", claimedAt: "2026-12-01T10:00:00.000Z", finishedAt: "2026-12-01T10:00:01.000Z",
    config: defaultWaveConfig(), oldAttachmentId: "1", newAttachmentId: "2", oldName: "before.zip", newName: "after.zip",
    sha256Old: "a".repeat(64), sha256New: "b".repeat(64), identicalInputs: false, catalogVersion: "c", engineVersion: "e", waveVerdict: "pass",
    auditHeader: {
      wave_name: "wave", producer_declared: "unknown", wave_verdict: "pass",
      stats: { objects_total: 1, objects_changed: 0, objects_new: 0, objects_deleted: 0, objects_unchanged: 1, objects_not_audited: 1, findings_fail: 0, findings_review: 0, findings_info: 0 },
      policy_result: { profile_name: "default", dropped: [] },
      footer: { app_version: "e", rule_catalog_version: "c", input_sha256_old: "a".repeat(64), input_sha256_new: "a".repeat(64), timestamp_utc: "t", serializer_warnings_en: [], serializer_warnings_de: [] },
    },
    objectsTotal: 1, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId: null, recordPageUrl: null, recordNotice: "", ...over,
  };
}

/** An inventory entry that the engine does not audit, as record.test.ts's objectResult. */
export function unknownObject(runId: string, seq: number, objName: string, over: Partial<ObjectResult> = {}): ObjectResult {
  return {
    runId, seq, objType: "UNKNOWN", objName, change: "unchanged", verdict: "pass", fails: 0, reviews: 0, infos: 0, notAudited: true, fileHashOld: "", fileHashNew: "", findingsHash: "",
    truncated: false,
    audit: {
      obj_type: "UNKNOWN", obj_name: objName, change: "unchanged", verdict: "pass", findings: [], format_drift: [], containers: [], files_old: [objName],
      files_new: [objName], not_audited_reason_en: "Not an audited type.", not_audited_reason_de: "Kein gepr\u00fcfter Typ.",
    },
    ...over,
  };
}

/** Every scenario, in a fixed order. */
export async function recordScenarios(): Promise<RecordScenario[]> {
  const out: RecordScenario[] = [];
  const add = (name: string, s: { run: Run; objects: ObjectResult[]; decisions: Decision[] }, options: RecordOptions, langs: readonly Language[] = LANGS): void => {
    for (const lang of langs) out.push({ name: `${name} (${lang})`, run: s.run, objects: s.objects, decisions: s.decisions, lang, options });
  };

  // demo step 1 with decisions: a self-approval, an approval replaced by a later rejection, a comment with a pipe
  const one = await demoRun(1);
  const reviews = (await getPanelState(one.deps, alice, issue)).objects.filter((o) => o.verdict === "review");
  await decide(one.deps, alice, issue, { runId: one.runId, objType: reviews[1]!.objType, objName: reviews[1]!.objName, decision: "approved", comment: "checked with | pipe" });
  await decide(one.deps, bob, issue, { runId: one.runId, objType: reviews[0]!.objType, objName: reviews[0]!.objName, decision: "approved", comment: "" });
  one.deps.clock.advance(1000);
  await decide(one.deps, bob, issue, { runId: one.runId, objType: reviews[0]!.objType, objName: reviews[0]!.objName, decision: "rejected", comment: "on second thought" });
  const s1 = await storedRun(one.deps, one.runId);
  add("demo step 1, decided", s1, { rules: ALLOWED, writtenAt: one.deps.clock.now() });
  add("demo step 1, superseded, demo runs off", s1, { rules: { demoRunsAllowed: false, independentApproval: true }, superseded: true });

  // demo step 2 without decisions
  const two = await demoRun(2);
  add("demo step 2, no decisions", await storedRun(two.deps, two.runId), { rules: ALLOWED });
  const rejected = (await getPanelState(two.deps, bob, issue)).objects.find((o) => o.verdict === "review")!;
  await decide(two.deps, bob, issue, { runId: two.runId, objType: rejected.objType, objName: rejected.objName, decision: "rejected", comment: "" });
  add("demo step 2, one rejected", await storedRun(two.deps, two.runId), { rules: ALLOWED });

  // identical inputs, nothing audited, shortened for storage, the wave acknowledged; then not acknowledged
  const ident = plainRun({ identicalInputs: true, sha256Old: "a".repeat(64), sha256New: "a".repeat(64) });
  const ack: Decision = { id: "d1", runId: ident.id, objType: "UNKNOWN", objName: "", decision: "approved", accountId: "bob", decidedAt: "t", comment: "", selfApproval: false, carriedFrom: null };
  const readme = unknownObject(ident.id, 0, "src/readme|`x`.txt", { truncated: true });
  add("identical, nothing audited, acknowledged", { run: ident, objects: [readme], decisions: [ack] }, { rules: ALLOWED });
  add("nothing audited, not acknowledged", { run: plainRun(), objects: [{ ...readme, truncated: false }], decisions: [] }, { rules: ALLOWED });

  // a failed run with and without its error text, a queued run, a done run without a stored header
  add("failed with error", { run: plainRun({ status: "failed", auditHeader: null, errorCode: "result_too_large", errorEn: "Too large. Object: CLAS <Z|X>\nnext", errorDe: "Zu gro\u00df. Objekt: CLAS <Z|X>" }), objects: [], decisions: [] }, { rules: ALLOWED });
  add("failed without error", { run: plainRun({ status: "failed", auditHeader: null, errorCode: "x" }), objects: [], decisions: [] }, { rules: ALLOWED });
  add("queued", { run: plainRun({ status: "queued", auditHeader: null, finishedAt: null, objectsTotal: null }), objects: [], decisions: [] }, { rules: ALLOWED });
  add("done without header, empty values", { run: plainRun({ auditHeader: null, startedBy: "", oldName: "", catalogVersion: "" }), objects: [], decisions: [] }, { rules: ALLOWED });

  // hostile names and comments, an account id with markup, a decision outside the type
  const evil = "ZCL_```EVIL\n| x | y |\n## Decisions\n<b>bold</b> [link](http://e) \\ \u202eRLO";
  const target = s1.objects.find((o) => o.verdict === "review")!;
  const objects = s1.objects.map((o) => (o === target ? { ...o, objName: evil, audit: { ...o.audit, obj_name: evil } } : o));
  const decisions: Decision[] = [
    { id: "d1", runId: s1.run.id, objType: target.objType, objName: evil, decision: "approved", accountId: "bob|`x`", decidedAt: "2026-12-01T10:05:00.000Z",
      comment: "```\nfence | pipe\r\n<i>it</i> `tick` \\ end", selfApproval: false, carriedFrom: null },
    { id: "d2", runId: s1.run.id, objType: target.objType, objName: evil, decision: "maybe" as Decision["decision"], accountId: "", decidedAt: "", comment: "", selfApproval: true, carriedFrom: null },
    { id: "d3", runId: "another run", objType: target.objType, objName: evil, decision: "approved", accountId: "carol", decidedAt: "x", comment: "not this run", selfApproval: false, carriedFrom: null },
  ];
  add("hostile values", { run: s1.run, objects, decisions }, { rules: ALLOWED, writtenAt: "2026-12-01T10:06:00.000Z" });

  // the cut header's pseudo entry
  const dropped = Array.from({ length: 1200 }, (_, i) => ({ rule_id: "DR-SUP-001", tag: `sup:${i}`, obj_name: `ZCL_${"X".repeat(900)}_${i}` }));
  const cut = fitHeaderForStorage({ ...s1.run.auditHeader!, policy_result: { ...s1.run.auditHeader!.policy_result, dropped } });
  add("cut header", { ...s1, run: { ...s1.run, auditHeader: cut.header } }, { rules: ALLOWED }, ["en"]);
  return out;
}
