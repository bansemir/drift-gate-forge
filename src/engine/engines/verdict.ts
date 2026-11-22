// Object verdict and wave roll-up (app/engines/verdict.py).
//
// Python semantics kept on purpose:
// - `f.severity is FindingSeverity.FAIL` and `o.change.value == "changed"` compare enum values, which
//   are strings here;
// - `s.x += <bool>` adds 1 or 0 to the counter already there (rollup adds; only `objects_total` is
//   assigned);
// - `bool(o.not_audited_reason_en)` is false exactly for "";
// - `max(verdicts, key=order.index, default=PASS)` is the highest verdict in the order
//   PASS < REVIEW < FAIL, PASS for a wave without objects. Of several maximal elements `max` returns the
//   first, and they are equal strings, so any of them is that element.

import type { Finding, WaveAudit } from "../models/audit";
import type { FindingSeverity, ObjectVerdict } from "../models/enums";

export function objectVerdict(findings: Finding[]): ObjectVerdict {
  const sevs = new Set<FindingSeverity>();
  for (const f of findings) sevs.add(f.severity);
  if (sevs.has("fail")) {
    return "fail";
  }
  if (sevs.has("review")) {
    return "review";
  }
  return "pass";
}

const VERDICT_ORDER: readonly ObjectVerdict[] = ["pass", "review", "fail"];

export function rollup(audit: WaveAudit): void {
  const s = audit.stats;
  s.objects_total = audit.objects.length;
  for (const o of audit.objects) {
    s.objects_changed += o.change === "changed" ? 1 : 0;
    s.objects_new += o.change === "new" ? 1 : 0;
    s.objects_deleted += o.change === "deleted" ? 1 : 0;
    s.objects_unchanged += o.change === "unchanged" ? 1 : 0;
    s.objects_not_audited += o.not_audited_reason_en !== "" ? 1 : 0;
    for (const f of o.findings) {
      s.findings_fail += f.severity === "fail" ? 1 : 0;
      s.findings_review += f.severity === "review" ? 1 : 0;
      s.findings_info += f.severity === "info" ? 1 : 0;
    }
  }
  // max((o.verdict for o in audit.objects), key=order.index, default=ObjectVerdict.PASS)
  let wave: ObjectVerdict | null = null;
  for (const o of audit.objects) {
    if (wave === null || VERDICT_ORDER.indexOf(o.verdict) > VERDICT_ORDER.indexOf(wave)) {
      wave = o.verdict;
    }
  }
  audit.wave_verdict = wave ?? "pass";
}
