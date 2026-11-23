# Drift Gate setup guide

Drift Gate is a Jira app for SAP ABAP code that an AI tool has changed. You attach two exports of the same package to a Jira work item: the state before the change and the state after it. Drift Gate audits the pair and gives every object the verdict PASS, REVIEW or FAIL. A workflow rule keeps the work item from moving on until every object has passed or a person has approved it. A Rovo agent explains the results.

The audit is a deterministic heuristic audit with REVIEW escalation, not a proof of correctness. It is rule-based and runs without a language model. A PASS means that its rules found nothing to report. It does not mean that the change is correct, complete or safe.

Follow the sections in order. Each step says what you should see. Text in quotes is exactly what you see on the screen (English UI), or what you type.

Jira's navigation calls a project a "space". The app's own texts say "project". Both mean the same thing here.

## What you need

- A Jira Cloud site on which you may install apps (a site admin). A test site or an Atlassian demo site is enough.
- A space (project) in which you may create work items. Company-managed and team-managed spaces both work.
- To block a workflow transition: permission to edit that space's workflow. In a company-managed space this is usually a Jira admin. In a team-managed space it is a space admin.
- To change the app's settings: permission to administer the space (a project admin or a Jira admin).
- For the agent (optional): Rovo on the site.
- For the demo: nothing else. No SAP system is needed; the app brings its own sample archives.
- For your own run: two ZIP exports of the same ABAP package made with abapGit, one from before the AI change and one from after it. Each file may be at most 20 MiB.

## Install

1. Open the installation link that comes with this submission.
2. Choose your Jira site and confirm the installation.
   - The app declares six permissions: `read:jira-work` and `write:jira-work` for Jira, and `read:space:confluence`, `read:page:confluence`, `write:page:confluence` and `search:confluence` for Confluence. The consent screen may also list `offline_access`.
   - Confluence is optional. The app works with Jira alone, and uses the four Confluence permissions only once Confluence is connected to it.
   - It reads work items and their attachments. It writes to work items in three ways only: a gate status property (`aiGate`), the acceptance record, a Markdown file it attaches, and, with Confluence, a link to the record's Confluence page.
   - Expected: the installation finishes without an error.
3. Open any work item in the space you want to use.
4. Look for the panel titled "Drift Gate" on the work item. The first time, it may not be shown yet. Select the apps button under the work item's title ("View app actions") and choose "Drift Gate".
   - Expected: the "Drift Gate" panel opens on the work item.
5. If the panel asks you to allow access, select "Allow access" and accept the request in the window that opens. Sign in if Atlassian asks you to.
   - This consent is per person. The Rovo agent and the panel need it (see Known limits).
   - Expected: the panel shows the gate status "NO RUN" and the text "No acceptance run yet."
6. Optional: open the settings page under Space settings > Apps > "Drift Gate".
   - Expected: the heading "Drift Gate settings" and two toggles. "Independent approval" is on. "Allow demo runs" is on.
   - Leave both on for the demo.

## Two-minute tour (demo run)

The demo runs the same audit on bundled sample archives of a fictional plant-maintenance package. Step 1 is an AI change with defects. Step 2 is the corrected code.

1. Create a work item for the tour, for example "Drift Gate tour", and open it. Open the "Drift Gate" panel (see Install, step 4).
   - Expected: "NO RUN", "No acceptance run yet.", the line "Deterministic heuristic audit with REVIEW escalation. It is not a proof of correctness.", a form "Audit two attachments" and a section "Try it with the demo".
2. Select "Run the demo (step 1: the AI change)".
   - Expected: "The audit is running." for a few seconds. The panel updates by itself.
   - Then: the gate status "BLOCKED" with "Blocked: 6 object(s) failed. Correct the code and run again."
   - The run is marked "DEMO" and "Demo step 1". A notice says "Demo data: bundled sample archives, not your code."
   - The summary reads "11 object(s): 6 FAIL · 2 REVIEW · 3 PASS". The table lists the FAIL objects first.
3. Open a FAIL object: select "Details" in the row of `ZCL_PM_AUTH`.
   - Expected: a window titled `ZCL_PM_AUTH` with the verdict "FAIL" and the tabs "Findings" and "History".
   - The finding shows the rule id `DR-AUTH-001`, its title "AUTHORITY-CHECK removed", the file and line, the removed code under "Before", and links under "Documentation:". A finding about a removed statement has no "After".
   - Under "Decision": "Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code."
   - Select "Close".
   - Other findings show both sides. Open `ZCL_PM_COST_CALC` the same way: its finding `DR-SUP-001` shows the code under "Before" and under "After". Select "Close".
4. Open a REVIEW object: select "Details" in the row of `ZCL_PM_UTIL`.
   - Expected: the verdict "REVIEW", two findings (`DR-AUTH-001` and `DR-HYG-002`), and under "Decision" the buttons "Approve" and "Reject".
   - Do not decide yet: step 6 starts a new run, and decisions belong to one run. Select "Close".
5. Optional, with Rovo: keep the work item open and open Rovo chat. In Rovo's agent switcher, search for "Drift Gate" and select the agent. Choose the conversation starter "Why is this work item blocked?".
   - Expected: an answer that names rule ids such as `DR-AUTH-001`, files and line ranges, and says that the run is demo data. It contains no source code.
   - If the agent says it could not verify your access, see Troubleshooting.
6. Back in the panel, select "Run the demo (step 2: corrected code)".
   - Expected: "BLOCKED" with "Blocked: 2 review(s) waiting for a decision.", "Demo step 2", and the summary "11 object(s): 0 FAIL · 2 REVIEW · 9 PASS".
7. Approve both REVIEW objects. For `ZCL_PM_LOCK_MGR` and then `ZCL_PM_UTIL`: select "Details", optionally write a "Comment (optional)", select "Approve".
   - Expected after each: "Decision recorded for ZCL_PM_LOCK_MGR: APPROVED." (and the same for `ZCL_PM_UTIL`). The row shows "APPROVED" and "self-approval": the demo lets the person who started it decide.
   - After the second approval: the gate status "CLEARED" with "Cleared: every object passed or was approved."
8. Under "Acceptance record", select "Attach the acceptance record".
   - Expected: "The record is being written and attached to this work item. The link appears here when it is ready." Then "The acceptance record is attached to this work item." and "Attached record:" with a file named `drift-gate-record-` and eight characters, ending in `.md`.
   - The file is also in the work item's attachments. It lists the run, the gate status, the decisions with the people who made them, the hashes of both archives and the engine's report.

## Block a workflow transition

The rule "Drift Gate: acceptance cleared" refuses a transition until the work item's gate is "CLEARED". Without it, the panel works, but nothing is blocked.

### Add the rule (company-managed space)

1. Go to Space settings > Workflows and open the workflow of the work type you use with "Edit workflow".
2. Select the transition that marks the change as accepted, for example the transition to Done. Do not choose the Create transition (see Known limits).
3. In the "Rules" panel, select the plus next to "Validate details".
4. In the "Add rule" dialog, choose "Drift Gate: acceptance cleared" and select "Select".
   - Expected: the page says "This rule requires no configuration."
5. Select "Add", then "Update workflow".
   - Expected: "Workflow updated". The transition's rules list "Drift Gate: acceptance cleared" with the description "Blocks the transition until the Drift Gate acceptance verdict allows it."

### Add the rule (team-managed space)

1. Go to Space settings > Work types, choose a work type and select "Edit workflow". One workflow serves all work types of the space.
2. Select the transition, then in "Rules" select the plus next to "Validate details".
3. Choose "Drift Gate: acceptance cleared". The dialog may also list the app under "MARKETPLACE RULES" in its left column.
4. Select "Add", then "Update workflow". When Jira asks, choose "Save workflow for selected work types", keep all work types selected and select "Save".
   - Expected: "Workflow updated".

### Try it

1. Create a new work item and try to move it to Done.
   - Expected: Jira refuses the transition ("Transition failed") with "Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run."
2. In its "Drift Gate" panel, select "Run the demo (step 1: the AI change)". When the result is there, try the transition again.
   - Expected: refused with "Drift Gate: blocked — 6 failed, 0 rejected, 2 open review(s). Open the Drift Gate panel on this work item."
3. Select "Run the demo (step 2: corrected code)" and approve both REVIEW objects, as in the tour (steps 6 and 7). Try the transition again.
   - Expected: the work item moves to Done.

The validator's message is in English. It always names the counts of failed objects, rejected reviews and open reviews when objects hold the gate.

## Try your own archives

1. In abapGit, export the package as a ZIP file twice: once before the AI change and once after it. Use the same package both times. Each file may be at most 20 MiB.
2. Attach both ZIP files to a work item.
3. In the "Drift Gate" panel, find the form "Audit two attachments". If the work item already has a run, select "Start a new run" to show it.
   - If the lists are empty, the panel says "This work item has no .zip attachment yet." The lists update when the work item changes; otherwise reload the page.
4. Fill in the form:
   - "Before: the export from before the AI change": choose the older ZIP file.
   - "After: the export from after the AI change": choose the newer ZIP file.
   - "Wave name": optional, one line of at most 120 characters.
   - "Producer (declared, not verified)": the tool that made the change, or "Not declared". The app records it as you declare it and does not check it.
5. Select "Start the acceptance run".
   - Expected: "The audit is running.", then the result: the gate status, the summary lines and the table of objects, 20 per page.
   - A large package takes longer. A run of 1,000 objects took about one and a half minutes.
6. Act on the result:
   - FAIL: correct the code, export the package again, attach it and start a new run. A FAIL cannot be approved.
   - REVIEW: a person checks the change and selects "Approve" or "Reject" in "Details".
   - With "Independent approval" on (the default), the person who started the run cannot decide on its REVIEW objects. Another person who may edit and transition the work item decides.
   - Testing alone? Switch "Independent approval" off under Space settings > Apps > "Drift Gate". Your decisions are then marked "self-approval" in the panel and in the record.
7. When the gate is "CLEARED", attach the acceptance record as in the tour (step 8).

What the panel tells you about your pair:

- Two identical archives: "The before and after archives are identical. Nothing was changed between them."
- No audited object in the pair: "This run audited no object". Check the archives. If that is what you expect, a person who may decide selects "Acknowledge: nothing was audited".
- An archive the app cannot use (not a .zip file, larger than 20 MiB, or unreadable): the panel refuses the start, or the run fails, and the panel says what to do.
- Files of types the audit does not cover are listed with the type "UNKNOWN" and "not audited". They need no decision.

## Connect Confluence (optional)

The acceptance record is always attached to the work item as a Markdown file. With Confluence, the app also writes it as a Confluence page:

1. A site admin connects Confluence to the app's installation.
2. A project admin opens Space settings > Apps > "Drift Gate" and chooses a space under "Confluence space for the acceptance record". The list holds the spaces that person may view; a space is saved only if that person may also create pages in it ("You may not create pages in this space." otherwise).
   - Expected: "Saved: records go to the Confluence space ...".
3. On a work item with a finished run, select "Attach the acceptance record".
   - Expected: the record section shows the attached file and "Record page in Confluence:" with a link to the page. The work item links to the page.
4. Attach the record again after further decisions.
   - Expected: the same page, with a new version in its page history.

Without a chosen space, the panel says "No Confluence space is chosen for this project, so the record is the Markdown file alone."

## Use the tools from an MCP client (optional)

Not part of this version. Inside Jira, the Rovo agent answers questions about the results.

## What the app stores

The app keeps its data in its own database on Atlassian's Forge platform, inside your site's installation. Nothing leaves Atlassian: the app declares no outside network access and calls no AI model. The Rovo agent is Atlassian's Rovo; the app's tools give it no source code.

The app stores:

- Findings, including the code excerpts in their evidence: whole statements and, for one rule (`DR-HYG-002`, test classes shrunk or removed), a complete test-class include. Very long excerpts are shortened for storage, and the panel says so.
- Run metadata: the work item, who started the run and when, the wave name, the declared producer, the names of both attachments, the SHA-256 hashes of both archives, the verdicts, the engine and rule-catalog versions, and the error text of a failed run.
- Decisions: the account id of the person, approve or reject, the time, the comment and whether it was a self-approval.
- Per project: the two settings, "Independent approval" and "Allow demo runs", and the Confluence space chosen for the record pages, if any.
- For a run's record: the id of the last attached file, and with Confluence the id and link of the record page and whether the last record job could write it.

The app does not store the archives. It reads them from the work item's attachments for the run and keeps only their names, attachment ids and hashes.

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
- It does not prove that the two archives are the true before and after states. The record holds their hashes. The producer is declared, not verified.

Inputs:

- Each archive: at most 20 MiB (20,971,520 bytes), at most 100 MiB unpacked, at most 5,000 files. The panel's messages call the first limit "20 MB".
- Attachment names longer than 255 characters are refused before a run. Rename the file and attach it again.
- Object names and file paths longer than 1,024 characters end the run with an error.

Runs on Forge:

- A run has at most 15 minutes and 1,024 MB of memory. A package near the upload limit (4,000 programs, about 100 MB of source) took about four minutes. Some shapes exceed the limits, for example a single statement of 20 million characters, or hundreds of thousands of identical statements in one object. The platform then ends the run, and the run is not accepted.
- A run the platform ended shows "The audit is running." until it is 17 minutes old. Then the panel shows it as interrupted ("The run did not finish."). The gate stays blocked, and a new run can start.
- Every finished run must stay readable. A run fails with "The result is too large to store." when its object list would exceed about 3 MiB, or its panel answer about 4 MB. With short names that is about 6,600 objects, more than the 5,000 files an archive may hold; very long names or paths reach it sooner. One object with very many findings can reach it too.

Demo runs and identical archives:

- A demo run can clear the gate. The demo is exempt from independent approval, so one person can approve its REVIEW objects.
- A run on two identical archives can clear the gate too: nothing changed, so every object passes without a decision.
- The record and the `aiGate` property mark both (`isDemo`, `identicalInputs`).
- A project admin can switch demo runs off per project with "Allow demo runs". Then no demo run, old or new, clears the gate in that project. Switch it off in a project with real changes.
- Switching "Allow demo runs" does not rewrite the `aiGate` property of existing work items until their gate is written again. Filter JQL on `aiGateDemo = "false"` when it matters. The validator, the panel and the agent apply the setting at once.

The workflow rule:

- Its message is in English only. Jira gives the rule neither the user nor the user's language.
- It looks up the work item as the app. A work item the app may not see (for example through a security level) blocks every transition that has the rule.
- It has no time limit of its own; the platform's applies. It makes one extra request to Jira per transition.
- Do not add the rule to the Create transition. A new work item has no key yet, so the rule blocks its creation.

The `aiGate` property:

- It is a copy of the gate. It can lag behind, in the blocked direction. It is never the source of truth.
- The JQL fields search this copy only. A person with edit permission on a work item can change its issue properties.
- The validator never reads it. It reads the app's own database.

The acceptance record:

- It is a snapshot from the moment it was attached. Attach a new one after further decisions.
- Only a file the app attached is a record. A file a person attaches under the same name is not one.
- Its last part is the engine's report, which quotes text from the archives. Treat it as untrusted text: raw HTML in it shows in a viewer that renders HTML.

The record page in Confluence:

- The Markdown file is the complete record. The page is written in addition, and only while Confluence is connected and the project has a space. Without a space, the record is the Markdown file alone, and the panel says so.
- The app writes the page as the app. In a space with default access that works. In a space with restricted access, give the app permission to add pages there; otherwise the panel says "The Confluence page could not be written." and the Markdown file is still attached.
- The page belongs to the space: its editors can change it. Its page history is the record's trail; every new record of the run is a new version of the same page.
- Writing or updating a record page notifies the people it names. The page mentions each person who decided and the person who started the run, and Confluence sends each of them "mentioned you on a page" when the page is created and again when a new record updates it (Confluence groups repeated notifications).
- A record that does not fit a page of Confluence's size limit is written shortened, without the code excerpts or with the findings as rule, severity and location only. The panel says which. If even that does not fit, no page is written.
- In code excerpts on the page, an invisible bidirectional control character is shown as a visible marker such as `<U+202E>`, so that it cannot make code read differently from how it runs. Elsewhere on the page such characters are left out.
- Changing the project's space does not move pages already written. The next record of a run that has a page updates that page where it is.
- The space list holds at most the first 1,000 spaces a person may view. A space beyond them cannot be chosen.
- A page deleted in Confluence is written again as a new page on the next record. The app deletes nothing in Confluence.

People and permissions:

- Starting a run and deciding need permission to edit and transition the work item. Attaching a record needs edit permission.
- Someone testing their own pair alone must switch "Independent approval" off in the project settings.
- The panel and the settings page follow the person's Jira language, English or German. The agent answers in the language of the question.

The Rovo agent:

- It needs each person's consent: open the "Drift Gate" panel once and allow access.
- It only reads. It refuses to approve or reject, in any phrasing. Rovo's own content filter already stops literal requests such as "Approve ZCL_PM_UTIL for me".
- Its wording varies between answers. Where it and the panel differ, the panel is right.

After an app upgrade:

- Open the "Drift Gate" panel once on any work item, or wait up to an hour. Until then the validator and the agent fail closed: the transition is blocked and the agent cannot read the results.

## Troubleshooting

**The validator says "Drift Gate: the gate state could not be read. Try again.", or the agent says "The acceptance data could not be read just now."**
This happens after an app upgrade, until the app has updated its storage. Open the "Drift Gate" panel once on any work item. If it shows "Storage is being set up. Reload in a moment.", wait and select "Reload". Then try the transition or the question again. Without that, the app updates itself within an hour.

**The agent says "I could not verify your access to this work item".**
You have not allowed the app access yet, or you may not see the work item. Open the "Drift Gate" panel on a work item once and select "Allow access". Then ask again from the work item.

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
