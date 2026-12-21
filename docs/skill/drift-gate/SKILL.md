---
name: drift-gate
description: Use before you report a change to SAP ABAP code as done - check every edited object with Drift Gate's check-object tool and report its verdict and findings honestly.
---

# Drift Gate: check your ABAP change before you call it done

Drift Gate is a Jira app that gates AI-changed SAP ABAP code. Its tools are available to you over MCP
when the user has connected the Drift Gate MCP server (see "Use the tools from an MCP client" in
Drift Gate's setup guide). This skill tells you when to call them and how to report what they answer.

You may use, copy and adapt this file.

## The rule

Before you report a change to SAP ABAP code as done, **call `check-object` with the source before and
after your change for every object you edited.** Give:

- `objectType`: `PROG` for a program, `CLAS` for the main source of a class, `INTF` for an interface;
- `objectName`: the object's name;
- `oldSource`: the complete source before your change;
- `newSource`: the complete source after your change;
- `language` (optional): `de` for a German answer, `en` otherwise.

One call per object. Do not skip an object because the change looks small.

## How to read the answer

The answer has a `verdict`, the `findings` (rule id, severity, title, detail, file, line range and
excerpts of the two sources you gave), `findings_total`, a `scope_note` and a `method_note`.

- **FAIL**: do not report the change as done. Show the findings to the user (rule id, title, line
  range and the excerpts), and fix the cause or explain why you cannot.
- **REVIEW**: you may report the change as done only together with the findings and the statement
  that a person must decide about them. Do not decide yourself that a REVIEW finding is harmless.
- **PASS**: report that no rule found drift in this file. Never say that the change is correct,
  safe or verified.

If `findings_total` is larger than the number of findings listed (the answer then has a
`findings_note`), say how many there are in all.

**No verdict:** if `check-object` answers `ok: false` (for example a source over the bound, a `FUGR`
or a name it cannot take), or the call fails (for example on its time limit), the object was not
checked. Tell the user the message, do not report the change as done or as checked, and point to an
archive pair on the Jira work item.
Use `explain-rule` with a rule id to explain what a rule detects and why it matters, and
`list-rules` to see which rules the audit applies. Do not describe a rule from memory.

## What you cannot do

**You cannot approve anything. Approval happens in Jira**, in the Drift Gate panel on the work item,
by a person. No tool approves, rejects or changes a verdict or a decision, and none can be asked to.
The work-item tools (`gate-status`, `object-findings`, `open-reviews`) need the work item's key and
answer only when your user's access to that work item can be verified; if a tool says that access
could not be verified, tell the user and stop.

## Limits of the check

- It is a single-file check: only the source you give is compared. Other files of the object (local
  class includes, metadata) are not audited; the `scope_note` says so.
- `check-object` supports `PROG`, `CLAS` and `INTF`, with sources of at most 100,000 characters each.
  A function group (`FUGR`), a larger source, and a source dominated by renamed FORM routines above
  about 30,000 characters (which can exceed the tool's time limit) are checked as part of an archive
  pair on the Jira work item instead.
- A new object cannot be checked: `check-object` compares two sources. With an empty old source
  the `scope_note` says so. In an acceptance run on an archive pair a new object is always REVIEW
  (rule `DR-OBJ-002`), so report a new object as "not checked: new object", never as PASS.
- Nothing you send is stored.

## The method

Drift Gate's audit is a deterministic heuristic audit with REVIEW escalation: rule-based,
deterministic, without an LLM. It is not a proof of correctness. A PASS means that no rule found
drift in this file.
