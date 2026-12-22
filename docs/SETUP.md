# Drift Gate setup guide

Drift Gate for ABAP is a Jira app for SAP ABAP code that an AI tool has changed. This guide calls it "Drift Gate" from here on. You attach two exports of the same package to a Jira work item: the state before the change and the state after it. Drift Gate audits the pair and gives every object the verdict PASS, REVIEW or FAIL. A workflow rule keeps the work item from moving on, on the transitions you add it to, until every object has passed or a person has approved it. A Rovo agent explains the results.

The audit is a deterministic heuristic audit with REVIEW escalation, not a proof of correctness. It is rule-based and runs without a language model. A PASS means that its rules found nothing to report. It does not mean that the change is correct, complete or safe.

Drift Gate comes in two editions. The free edition for the Atlassian Marketplace works with Jira alone and declares two permissions; it was submitted for listing on 22 December 2026 under the name "Drift Gate" and is in Atlassian's review. The edition installed by link also works with Confluence and declares six. This guide marks what applies to one edition only.

Follow the sections in order. Each step says what you should see. Text in quotes is exactly what you see on the screen (English UI), or what you type.

Jira's navigation calls a project a "space". The app's own texts say "project". Both mean the same thing here.

The pictures in this guide show version 2.1.0 of the app in English, on the publisher's demo site with the bundled demo data, as it looked on 21 December 2026. Five pictures are from 22 December 2026: the installation dialog, the settings page, the "Add rule" dialog of Jira's workflow editor, the form with two sample archives chosen and the tools setting in Atlassian Administration. Where the panel names the person who started the run, or the installation dialog names the publisher, a grey bar covers the name.

## What you need

- A Jira Cloud site on which you may install apps (a site admin). A test site or an Atlassian demo site is enough.
- A space (project) in which you may create work items. Company-managed and team-managed spaces both work.
- To block a workflow transition: permission to edit that space's workflow. In a company-managed space this is usually a Jira admin. In a team-managed space it is a space admin.
- To change the app's settings: permission to administer the space (a project admin or a Jira admin).
- For the agent (optional): Rovo on the site.
- For MCP clients (optional): a site or organization admin who turns the tools on.
- For the demo: nothing else. No SAP system is needed; the app brings its own sample archives.
- For your own run: two ZIP exports of the same ABAP package made with abapGit, one from before the AI change and one from after it. Each file may be at most 20 MiB. With the default settings a second person decides on the REVIEW objects; the person who started the run cannot. To test alone, switch "Independent approval" off (see "Try your own archives").

## Install

1. Open the installation link that comes with this submission. For the Marketplace edition, once Atlassian has published its listing, open the listing "Drift Gate" in the Atlassian Marketplace and install it from there.
2. Choose your Jira site and confirm the installation.
   - ![The installation dialog asks for a site under ‘Select a site to install this app on’, names Jira under ‘This app will be installed on’ and offers Confluence as an additional app with an unticked box.](images/setup/install-dialog.png)
   - The edition installed by link declares six permissions: `read:jira-work` and `write:jira-work` for Jira, and `read:space:confluence`, `read:page:confluence`, `write:page:confluence` and `search:confluence` for Confluence. The Marketplace edition declares only the two Jira permissions. The consent screen may also list `offline_access`.
   - Confluence is optional. The app works with Jira alone, and uses the four Confluence permissions only once Confluence is connected to it.
   - It reads work items and their attachments. It writes to work items in three ways only: a gate status property (`aiGate`); the acceptance record, which is a Markdown file it attaches; and, with Confluence, a link to the record's Confluence page.
   - Expected: the installation finishes without an error.
3. Open any work item in the space you want to use.
4. Look for the panel titled "Drift Gate" on the work item. The first time, it may not be shown yet. Select the apps button under the work item's title ("View app actions") and choose "Drift Gate".
   - Expected: the "Drift Gate" panel opens on the work item.
5. If the panel asks you to allow access, select "Allow access" and accept the request in the window that opens. Sign in if Atlassian asks you to.
   - This consent is per person. The Rovo agent and the panel need it (see Known limits).
   - Expected: the panel shows the gate status "NO RUN" and the text "No acceptance run yet."
6. Optional: open the settings page under Space settings > Apps > "Drift Gate".
   - Expected: the heading "Drift Gate settings" and two toggles. "Independent approval" is on. "Allow demo runs" is on.
   - ![The settings page shows the heading ‘Drift Gate settings’, the toggles ‘Independent approval’ and ‘Allow demo runs’, both on, and the list ‘Confluence space for the acceptance record’, which appears once Confluence is connected.](images/setup/settings-page.png)
   - Leave both on for the demo.

## Two-minute tour (demo run)

The demo runs the same audit on bundled sample archives of a fictional plant-maintenance package. Demo step 1 is an AI change with defects. Demo step 2 is the corrected code.

1. Create a work item for the tour, for example "Drift Gate tour", and open it. Open the "Drift Gate" panel (see Install, step 4).
   - Expected: "NO RUN", "No acceptance run yet.", the line "Deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness.", a form "Audit two attachments" and a section "Try it with the demo".
   - ![The Drift Gate panel shows NO RUN and ‘No acceptance run yet’ above the ‘Audit two attachments’ form.](images/setup/panel-no-run.png)
2. Select "Run the demo (step 1: the AI change)".
   - Expected: "The audit is running." for a few seconds. The panel updates by itself.
   - Then: the gate status "BLOCKED" with "Blocked: 6 object(s) failed. Correct the code and run again."
   - The run is marked "DEMO" and "Demo step 1". A notice says "Demo data: bundled sample archives, not your code."
   - The summary reads "11 object(s): 6 FAIL · 3 REVIEW · 2 PASS". The table lists the FAIL objects first.
   - ![The panel shows BLOCKED for Demo step 1 with the summary ‘11 object(s): 6 FAIL · 3 REVIEW · 2 PASS’.](images/setup/demo-step-1-blocked.png)
   - ![The object table lists six FAIL rows marked ‘New run needed’, then three REVIEW rows marked OPEN and two PASS rows marked ‘Not needed’, each with a Details button.](images/setup/object-table.png)
3. Open a FAIL object: select "Details" in the row of `ZCL_PM_AUTH`.
   - Expected: a window titled `ZCL_PM_AUTH` with the verdict "FAIL" and the tabs "Findings", "History" and "Context".
   - The finding shows the rule id `DR-AUTH-001`, its title "AUTHORITY-CHECK removed", the file and line, the removed code under "Before", and links under "Documentation:". A finding about a removed statement has no "After".
   - Under "Decision": "Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code."
   - ![The Details window for ZCL_PM_AUTH shows FAIL, DR-AUTH-001 (AUTHORITY-CHECK removed) at line 18 with code under Before, and a note under Decision that a FAIL needs a new run with corrected code.](images/setup/details-fail.png)
   - Select "Close".
   - Other findings show both sides. Open `ZCL_PM_COST_CALC` the same way: its finding `DR-SUP-001` shows the code under "Before" and under "After". Select "Close".
   - ![For ZCL_PM_COST_CALC, Details shows FAIL and DR-SUP-001 (New check suppression added), with the same SELECT under Before and After and the pseudo comment #EC CI_NOORDER added under After.](images/setup/details-before-after.png)
4. Open a REVIEW object and approve it: select "Details" in the row of `ZCL_PM_UTIL`.
   - Expected: the verdict "REVIEW", two findings (`DR-AUTH-001` and `DR-HYG-002`), and under "Decision" the buttons "Approve" and "Reject".
   - ![The Details window for ZCL_PM_UTIL shows REVIEW, findings DR-AUTH-001 and DR-HYG-002, and under Decision the Comment (optional) field and the Approve and Reject buttons.](images/setup/details-review-decision.png)
   - Optionally write a "Comment (optional)", then select "Approve".
   - Expected: "Decision recorded for ZCL_PM_UTIL: APPROVED." The row shows "APPROVED" and "self-approval": the demo lets the person who started it decide. The gate stays "BLOCKED", because the FAIL objects still hold it.
   - ![The gate stays BLOCKED and a green message reads ‘Decision recorded for ZCL_PM_UTIL: APPROVED’.](images/setup/decision-recorded.png)
   - ![The ZCL_PM_UTIL row shows APPROVED and self-approval while ZCL_PM_AUTHCHECK and ZCL_PM_LOCK_MGR still show OPEN.](images/setup/row-approved.png)
   - Step 6 starts a new run. This decision carries over to it, because `ZCL_PM_UTIL` does not change between demo step 1 and demo step 2.
5. Optional, with Rovo: keep the work item open and open Rovo chat. In Rovo's agent switcher, search for "Drift Gate" and select the agent. Choose the conversation starter "Why is this work item blocked?".
   - Expected: an answer that names rule ids such as `DR-AUTH-001`, files and line ranges, and says that the run is demo data. It contains no source code.
   - If the agent says it could not verify your access, see Troubleshooting.
6. Back in the panel, select "Run the demo (step 2: corrected code)".
   - Expected: "BLOCKED" with "Blocked: 2 review(s) waiting for a decision.", "Demo step 2", and the summary "11 object(s): 0 FAIL · 3 REVIEW · 8 PASS".
   - The row of `ZCL_PM_UTIL` shows "APPROVED" and "self-approval", and under its name "carried over from run" with eight characters: the first eight characters of demo step 1's run id. The object and its findings did not change, so the decision from demo step 1 carries over. Its "Details" show the decision with the same mark, and "Self-approval in run" with the same eight characters: the self-approval was made in demo step 1.
   - Without a decision in demo step 1, all three REVIEW objects wait: "Blocked: 3 review(s) waiting for a decision."
   - The new class `ZCL_PM_AUTHCHECK` is the same in both demo steps, so a decision on it made in demo step 1 would carry over too (see Known limits). Here it waits, because the tour approves only `ZCL_PM_UTIL` in demo step 1.
7. Approve the other two REVIEW objects. First select "Details" in the row of `ZCL_PM_LOCK_MGR`, optionally write a "Comment (optional)", select "Approve".
   - Expected: "Decision recorded for ZCL_PM_LOCK_MGR: APPROVED." The row shows "APPROVED" and "self-approval". The gate reads "Blocked: 1 review(s) waiting for a decision."
   - Then select "Details" in the row of `ZCL_PM_AUTHCHECK`. Its finding `DR-OBJ-002`, "New object — no old state to compare", says that the class is new in this change: no rule compared anything in it, so a person reads it. The finding names the AUTHORITY-CHECK the class contains. Select "Approve".
   - Expected: "Decision recorded for ZCL_PM_AUTHCHECK: APPROVED.", then the gate status "CLEARED" with "Cleared: every object passed or was approved."
   - ![The Demo step 2 panel shows CLEARED with the message ‘Cleared: every object passed or was approved’.](images/setup/gate-cleared.png)
8. Under "Acceptance record", select "Attach the acceptance record".
   - Expected: "The record is being written and attached to this work item. The link appears here when it is ready." Then "The acceptance record is attached to this work item." and "Attached record:" with a file named `drift-gate-record-` and eight characters, ending in `.md`.
   - The file is also in the work item's attachments, with "Drift Gate for ABAP" as the author. It lists the run, the gate status, the decisions with the people who made them, the hashes of both archives and the engine's report. The carried decision's note reads "carried over from run" and demo step 1's full run id.
   - In the file, under "Record data", it shows "Record version: 1", its "Record digest (SHA-256)" and "Previous record digest: none, this is the first version". Attaching the record again writes version 2, whose previous record digest is version 1's (see Known limits, "The acceptance record").
   - If Confluence is connected and a Confluence space is chosen (see "Connect Confluence"), the same step also writes the record page there, and the section shows "Record page in Confluence:" with a link. Once a run has a record, the button reads "Attach a new record", with or without Confluence.
   - ![The Acceptance record section shows the attached file drift-gate-record-a2973a24.md, the ‘Open the page’ link under ‘Record page in Confluence’ and the ‘Attach a new record’ button.](images/setup/record-attached.png)

### The Context tab

In an object's "Details", the tab "Context" shows where else the object is mentioned: other work items and Confluence pages whose text names the object, at most five of each. Work items come most recently updated first, with their key, summary, status and "updated" time; pages with their title and "updated" time. Each link opens in a new tab. The tab shows no page content.

![The Context tab for ZCL_PM_UTIL lists two work items and five Confluence record pages that mention the object, followed by the notice ‘Searched with your permissions’.](images/setup/details-context.png)

- It searches with your own permissions: only work items and pages you may view appear ("Searched with your permissions ..."). New content can take a minute to be found.
- The work item itself is left out, and so are its own record pages in Confluence: the panel and the "History" tab show them already. Record pages of other work items stay, since another acceptance touched the same object.
- Without Confluence it says "Confluence is not connected to this app, so no pages are searched." and still lists the work items.
- A name shorter than four or longer than 120 characters, a name without a letter or digit, and an entry that is not an ABAP object (type "UNKNOWN") are not searched; the tab says so.

## Block a workflow transition

The rule "Drift Gate: acceptance cleared" (a workflow validator; this guide also calls it the validator) refuses a transition until the work item's gate is "CLEARED". Without it, the panel works, but nothing is blocked.

The rule uses Atlassian's `jira:workflowValidator` module, which Atlassian's documentation lists as Preview (read on 21 December 2026). See Known limits, "The workflow rule".

### Add the rule (company-managed space)

1. Go to Space settings > Workflows and open the workflow of the work type you use with "Edit workflow".
2. Select the transition that marks the change as accepted, for example the transition to Done. Do not choose the Create transition (see Known limits).
3. In the "Rules" panel, select the plus next to "Validate details".
4. In the "Add rule" dialog, choose "Drift Gate: acceptance cleared". The dialog names the app that owns the rule; it should be "Drift Gate for ABAP". Then select "Select".
   - ![In the ‘Add rule’ dialog, ‘Drift Gate: acceptance cleared’ is selected at the top of the ‘Validate details’ rules, and the left column lists ‘Drift Gate for ABAP’ under ‘MARKETPLACE RULES’.](images/setup/add-rule-dialog.png)
   - Expected: the page says "This rule requires no configuration."
5. Select "Add", then "Update workflow".
   - Expected: "Workflow updated". The transition's rules list "Drift Gate: acceptance cleared" with the description "Blocks the transition until the Drift Gate acceptance verdict allows it."

### Add the rule (team-managed space)

1. Go to Space settings > Work types, choose a work type and select "Edit workflow". In a team-managed space the workflows can differ per work type: a workflow applies to one work type or to several. Repeat these steps for the workflow of every work type whose work items the gate is to guard.
2. Select the transition, then in "Rules" select the plus next to "Validate details".
3. Choose "Drift Gate: acceptance cleared". The dialog may also list "Drift Gate for ABAP" under "MARKETPLACE RULES" in its left column.
4. Select "Add", then "Update workflow". When Jira asks, choose "Save workflow for selected work types", keep the work types selected that Jira proposes for this workflow and select "Save".
   - Expected: "Workflow updated".

### Try it

1. Create a new work item and try to move it to Done.
   - Expected: Jira refuses the transition ("Transition failed") with "Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run."
   - ![Jira shows ‘Transition failed’ because there is ‘no acceptance run yet’ and asks you to open the Drift Gate panel on this work item and start a run.](images/setup/transition-refused-no-run.png)
2. In its "Drift Gate" panel, select "Run the demo (step 1: the AI change)". When the result is there, try the transition again.
   - Expected: refused with "Drift Gate: blocked — 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item."
   - ![In front of the object table, Jira shows ‘Transition failed’ and reports that Drift Gate is ‘blocked — 6 failed, 0 rejected, 3 open review(s)’.](images/setup/transition-refused-blocked.png)
3. Approve the three REVIEW objects, `ZCL_PM_AUTHCHECK`, `ZCL_PM_LOCK_MGR` and `ZCL_PM_UTIL`, as in the tour (step 4). Then select "Run the demo (step 2: corrected code)".
   - Expected: in demo step 2 the rows of all three objects, `ZCL_PM_AUTHCHECK`, `ZCL_PM_LOCK_MGR` and `ZCL_PM_UTIL`, show "APPROVED" and "carried over from run" with the first eight characters of demo step 1's run id. `ZCL_PM_AUTHCHECK` is a new class, with no "before" file, and it is the same in both demo steps, so its decision carries over like the others (see Known limits). The gate status is "CLEARED" with "Cleared: every object passed or was approved."
   - ![In demo step 2, the REVIEW rows for ZCL_PM_AUTHCHECK, ZCL_PM_LOCK_MGR and ZCL_PM_UTIL each show APPROVED, self-approval and ‘carried over from run 2348dee6’.](images/setup/demo-step-2-carried-over.png)
4. Try the transition again.
   - Expected: the work item moves to Done.

Before you rely on the rule for real changes, switch "Allow demo runs" off (Space settings > Apps > "Drift Gate"). While it is on, anyone who may edit and transition a work item can clear its gate with the bundled demo, without an audit of your code.

The validator's message is in English. It always names the counts of failed objects, rejected reviews and open reviews when objects hold the gate.

## Try your own archives

If you have no export at hand, use `second-wave-old.zip` as the before archive and `second-wave-new.zip` as the after archive from `docs/samples/` in this repository. The pair contains two abapGit exports of the same three synthetic ABAP objects. Expect "BLOCKED" with "Blocked: 2 object(s) failed. Correct the code and run again." and the summary "3 object(s): 2 FAIL · 0 REVIEW · 1 PASS": FAIL for `ZCL_SEC_CHECK` and `ZSEC_REPORT`, PASS for `ZCL_SEC_SAME`.

For real code, use `real-code-old.zip` as the before archive and `real-code-new.zip` as the after archive from `docs/samples/`. The pair shows the open-source abapGit package `src/persist` before and after a rewrite by an AI coding agent (see [`docs/samples/PROVENANCE.md`](samples/PROVENANCE.md)). Expect "BLOCKED" with "Blocked: 3 review(s) waiting for a decision." The panel shows `19 object(s): 0 FAIL · 3 REVIEW · 16 PASS`. Three objects wait for a named approval — `ZCL_ABAPGIT_PERSISTENCE_DB`, `ZCL_ABAPGIT_PERSISTENCE_USER` and `ZCL_ABAPGIT_PERSIST_MIGRATE`. The 16 counted as PASS include the fifteen other audited objects and the package file `package.devc.xml`, which is listed as not audited and needs no decision.

1. In abapGit, export the package as a ZIP file twice: once before the AI change and once after it. Use the same package both times. Each file may be at most 20 MiB.
   - If the package is in a git repository in abapGit's format, you can use two ZIP files from the same repository at two commits in place of the exports. Use the ZIP download the git host offers for a commit (for example, `https://github.com/<owner>/<repository>/archive/<commit>.zip`) or create it with `git archive --format=zip`. Each archive can hold everything under one top-level folder. If everything is under a second folder nested inside the first, no object is audited. Files outside the starting folder, such as documentation and images, are not read and need no decision, but they are part of the archive and count towards its limits.
2. Attach both ZIP files to a work item.
   - If the package is in a git repository in abapGit's format, a step in your own pipeline can take over steps 1 and 2: it builds both archives from two commits and attaches them to the work item. See "Let a pipeline attach the archives (optional)" at the end of this section and [`docs/pipeline/`](pipeline/).
3. In the "Drift Gate" panel, find the form "Audit two attachments". If the work item already has a run, select "Start a new run" to show it.
   - If the lists are empty, the panel says "This work item has no .zip attachment yet." The lists update when the work item changes; otherwise reload the page.
4. Fill in the form:
   - "Before: the export from before the AI change": choose the older ZIP file.
   - "After: the export from after the AI change": choose the newer ZIP file.
   - "Wave name": optional, one line of at most 120 characters. A wave is the set of objects of one archive pair, audited in one run. Its verdict is the highest verdict of its objects; the acceptance record shows it, the panel does not.
   - "Producer (declared, not verified)": the tool that made the change, or "Not declared". The app records it as you declare it and does not check it.
   - ![The form ‘Audit two attachments’ has real-code-old.zip chosen under Before and real-code-new.zip under After, the wave name ‘Persistence rewrite’, the producer ‘Not declared’ and the button ‘Start the acceptance run’.](images/setup/form-two-archives.png)
5. Select "Start the acceptance run".
   - Expected: "The audit is running.", then the result: the gate status, the summary lines and the table of objects, 20 per page.
   - A large package takes longer. A run of 1,000 objects took about one and a half minutes.
6. Act on the result:
   - FAIL: correct the code, export the package again, attach it and start a new run. A FAIL cannot be approved.
   - REVIEW: a person checks the change and selects "Approve" or "Reject" in "Details".
   - With "Independent approval" on (the default), the person who started the run cannot decide on its REVIEW objects. Another person who may edit and transition the work item decides.
   - The gate applies the setting of the work item's project each time it is computed, not only when a decision is made. While "Independent approval" is on, an approval by the person who started the run does not count, whenever it was made: while the setting was off, or in another project that the work item was moved to and back. The object is an open review again, the row says "Approval not counted: independent approval is on, and this person started the run. Another person has to approve.", and the record marks the decision "approval not counted". The stored decision is not changed. The demo run is exempt. With the setting off, nothing changes.
   - Testing alone? Switch "Independent approval" off under Space settings > Apps > "Drift Gate". Your decisions are then marked "self-approval" in the panel and in the record.
   - A new run on the work item keeps the decisions on REVIEW objects that did not change: same files, same findings, REVIEW in both runs. Such a decision is marked "carried over from run" and the run it was made in. With "Independent approval" on, a decision by the person who starts the new run, and a self-approval, do not carry over. Decisions never carry over between a demo run and a run on attachments.
7. When the gate is "CLEARED", attach the acceptance record as in the tour (step 8).

What the panel tells you about your pair:

- Two identical archives: "The before and after archives are identical. Nothing was changed between them."
- No audited object in the pair: "This run audited no object". Check the archives. If that is what you expect, a person who may decide selects "Acknowledge the run".
- The archive reader left files out or could not read them, although objects were audited: the gate is "BLOCKED" with "the archive reader left files out or could not read them", and the panel lists the warnings. This happens, for example, with programs outside the starting folder or an unreadable `.abapgit.xml`. Code in those files was not audited. Check the archives and the warnings. If that is expected, a person who may decide selects "Acknowledge the run"; the person who started the run cannot while "Independent approval" is on, and an acknowledgement by that person does not count. FAIL and REVIEW objects still need their own handling. Serializer format-drift notes alone do not block the gate. A run stored before the app counted reader warnings is gated as before.
- An archive the app cannot use (not a .zip file, larger than 20 MiB, or unreadable): the panel refuses the start, or the run fails, and the panel says what to do. For an oversized archive the panel says "An attachment is larger than the limit of 20 MiB per archive. Attach a smaller export and start the run again."
- Files of types the audit does not cover are listed with the type "UNKNOWN" and "not audited". They need no decision.

### Let a pipeline attach the archives (optional)

If you keep your package in a git repository in abapGit's format, a step in your own pipeline can build both ZIP archives from two commits and attach them to the work item. See [`docs/pipeline/`](pipeline/) for `drift-gate-attach.mjs` and two examples for GitHub Actions and Bitbucket Cloud.

The step needs Node 20 or later and git where it runs, with both commits present in the checkout. Set `JIRA_BASE_URL` to your HTTPS site address, `JIRA_EMAIL` to the e-mail address of an account that may add attachments to the work item and `JIRA_API_TOKEN` to that account's API token. Pass the commits with `--before` and `--after` and the work item key with `--issue`. You can specify the checkout with `--repo`, name the archives with `--name`, preview them with `--dry-run` or see usage with `--help`.

The archives travel from your pipeline to your own Jira site. The app still makes no outbound request. The step does not start the run. Continue at step 3 above, open the "Drift Gate" panel, choose the two attachments and start the run.

As of 21 December 2026 the step has been tested against a stand-in for Jira's interface, not against a live site.

## Connect Confluence (optional)

This section applies only to the edition installed by link.

The acceptance record is always attached to the work item as a Markdown file. With Confluence, the app also writes it as a Confluence page, and the Context tab also searches Confluence pages.

1. A site admin connects Confluence to the app: when installing it, with the box "Confluence" in the installation dialog, or later under Atlassian Administration > Apps > Sites > your site > "Connected apps" > "Drift Gate for ABAP" > "View app details" > "Manage connections". The publisher connected Confluence the later way on 22 December 2026 and saw the box in the dialog without ticking it. The app's permissions already include the Confluence ones (see Install).
   - Expected: on a work item, the record section no longer says "Confluence is not connected to this app."; instead it says "No Confluence space is chosen for this project, so the record is the Markdown file alone." until step 2 is done.
2. A project admin opens Space settings > Apps > "Drift Gate" and chooses a Confluence space under "Confluence space for the acceptance record". The list holds the Confluence spaces that person may view; a Confluence space is saved only if that person may also create pages in it ("You may not create pages in this space." otherwise).
   - Expected: "Saved: records go to the Confluence space ...".
   - Choose the Confluence space with care. Everyone who may read it can read the record pages, code excerpts included (see "What the app stores"). Its editors can change the pages; each page's history is the record's trail. In a Confluence space with restricted access, a Confluence space admin must give the app permission to add pages there (see Known limits, "The record page in Confluence").
   - To stop writing pages, choose "No space: the record is the Markdown file alone".
3. On a work item with a finished run, select "Attach the acceptance record" ("Attach a new record" if the run already has one).
   - Expected: the record section shows the attached file and "Record page in Confluence:" with a link to the page. The work item links to the page.
   - ![On the Confluence record page, the Input hashes table lists the Before file drift-gate-demo-old.zip and the After file drift-gate-demo-fixed.zip with their SHA-256 hashes.](images/setup/record-page-hashes.png)
4. Attach the record again after further decisions.
   - Expected: the same page, with a new version in its page history.

Without Confluence the app works with Jira alone:

- The record is the Markdown file alone. The record section says "Confluence is not connected to this app. The record is attached to the work item as a Markdown file."
- The Context tab says "Confluence is not connected to this app, so no pages are searched." and lists the work items.
- The settings page shows the two toggles and no space choice.

## Use the tools from an MCP client (optional)

Drift Gate offers its seven read-only tools to AI clients outside Atlassian that speak the Model Context Protocol (MCP), such as Claude Code, through Atlassian's `rovo:mcp` module (in Preview). Inside Jira, the Rovo agent answers questions about the results without any of this.

On 20 December 2026 the publisher tested MCP access on a production installation on its own test site. After the tools were turned on, an MCP client connected using an earlier sign-in. All seven tools answered, including after Confluence was connected. A first sign-in and its consent screen were not seen.

1. **Turn the tools on** (a site or organization admin, once per site). In Atlassian Administration open Apps > Sites > your site > "Connected apps", choose "Drift Gate for ABAP", then "View app details". On the "Details" tab, find the "TOOLS" section. Under "Expose tools to MCP-compatible apps", select "Enable tools" and confirm with "Enable".
   - Expected: the setting reads "Enabled".
   - ![In Atlassian Administration, the section TOOLS on the Details tab of the app shows ‘Expose tools to MCP-compatible apps’ marked Enabled, with the button ‘Disable tools’ below it.](images/setup/mcp-tools-enabled.png)
   - External access is off by default and is set per site. Atlassian's documentation has you turn on the tools you want to expose. Turn on all seven that the app offers to follow the steps below.
2. **Add the server to your client.** In Claude Code:
   `claude mcp add --transport http drift-gate https://mcp.atlassian.com/forge/27292065-3eeb-4fe6-b8ef-c22818f9ccb4`
   - The last part of the address is the app's id (`app.id` in `manifest.yml`, without its `ari:cloud:ecosystem::app/` prefix). The address shown is for the edition installed by link. For the Marketplace edition, the last part is `23d2d8b1-3965-49df-8c66-a4a6331163a3`. The tools were not tested on the Marketplace edition. Add `--scope user` to use the server in every project.
   - Other clients: add the same address as a remote MCP server over HTTP.
3. **Sign in.** In a Claude Code session run `/mcp`, choose `drift-gate` and "Authenticate". A browser window opens Atlassian's consent screen: choose your site, sign in with your Atlassian account, check the app's permissions and tools, and approve.
   - Expected: Claude Code lists the server as connected with seven tools.
   - If the consent screen says "Your organization admin must authorize access from this redirect URL", an organization admin can add the client's redirect address under Atlassian Administration > Rovo > Rovo MCP server > "Domain settings". This remedy is documented for Atlassian's own MCP server; whether it applies to an app's tools is not yet confirmed.

What the tools do from outside Jira:

- **Always available:** `list-rules` (the rules the audit applies, with their default severity), `explain-rule` (what a rule detects and why it matters) and `check-object`. They read no stored data and need no work item.
- **`check-object`** audits one source file before and after a change: give the object type (`PROG`, `CLAS` for a class's main source, or `INTF`), the object name and both complete sources, each at most 100,000 characters. It returns the verdict, the findings (FAIL first) with excerpts of the two sources you gave, and their total; it stores nothing. It lists at most 50 findings, and only as many as fit into an answer of 20,000 bytes; a finding too long to fit in full is listed with shorter excerpts. When it lists fewer than all, it says "Shown N of M findings". It is a single-file check: other files of the object, such as local class includes and metadata, are not audited, and function groups (`FUGR`) are checked as an archive pair on a work item. A source dominated by renamed FORM routines above about 30,000 characters can exceed the tool's 55-second limit; check such an object as part of an archive pair.
- **The work-item tools** (`gate-status`, `object-findings`, `open-reviews`) need the work item's key, as no work item is open outside Jira. They answer only when your access to that work item can be verified under your own account. Otherwise they answer "I could not verify your access to this work item …": open the "Drift Gate" panel on a work item once and allow access, which should give your account the app's consent that Atlassian requires for calls from outside clients. In that test the work-item tools answered with the caller's own access. Drift Gate never falls back to its own identity. `object-history` lists only work items you may browse.
- No tool approves, rejects or changes anything. Decisions are made by people in the panel.

For coding agents there is a skill file you may use and adapt, `docs/skill/drift-gate/SKILL.md`: it tells an agent to check every ABAP object it edited with `check-object` before it reports the change as done, and how to report FAIL, REVIEW and PASS. Save it as `drift-gate/SKILL.md` in your agent's skills folder.

## What the app stores

The app keeps its data in its own database on Atlassian's Forge platform, inside your site's installation. Nothing leaves Atlassian during the audit: the app declares no outside network access and calls no AI model. Outside the audit, two things reach others: once an admin has turned on the MCP tools, their answers go to the external client that asks for them, and Atlassian shows the publisher technical logs and metrics (see the privacy statement, `docs/legal/privacy.md`). The Rovo agent is Atlassian's Rovo; the app's tools give it no source code.

The app stores:

- Findings, including the code excerpts in their evidence: whole statements and, for one rule (`DR-HYG-002`, test classes shrunk or removed), a complete test-class include. Very long excerpts are shortened for storage, and the panel says so. Per object, the SHA-256 hashes of its files and of its findings, which decide whether a decision carries over to a new run.
- Run metadata: the work item, who started the run and when, the wave name, the declared producer, the names of both attachments, the SHA-256 hashes of both archives, the verdicts, the engine and rule catalogue versions, and the error text of a failed run.
- Decisions: the account id of the person, approve or reject, the time, the comment, whether it was a self-approval, and for a decision carried over to a new run, the run it was made in.
- Per project: the two settings, "Independent approval" and "Allow demo runs", and the Confluence space chosen for the record pages, if any.
- For a run's record: the id of the last attached file, and with Confluence the id and link of the record page and whether the last record job could write it.
- For each record of a run: its version number, the time it was written, its digest and the previous version's digest (the record chain; see Known limits, "The acceptance record").

The app does not store the archives. It reads them from the work item's attachments for the run and keeps only their names, attachment ids and hashes.

The single-object check (`check-object`, for MCP clients) stores nothing: it audits the two sources it is given and returns its findings, with their excerpts, in its answer only.

On the work item itself, Jira stores what the app writes there:

- The issue property `aiGate`: the gate status, the reason, the counts of FAIL objects, rejected and open reviews, the wave verdict, the run, whether the run is a demo run (`isDemo`) or on two identical archives (`identicalInputs`), and when it was written.
- Jira indexes it for search: `aiGateStatus`, `aiGateReason`, `aiGateFails`, `aiGateRejected`, `aiGateOpenReviews`, `aiGateDemo`, `aiGateIdentical`. Example: `aiGateStatus = "blocked" AND aiGateDemo = "false"`.
- The acceptance record, when someone attaches it: a Markdown file among the work item's attachments.
- With Confluence and a space chosen: a link to the record's Confluence page (a remote link titled like the page, under "Drift Gate record").

In Confluence, with a space chosen, the app writes one page per run into that space: the record with the findings, their code excerpts, the decisions and the people who made them. The page names each person who decided and the person who started the run, as mentions of their Atlassian accounts. Everyone who may read the space can read the page and its excerpts. Choose a space whose readers may see the code.

## Known limits

What the audit is:

- It is a deterministic heuristic audit with REVIEW escalation, not a proof. It reports what its fixed rules detect. A PASS does not say that the change is correct, complete or safe.
- It audits classes, interfaces, programs and function groups (CLAS, INTF, PROG, FUGR). Files of other types are listed but not audited.
- A database statement whose result variable was renamed, or that moved to another method, is compared more coarsely than one that stayed in place (rule `DR-DB-005`, always REVIEW, never FAIL). The audit looks at its top-level WHERE conditions and at whether an ORDER BY is present, and it looks for the statement's counterpart in the whole object. It does not report:
  - a condition or an ORDER BY that one statement lost while another statement on the same table gained the same one;
  - a changed statement when a new statement elsewhere in the object has exactly the old conditions;
  - a lost ORDER BY when any statement in the object sorts a table of the new result variable's name;
  - changes to the ON condition of a join, to HAVING, to UP TO n ROWS, to the columns of ORDER BY or to the client clause;
  - a removed single-row `MODIFY dbtab FROM wa` or `DELETE dbtab FROM wa` in classic syntax (without `@`), and statements that begin with `WITH`.
  - a lost ORDER BY on `OPEN CURSOR ... FOR SELECT` or on `DELETE ... ORDER BY ... UP TO n ROWS`: no rule reads the sort order of those statements, whether they moved or stayed in place.
- When several statements on one table changed at once, such a finding can show the wrong statement as the counterpart, or call a statement removed that was rewritten. The object is REVIEW in either case: compare the whole method.
- It does not prove that the two archives are the true before and after states. The record holds their hashes. The producer is declared, not verified.

Inputs:

- Each archive: at most 20 MiB (20,971,520 bytes), at most 100 MiB unpacked, at most 5,000 files.
- Attachment names longer than 255 characters are refused before a run. Rename the file and attach it again.
- A decision's comment may be at most 2,000 characters.
- An object name longer than 1,024 characters, or the file path of an unknown file (a file of a type the audit does not cover) longer than that, ends the run with an error. The path of an object's file, for example in a deeply nested folder, may be longer: it does not end the run.
- Source files must be UTF-8, as abapGit writes them. The reader cannot read a UTF-16 source file with a byte-order mark and reports a warning. The object is REVIEW. Without a byte-order mark, the reader does not recognise the file as UTF-16 and the audit finds no statements in it. When only one state of an object uses UTF-16 without a byte-order mark, the object is REVIEW. When both states use that encoding, the object can be PASS with one info finding (`DR-HYG-001`) even when statements were removed between the two states.

Runs on Forge:

- A run has at most 15 minutes and 1,024 MB of memory. A package near the limit for the unpacked size (4,000 programs, about 100 MB of source) took about four minutes. Some shapes exceed the limits, for example a single statement of 20 million characters, or hundreds of thousands of identical statements in one object. The platform then ends the run, and the run is not accepted.
- A run the platform ended shows "The audit is running." until it is 17 minutes old. Then the panel shows it as interrupted ("The run did not finish."). The gate stays blocked, and a new run can start.
- Every finished run must stay readable. A run fails with "The result is too large to store." when its object list would exceed about 3 MiB, or its panel answer about 4 MB. With short names that is about 5,400 objects (the panel answer is the first limit; the object list alone holds about 7,400). A run holds the objects of both archives together, so two archives of nearly 5,000 files each with different objects can exceed it, and the run then fails: two archives of 4,999 different programs each end with "The result is too large to store." A usual before and after pair, in which most objects are in both archives, is far below it. Very long names or paths reach the limit sooner. One object with very many findings can reach it too.

Demo runs and identical archives:

- A demo run can clear the gate. The demo is exempt from independent approval, so one person can approve its REVIEW objects.
- A run on two identical archives can clear the gate too when the reader left nothing out: nothing changed, so every object passes without a decision. If the reader left a file out (an excluded file, for example) or could not read one, the gate is "BLOCKED" with `reader_warnings` until the run is acknowledged (see "Try your own archives").
- The record and the `aiGate` property mark both (`isDemo`, `identicalInputs`).
- A project admin can switch demo runs off per project with "Allow demo runs". Then no demo run, old or new, clears the gate in that project. Switch it off in a project with real changes.
- Switching "Allow demo runs" does not rewrite the `aiGate` property of existing work items until their gate is written again. Filter JQL on `aiGateDemo = "false"` when it matters. The validator, the panel and the agent apply the setting at once.
- The same holds for "Independent approval": switching it does not rewrite the stored `aiGate` property. The property is written only when a run is started or finishes on the work item, or when a decision is made on it; opening the panel and saving the settings do not write it, and no scheduled job does. So a JQL filter on `aiGateStatus = "cleared"` can still show a work item as cleared while the validator blocks its transition (approvals by the person who started the run do not count), until a new run or a decision on that work item writes the property again. Do not use `aiGateStatus` alone to decide whether a transition is allowed; the validator is the authority.

Decisions carried over to a new run:

- Decisions carry over from one run only: the last run on the work item that was started before the new one and finished with a result. A run that failed or was interrupted in between is skipped, so the decisions of the run before it still carry over. A demo run that finished between two runs on attachments stops the carry-over, since decisions never carry over between a demo run and a run on attachments: the next run on attachments carries nothing, and its REVIEW objects wait for new decisions.
- A run holds its decisions up to a read budget of about 3 MiB (about 1,400 decisions with comments of 2,000 characters). A new run carries over only the decisions that fit it, in the order of its objects. When the previous run's decisions are near that budget, the rest are not carried over, and a further decision on the new run can be refused with "This run holds too many decisions to record another one. Start a new run." Split such a change into smaller runs.
- A decision on an object that has files in both archives is carried over when both files and the findings are the same in the two runs. A decision on a new object (in the "after" archive only) or on a deleted object (in the "before" archive only) is carried over too, when the object is new (or deleted) in both runs, its one file is the same, and its findings are the same. The decision is then carried without a person looking at the object again, on the strength of byte-identical files and findings: if you want a new object read again in every run, do not rely on a carried decision there. A row stored before the file hashes existed never carries. Neither does a decision on an object that is in one archive only, unless the object is new in both runs or deleted in both runs.
- The "History" tab, and the agent's object history, list a carried decision once for each run it was carried into, without the "carried over" mark.

The workflow rule:

- It rests on a Preview module of Atlassian, `jira:workflowValidator`. Atlassian treats a Preview module as stable, but it is still being developed and can be changed or withdrawn on shorter notice than a finished one.
- Its message is in English only. Jira passes the rule the account id of the user making the transition (Atlassian's documentation, updated 2026-12-01), but not that user's language.
- It looks up the work item as the app. A work item the app may not see (for example through a security level) blocks every transition that has the rule.
- It has no time limit of its own; the platform's applies. It makes one extra request to Jira per transition.
- Do not add the rule to the Create transition. A new work item has no key yet, so the rule blocks its creation.

The `aiGate` property:

- It is a copy of the gate and can lag behind it: after a settings change it can still say "cleared" while the gate is blocked. It is never the source of truth.
- The JQL fields search this copy only. A person with edit permission on a work item can change its issue properties.
- The validator never reads it. It reads the app's own database.

The acceptance record:

- It is a snapshot from the moment it was attached. Attach a new one after further decisions.
- Only a file the app attached is a record. A file a person attaches under the same name is not one.
- Its last part is the engine's report, which quotes text from the archives. Treat it as untrusted text: raw HTML in it shows in a viewer that renders HTML.
- Each record of a run is one version in a digest chain, shown under "Record data": the record digest is a SHA-256 over the run id, the version, the previous record digest and the run's decisions. The chain links the versions of a record. It is not tamper-proof, and in this version you cannot check it yourself. It is stored in the app's database, with the decisions it covers, so it cannot prove by itself that nothing was changed there. The evidence against a later change is the copies. The records attached to the work item earlier and the versions in the record page's history in Confluence keep the decisions as they were when each was written. A later record whose decisions table differs from an earlier copy shows a change, unless a row is marked "replaced by a later decision". A stored version that was rewritten no longer matches the digest its copies show. A record does not list everything its digest covers, so only the app can recompute it, and this version does so in a developer check only.

The record page in Confluence:

- The Markdown file is the complete record. The page is written in addition, and only while Confluence is connected and the project has a Confluence space. Without a Confluence space, the record is the Markdown file alone, and the panel says so.
- The app writes the page as the app. In a Confluence space with default access that works. In a Confluence space with restricted access, a Confluence space admin must give the app permission to add pages there; otherwise the panel says "The Confluence page could not be written." and the Markdown file is still attached.
- The page belongs to the Confluence space: its editors can change it. Its page history is the record's trail; every new record of the run is a new version of the same page.
- Writing or updating a record page notifies the people it names. The page mentions each person who decided and the person who started the run, and Confluence sends each of them "mentioned you on a page" when the page is created and again when a new record updates it (Confluence groups repeated notifications).
- A record that does not fit a page of Confluence's size limit is written shortened, without the code excerpts or with the findings as rule, severity and location only. The panel says which. If even that does not fit, no page is written.
- In code excerpts on the page, an invisible bidirectional embedding, override or isolate control (U+202A to U+202E and U+2066 to U+2069) is shown as a visible marker such as `<U+202E>`, so that it cannot make code read differently from how it runs. Elsewhere on the page these characters are left out. The three bidirectional marks U+200E, U+200F and U+061C are not handled: they pass unchanged, in code excerpts and elsewhere.
- Changing the project's Confluence space does not move pages already written. The next record of a run that has a page updates that page where it is, in the Confluence space where it was first written.
- The app restores nothing in Confluence. If it can no longer edit a run's page (for example because its permission in the old Confluence space was removed), or the page is in the trash or archived and Confluence keeps its title, no page can be written for that run: every new record of it says "The Confluence page could not be written.", and the Markdown file is still attached. Restore the page in Confluence, or give the app its permission again, then attach the record again. The app's log names this case (`record_page_unreachable`, with the page id and the reason).
- The Confluence space list holds at most the first 1,000 Confluence spaces a person may view. A Confluence space beyond them cannot be chosen.
- A page that Confluence no longer has is written again as a new page on the next record. The app deletes nothing in Confluence.
- If the record job is interrupted while it writes the page (for example when the platform stops it), the panel can keep saying that the Confluence page is being written, and after a while that the record has not arrived yet, although the file is attached. Attaching a new record resolves it.

People and permissions:

- Starting a run and deciding need permission to edit and transition the work item. Attaching a record needs edit permission.
- Someone testing their own pair alone must switch "Independent approval" off in the project settings.
- The panel and the settings page follow the person's Jira language, English or German. The agent answers in the language of the question.

The Rovo agent:

- It needs each person's consent: open the "Drift Gate" panel once and allow access.
- It only reads. It refuses to approve or reject, in any phrasing. Rovo's own content filter already stops literal requests such as "Approve ZCL_PM_UTIL for me".
- Its wording varies between answers. Where it and the panel differ, the panel is right.

The tools for MCP clients:

- They rest on a Preview module of Atlassian too, `rovo:mcp`. What that means is under "The workflow rule" above.
- The publisher's test of 20 December 2026 used a client that was already signed in. See "Use the tools from an MCP client" for the first sign-in steps.
- `check-object` takes sources of at most 100,000 characters each. A source dominated by renamed FORM routines above about 30,000 characters can exceed the tool's 55-second limit (on the publisher's test site, 30,000 such characters took about 32 seconds and 40,000 about 53); check such an object as part of an archive pair.
- `check-object` is a single-file check for `PROG`, `CLAS` and `INTF`. Other files of the object are not audited.
- `check-object` cannot audit a new object. With an empty old source its scope note says so; in a run on an archive pair a new object is always REVIEW (rule `DR-OBJ-002`).
- `check-object`'s answer is at most 20,000 bytes, a conservative bound chosen with a margin below Claude Code's documented limits: Claude Code hands a tool answer over as a file above 25,000 tokens (its default) or 50,000 characters. 20,000 bytes are at most 20,000 characters, and at most 20,000 tokens if each token stands for at least one byte of text (an assumption about the tokenizer, which is not documented). An answer with many or long findings therefore lists fewer of them, says "Shown N of M findings", and gives the total. The complete list is in the panel after a run on an archive pair.
- The work-item tools refuse when the caller's access cannot be verified, for example without the app's consent; they never answer as the app.

After an app upgrade:

- Open the "Drift Gate" panel once on any work item, or wait up to an hour. Until then the validator and the agent fail closed: the transition is blocked and the agent cannot read the results.

## Troubleshooting

**The validator says "Drift Gate: the gate state could not be read. Try again.", or the agent says "The acceptance data could not be read just now."**
This happens after an app upgrade, until the app has updated its storage. Open the "Drift Gate" panel once on any work item. If it shows "Storage is being set up. Reload in a moment.", wait and select "Reload". Then try the transition or the question again. Without that, the app updates itself within an hour.

**The agent says "I could not verify your access to this work item".**
You have not allowed the app access yet, or you may not see the work item. Open the "Drift Gate" panel on a work item once and select "Allow access". Then ask again from the work item.

**An MCP client answers "App … is not allowed to expose its tools over the external MCP endpoint on this site".**
This platform fault was reported for apps connected to both Jira and Confluence (Atlassian Developer Community, thread 103670, 3 November 2026). Atlassian staff announced a fix. Its release was still unconfirmed when this guide was written. The thread's workaround is to turn the tools on while only Jira is connected and connect Confluence afterwards. In the publisher's test of 20 December 2026, the tools were turned on while only Jira was connected, and Confluence was connected afterwards. All seven tools answered before and after Confluence was connected. The fault did not occur; connecting Confluence first was not tried.

**The panel asks to allow access.**
Select "Allow access" and accept in the window that opens. Each person does this once.

**A run fails with "The result is too large to store."** (the agent may call it `result_too_large`)
The result cannot be stored so that it can be read back. An object has very many findings, or the archives hold very many objects or very long names. Split the change into smaller steps and audit each step in its own run.

**A run shows "The run did not finish."** (the agent may call it `run_interrupted`)
The platform ended it, probably for its time or memory limit. The run is not accepted. Audit a smaller package, for example one sub-package per run.

**The panel shows "The panel has stopped checking. Reload it to see the result."**
Select "Reload". A large run can take minutes. After 17 minutes an unfinished run shows as interrupted.

**A transition is blocked with "Drift Gate: the work item could not be identified, so the transition is blocked. Try again."**
The app cannot see this work item, for example because of its security level. Let the app browse the work item, or remove the rule from that workflow. Trying again does not help until then.

**"You need permission to edit and transition this work item."**
Ask a project admin for the permissions to edit and to transition work items in this space.

**"Independent approval is on: the person who started the run cannot decide on it."**
Another person decides, or a project admin switches "Independent approval" off.

**"An admin has switched demo runs off for this project."**
A project admin switched off "Allow demo runs". The panel then offers no demo, and an existing demo run blocks the gate. Use your own archives, or ask the admin to switch it on.

**The settings toggles cannot be changed.**
"Only a person who may administer this project in Jira (a project admin or a Jira admin) can change these settings."

**The rule is not in the "Add rule" dialog.**
Check that the app is installed on this site. Use Jira's workflow editor that has the "Rules" panel, and look under "Validate details".

**The agent is not in Rovo's agent switcher.**
Search for "Drift Gate" in the agent switcher. The agent is listed under that name.

**"The record has not arrived yet."**
Reload the page in a moment. If it still does not appear, attach it again.
