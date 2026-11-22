// Acceptance policy profiles applied to an object's findings (app/engines/policy.py).
//
// Python semantics kept on purpose:
// - `PROFILES_BY_NAME.get(profile, PROFILES_BY_NAME["default"])` is a Map lookup with the default
//   profile as fall-back for any other string (an unknown name, "");
// - `allowed_tags` is a set of strings, a membership test only;
// - `next((tag for tag in finding.tags if tag in allowed_tags), None)` is the first tag of the
//   finding, in its own order, that is in the set;
// - the findings are not copied: `kept` holds the very objects that came in, in input order.

import type { DroppedFinding, Finding } from "../models/audit";
import { PROFILES_BY_NAME } from "../rules/catalogs";

/**
 * Split findings into (kept, dropped) per the named acceptance policy profile.
 *
 * A finding is dropped when any of its tags is `sup:${ident}` for an `ident` in the resolved
 * profile's `allowed_suppressions`. An unknown `profile` name falls back to "default" silently.
 * Kept findings preserve the input order; dropped findings are emitted in the order encountered.
 */
export function applyPolicy(findings: Finding[], profile: string): [Finding[], DroppedFinding[]] {
  const resolved = PROFILES_BY_NAME.get(profile) ?? PROFILES_BY_NAME.get("default")!;
  const allowedTags = new Set<string>();
  for (const ident of resolved.allowed_suppressions) allowedTags.add(`sup:${ident}`);
  const kept: Finding[] = [];
  const dropped: DroppedFinding[] = [];
  for (const finding of findings) {
    const dropTag = finding.tags.find((tag) => allowedTags.has(tag)) ?? null;
    if (dropTag === null) {
      kept.push(finding);
    } else {
      // DroppedFinding(rule_id=..., tag=...): obj_name keeps its default "" for the pipeline to fill
      dropped.push({ rule_id: finding.rule_id, tag: dropTag, obj_name: "" });
    }
  }
  return [kept, dropped];
}
