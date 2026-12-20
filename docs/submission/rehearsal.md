# Fresh-site rehearsal record

Plan 4, Task 1. Each section is one rehearsal run: the setup guide (`docs/SETUP.md`) followed step by
step on a place that carries no state of the development work, with what was seen recorded per row.
Texts in quotes are what the screen showed.

## 2026-12-20 — pass 1: production 2.0.0 on a fresh space of the demo site

**What was rehearsed.** The production environment, deployed for the first time on 2026-12-20 from
`feat/submission` at `bff60e5` (version 2.0.0; `forge lint` clean; Atlassian marks the app "Runs on
Atlassian"; no environment variable set). Installed in Jira on `one-atlas-ctzy.atlassian.net` with the
command-line tool, because the installation link did not exist yet (row 1). The production
installation has its own storage: nothing of the development installation is visible in it. A new
company-managed space "Submission Rehearsal" (key SR, Kanban template, own workflow) was created for
the run. Confluence was connected to the production installation only after the Jira-only checks.

**One thing a judge will not see.** The development installation is on the same site, so the app menu
of a work item, Rovo's agent switcher and the workflow's "Add rule" dialog each list "Drift Gate"
twice, with no mark to tell them apart (Space settings > Apps and Atlassian Administration do mark the
development one "DEV"). They were told apart by behaviour: the development panel has a section
"Developer checks", and the development agent answers "no run" on a work item of this space.

| # | Check | Expected | Seen |
|---|---|---|---|
| 1 | Install through the installation link | App appears in Jira; no error; scopes listed match the manifest | **open.** No installation link yet (the developer console asks for a support contact, a privacy policy and terms first). Installed with `forge install -e production`; the six scopes it listed are the manifest's |
| 2 | Open a work item in a company-managed project | Panel shows the empty state with the demo-run button | **ok.** SR-1: the panel is not shown at first; "View app actions" > "Drift Gate" opens it: "NO RUN", "No acceptance run yet.", the form "Audit two attachments", the section "Try it with the demo". No consent prompt appeared for this account |
| 3 | Run the demo | Result within 60 seconds; wave verdict and per-object verdicts equal the corpus record | **ok.** "The audit is running." after 2.8 s, the result after 5.6 s: "BLOCKED", "Blocked: 6 object(s) failed. Correct the code and run again.", "DEMO", "Demo step 1", "Demo data: bundled sample archives, not your code.", "11 object(s): 6 FAIL · 3 REVIEW · 2 PASS", FAIL objects first. The eleven objects and their verdicts equal the corpus record of the demo wave (`golden/calls/run_audit.jsonl`, tag `extra:wave:demo_de`; the plan's tag name `extra:wave:demo` does not exist) |
| 4 | Open a FAIL object and a REVIEW object | Findings with rule id, title, location and both excerpts | **ok.** `ZCL_PM_AUTH`: "FAIL", tabs "Findings", "History", "Context"; `DR-AUTH-001`, "AUTHORITY-CHECK removed", `zcl_pm_auth.clas.abap, line 18`, the removed statement under "Before", "Documentation:" with a link; "Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code." `ZCL_PM_COST_CALC`: `DR-SUP-001` with "Before" and "After". `ZCL_PM_UTIL`: "REVIEW", `DR-AUTH-001` and `DR-HYG-002`, "Approve" and "Reject" |
| 5 | Approve every REVIEW object | Each decision shows who and when; the demo run allows the same person | **ok.** "Decision recorded for ZCL_PM_UTIL: APPROVED."; the row shows "APPROVED" and "self-approval". After step 2 ("Blocked: 2 review(s) waiting for a decision.", "0 FAIL · 3 REVIEW · 8 PASS", `ZCL_PM_UTIL` "carried over from run df600da3"): `ZCL_PM_LOCK_MGR` approved ("Blocked: 1 review(s) waiting for a decision."), `ZCL_PM_AUTHCHECK` approved ("CLEARED", "Cleared: every object passed or was approved."). "Details" of `ZCL_PM_UTIL`: "APPROVED on Dec 20, 2026, 7:32 PM by" the person, "Self-approval in run df600da3.", "carried over from run df600da3" |
| 6 | Try the gated transition before and after clearing | Blocked with a message naming the open items; allowed after | **ok.** Rule added as the guide says (Space settings > Workflows > "Edit workflow" > transition "Done" > plus next to "Validate details" > "Drift Gate: acceptance cleared" > "Select": "This rule requires no configuration." > "Add" > "Update workflow": "Workflow updated"). SR-2 without a run: "Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run." After demo step 1: "Drift Gate: blocked — 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item." After three approvals and step 2 (all three "carried over from run d28bf503", "CLEARED"): SR-2 moved to Done. SR-1 (cleared in the tour) moved to Done |
| 7 | Create the record | Markdown attached to the work item, Confluence page linked | **ok.** Without Confluence (SR-1): "The acceptance record is attached to this work item.", "Attached record:" `drift-gate-record-8fc1d103.md` (9,399 bytes; "Record version: 1", its digest, "Previous record digest: none, this is the first version", the carried note with step 1's full run id) and "Confluence is not connected to this app. The record is attached to the work item as a Markdown file." With Confluence connected and the space "Drift Gate records (DGR)" chosen ("Saved: records go to the Confluence space Drift Gate records (DGR).") on SR-2: "Record page in Confluence:" "Open the page" after 8 s; page "Drift Gate record — SR-2 — wave — 90487c44", version 1, linked from the work item; "Attach a new record" wrote version 2 of the same page with version 1's digest as "Previous record digest" |
| 8 | Ask the Rovo agent the first conversation starter | An answer that cites rule ids and contains no source code | **ok.** "Why is this work item blocked?" on SR-1 after step 1: the verdict FAIL, "6 objects with a FAIL verdict and 2 open reviews", "marked as demo data", `DR-AUTH-001` at `zcl_pm_auth.clas.abap, line 18`, `DR-SUP-001` at `zcl_pm_cost_calc.clas.abap, line 21`, explanations in words |
| 9 | Attach the second sample pair and run it | A result that differs from the demo; the approver rule blocks self-approval and says why | **ok.** SR-3 with `second-wave-old.zip` and `second-wave-new.zip` from `docs/samples/`, wave name "Second sample wave": result after 4.8 s, "Blocked: 2 object(s) failed.", "3 object(s): 2 FAIL · 0 REVIEW · 1 PASS", `ZCL_SEC_CHECK` FAIL, `ZSEC_REPORT` FAIL, `ZCL_SEC_SAME` PASS, as `docs/samples/README.md` states. That pair has no REVIEW object, so the approver rule was checked on SR-5 with a small pair made for the rehearsal (one class, an unlock call removed; the reference gives REVIEW, `DR-LCK-001`): "Blocked: 1 review(s) waiting for a decision."; the panel says "Independent approval is on: the person who started a run cannot decide on its REVIEW objects; another person who may edit and transition the work item approves them. A project admin can switch independent approval off in the project settings."; "Details" shows no "Approve" and says "Independent approval is on: the person who started the run cannot decide on it." |
| 10 | Enable MCP access, connect an MCP client, call the single-object check | A verdict for the supplied source | **ok.** In Atlassian Administration > Apps > Sites > the site > "Connected apps" > the app (listed under its registered name) > "View app details", the tab "Details" has a section "TOOLS", "Expose tools to MCP-compatible apps", "Disabled", with "Enable tools"; after the confirmation "Enable" it reads "Enabled". There is no tab "Tools" as the guide says. An MCP client that had the server `https://mcp.atlassian.com/forge/<app id>` and an earlier sign-in connected at once and listed seven tools. `check-object` on a three-line program with its AUTHORITY-CHECK removed: `"verdict":"fail"`, `DR-AUTH-001`, the removed statement as the old excerpt. `gate-status` answered for SR-1 (cleared, demo step 2), SR-3 and SR-5 with this account's own access; `object-findings` (no source code), `open-reviews`, `object-history`, `explain-rule` and `list-rules` (14 rules) answered. Repeated after Confluence was connected: still answering. Not seen: a first sign-in with its consent screen |

**Bad inputs** (plan, step 4; all on SR-4; none left a spinner):

| Input | Seen |
|---|---|
| A text file named `.zip` as the before archive | Run failed: "BLOCKED", "The last acceptance run failed. Start a new run.", "An archive could not be read.", "The 'old' upload is not a readable ZIP archive (corrupt, truncated, or password-protected). Export the package again with abapGit as a ZIP file without a password, attach it to this work item and start a new run. ('old' is the before archive, 'new' the after archive.)"; the form is offered again |
| A truncated archive | The same message |
| An archive of 21 MiB | The start is refused with a warning at the top of the panel: "An attachment is larger than the 20 MB limit." The last run stays as it was |
| Two identical archives | "CLEARED", "The before and after archives are identical. Nothing was changed between them.", "3 object(s): 0 FAIL · 0 REVIEW · 3 PASS" |
| Archives with only unknown object types | "BLOCKED", "Blocked: the run audited no object. Check the archives, or acknowledge the run.", "This run audited no object: the archives hold no class, interface, program or function group that the engine audits. ...", "Independent approval is on: the person who started the run cannot decide on it."; both files listed "UNKNOWN · not compared", "not audited" |

**Degradation** (plan, step 5):

| Situation | Seen |
|---|---|
| Confluence not connected | The record section and the "Context" tab say so in one sentence each (row 7; "Confluence is not connected to this app, so no pages are searched."), and both work; the settings page shows the two toggles |
| Rule not added to any transition | The panel carries the line "To enforce the block, a Jira admin adds the rule "Drift Gate: acceptance cleared" to a workflow transition."; a transition is not refused |
| MCP external access off | Before "Enable tools", the MCP client had no tool of the app. What a client's sign-in shows in that state was not looked at |
| A team-managed space | GST-2 in the team-managed space "Gate Spike Team": the panel opens, demo step 1 gives the same result after 4.9 s. The rule on a team-managed workflow was not repeated (checked in plan 2 on the development installation) |
| Developer checks | The production panel has no section "Developer checks" |

**Not ok, and what follows from it:**

1. Row 1 is open until the installation link exists. Pass 2 uninstalls the production installation and
   installs through the link; a reinstallation starts with empty storage (Atlassian's page "Data
   lifecycle for Forge-hosted storage").
2. The guide's section on MCP clients describes a tab "Tools" and says the connection is not tested end
   to end. Both are no longer true (row 10).
3. Atlassian Administration, the rule dialog and the record's author show the registered name
   `drift-gate`. The owner decided on 2026-12-20 to rename the app "Drift Gate for ABAP"; the guide
   has to use that name where Atlassian's screens show it.
4. The oversize warning says "20 MB" where the guide says 20 MiB, and names neither the remedy nor that
   the limit is per archive.
5. On a work item without a run, the agent of the development installation answered that the work item
   "is currently not blocked by Drift Gate because no acceptance run has been performed yet", although
   the rule refuses a transition without a run. The gate-status answer for that state says only "No
   acceptance run yet. ..." and has the status "none".
6. The Devpost text's "What's next" says the external MCP connection still needs an end-to-end trial.

## 2026-12-20, evening — production 2.1.0: the corrected texts, seen live

Production was deployed again on 20 December 2026, about 21:15 CET, from `feat/submission` at `6dcf268`
(version 2.1.0; `forge lint` clean; "Runs on Atlassian"; the installation on the demo site up to
date). This is not a rehearsal pass: only the points of pass 1's closing list that are app texts were
looked at again, on the same space.

| Point of pass 1 | Seen with 2.1.0 |
|---|---|
| 4, the oversize warning | SR-4, an archive of 21 MiB chosen: "An attachment is larger than the limit of 20 MiB per archive. Attach a smaller export and start the run again." |
| 5, a work item without a run | SR-6 (no run), the production agent, "Why is this work item blocked?": "The work item SR-6 is blocked because no acceptance run has been performed yet. A transition guarded by the "Drift Gate: acceptance cleared" rule is refused until a run exists and its status is cleared. ..." The MCP tool `gate-status` for a work item without a run returns the new reason text |

Still open from pass 1: row 1 (the installation link), and with it pass 2 on the final deployment;
the app's new name in Atlassian's screens, which the guide now uses.

## 2026-12-20, late evening — the app's new name, and the real-code pair on production 2.1.0

Not a rehearsal pass. Two things were looked at on the demo site on 20 December 2026 between 22:00
and 22:30 CET, on the same production installation (version 2.1.0).

**The name.** The app was renamed "Drift Gate for ABAP" in the developer console (Settings > General
settings > Name). Without a deployment the site shows the new name in Atlassian Administration >
Connected apps, as the app's user in Jira's user list, and as the author of the record page in
Confluence. The panel, the agent, the rule and the entry in Space settings are still called
"Drift Gate", as intended. Not looked at yet: the rule dialog.

**The real-code pair** (`docs/samples/real-code-old.zip` and `real-code-new.zip`). Work item SR-7, both
archives attached, run started in the production panel.

| What | Seen |
|---|---|
| Duration of the run | 3.4 seconds (21:27:34 to 21:27:37 UTC) |
| Gate | "BLOCKED", "Blocked: 3 review(s) waiting for a decision." |
| Counts | "19 object(s): 0 FAIL · 3 REVIEW · 16 PASS"; "18 changed · 0 new · 0 deleted · 0 unchanged · 1 not compared · 1 not audited"; "Findings: 0 FAIL · 10 REVIEW · 18 INFO" |
| REVIEW objects | `ZCL_ABAPGIT_PERSISTENCE_DB` (6 REVIEW · 1 INFO), `ZCL_ABAPGIT_PERSISTENCE_USER` (1 REVIEW · 1 INFO), `ZCL_ABAPGIT_PERSIST_MIGRATE` (3 REVIEW · 1 INFO), each with the decision "OPEN" |
| Other rows | fifteen objects PASS with "1 INFO" and "Not needed"; the last row is `src/persist/package.devc.xml`, "UNKNOWN · not compared", PASS, "not audited", "Not needed" |
| Approver rule | "Independent approval is on: the person who started a run cannot decide on its REVIEW objects ..." |
| MCP tools | `gate-status` for SR-7: blocked, reason `reviews_open`, 3 open reviews, 19 objects with 0 fail, 3 review, 16 pass. `object-findings` for `ZCL_ABAPGIT_PERSISTENCE_DB`: five `DR-DB-005`, one `DR-LCK-001`, one `DR-MET-001` |

This is the result that `docs/samples/README.md` states for the pair. The decisions on SR-7 are left
open: the person who started the run cannot make them while independent approval is on.

## 2026-12-21 — archives of two git commits as input, on production 2.1.0

Not a rehearsal pass. Checked on 21 December 2026, shortly after midnight CET: do the ZIP files a git
host offers for a commit work as the before and after archive, without an export from abapGit?

**The pair.** Two ZIP files downloaded from GitHub for two consecutive commits of a public repository
in abapGit's format (`abap-util/technical-api`, MIT; commits `02f07d8` and `0c9f92d`; 841,851 and
845,697 bytes). Each holds the whole repository under one top-level folder named after the repository
and the commit, including files that are no ABAP objects (documentation, scripts, workflow files).

| Where | Seen |
|---|---|
| Work item SR-8, production panel | Both files offered as attachments; run started; result after 10.4 seconds (23:06:15 to 23:06:26 UTC on 20 December): "39 object(s): 0 FAIL · 0 REVIEW · 39 PASS", "1 changed · 0 new · 0 deleted · 33 unchanged · 5 not compared · 5 not audited", "Findings: 0 FAIL · 0 REVIEW · 0 INFO"; no reader warning; gate cleared |
| MCP tool `gate-status` for SR-8 | cleared, wave verdict pass, 39 objects |
| The engine on this Mac, same pair | the same result in 3.3 seconds; the changed object is one class of about 40,000 lines |

**What else was measured with the engine alone** (not on the site):

- Archives of the same commits made with `git archive --format=zip`, with and without a top-level
  folder: the same result. Their files are byte-identical to GitHub's download.
- Six more commit pairs of two public repositories (`christianjianelli/yaai`, whose `.abapgit.xml`
  uses the folder logic FULL, and `abap-util/technical-api`), from one commit to three weeks apart:
  each is read; the results range from PASS to FAIL. One of them, read backwards, removes an
  AUTHORITY-CHECK and is FAIL with `DR-AUTH-001`.
- The first published sample pair with every member moved under one top-level folder, on both sides
  or on one side only: the same result as without the folder.
- With two nested top-level folders nothing is audited: the reader finds no `.abapgit.xml`, warns
  that the object files sit outside the starting folder, and lists no object.
- Files outside the starting folder (documentation, images, licence) are not listed and not read.
  They are part of the archive, so they count towards its size and file limits.
