# Drift Gate video script

The video is 2 minutes and 24 seconds long: 22 scenes with English captions and music. A label in the top right corner of a scene says what the picture is: “Illustration”, “App capture, demo data”, “App capture and illustration” or “App capture, real-code sample”. The title card and the closing card carry no label. In every capture the account's name and avatar are covered.

| # | Seconds | On screen | Caption |
| --- | --- | --- | --- |
| 1 | 7.5 | Illustration: “One query in the package”, before and after; in “After” the line `AND werks = @iv_werks` is missing. | An AI tool rewrote this query. The plant filter is gone. |
| 2 | 4.5 | Illustration: “The program” without that line reaches the orders of “Plant 1” to “Plant 5”. | Now the program can read the orders of every plant. |
| 3 | 6 | Illustration: the files of “One package” and a sheet “Sign-off” with an empty signature line. | AI tools rewrite ABAP a whole package at a time. Who signs off? |
| 4 | 6 | Title card: “Drift Gate for ABAP”, “Rule-based”, “Deterministic”, a barrier in front of a “Work item”. | An acceptance gate in Jira for ABAP code that an AI tool has changed. |
| 5 | 6 | Illustration: the badges “QA”, “Transport owners” and “Development leads”, linked to a “Work item”. | For QA, transport owners and development leads who manage SAP changes in Jira. |
| 6 | 6 | App capture and illustration: `panel-no-run.png`, the two attachment fields; a drawn ZIP file. | Attach two abapGit exports to a work item: before and after. |
| 7 | 6 | App capture, demo data: `demo-step-1-blocked.png`, BLOCKED; a drawn barrier closes. | We run the bundled demo. The gate says BLOCKED. |
| 8 | 6 | App capture, demo data: `object-table.png`; a drawn counter ends on 6 FAIL, 3 REVIEW, 2 PASS. | Every object gets a verdict: PASS, REVIEW or FAIL. |
| 9 | 6 | App capture, demo data: `object-table.png`, then `details-fail.png` with DR-AUTH-001, the file and the line. | Each finding names its rule, the file and the line. |
| 10 | 6 | App capture, demo data: `details-before-after.png`, ZCL_PM_COST_CALC under “Before” and “After”. | It shows the code before and after: here, a new check suppression. |
| 11 | 6 | App capture and illustration: `transition-refused-blocked.png`, Transition failed; a drawn barrier stays closed. | With the workflow rule in place, Jira refuses the transition. |
| 12 | 4.5 | App capture, demo data: `details-fail.png`, the note under “Decision” for ZCL_PM_AUTH. | A FAIL cannot be approved. It needs corrected code. |
| 13 | 9 | App capture, demo data: `details-review-decision.png`, the REVIEW finding of ZCL_PM_UTIL, then “Approve” and “Reject”. | In the demo, whoever started the audit may approve. With your own archives, another person must, by default. |
| 14 | 6 | App capture, demo data: `decision-recorded.png` and `row-approved.png`, the decision for ZCL_PM_UTIL under the BLOCKED gate. | The decision is recorded. The failed objects still hold the gate. |
| 15 | 6 | App capture, demo data: `demo-step-2-carried-over.png`, three rows APPROVED, carried over from run. | Corrected code, new run: decisions on unchanged objects carry over. |
| 16 | 6 | App capture and illustration: `gate-cleared.png`, CLEARED; a drawn barrier opens. | Every object passed or was approved: the gate is CLEARED. |
| 17 | 7.5 | App capture, demo data: `record-attached.png`, then `record-page-hashes.png` with both SHA-256 values. | The acceptance record states who decided what, on which archives. |
| 18 | 7.5 | App capture, real-code sample: the panel after a run on the published real-code pair, 19 objects. | Your own archives get the same audit. Here: real code, 19 objects. |
| 19 | 6 | App capture and illustration: `agent-answer.png`, the Rovo agent's answer; drawn switches, only “Read” is on. | A Rovo agent explains the results. It can only read. |
| 20 | 9 | Illustration: an “AI client” sends one file, “Before” and “After”, over “MCP”; “Seven tools, all read-only”. | Over MCP, an AI client checks one file of its own, before and after. Nothing is stored. |
| 21 | 7.5 | Illustration: “14 active rules” by id; “Run 1” and “Run 2” end on the same counts. | Fixed rules, no language model: same archives, same verdicts. |
| 22 | 9 | Closing card: “Drift Gate for ABAP”, the limit of a PASS, the address `driftgate.bansemir.net`. | Run the two-step demo in Jira. No SAP system is needed. |

**Scenes**

## 1. The change (rows 1 to 5)

All five scenes are drawn. The query in row 1 illustrates the demo's finding `DR-DB-002` in `ZCL_PM_ORDER_MGR`: the corrected code holds `AND werks = @iv_werks`, and the AI change dropped it. The query on screen is shortened and is not the demo's source text. In “After”, a note reads “The filter for the plant is gone”.

Row 4 is the title card. SAP and ABAP are set in plain type. Row 5 names the people the app is for.

## 2. The audit (rows 6 to 10)

Rows 6 to 10 show pictures of the setup guide, cropped and enlarged, with drawn marks on top. The pictures are the files the table names, in `docs/images/setup/`.

- Row 6: the two fields under “Audit two attachments”, “Before: the export from before the AI change” and “After: the export from after the AI change”.
- Row 7: “DEMO”, “Demo step 1”, “BLOCKED” and “Blocked: 6 object(s) failed. Correct the code and run again.”
- Row 8: the object table. The drawn counter ends on the figures of the summary “11 object(s): 6 FAIL · 3 REVIEW · 2 PASS”.
- Row 9: “Details” for `ZCL_PM_AUTH` with “FAIL”, `DR-AUTH-001`, “AUTHORITY-CHECK removed” and “zcl_pm_auth.clas.abap, line 18”.
- Row 10: “Details” for `ZCL_PM_COST_CALC`: the same query under “Before” and “After”, with the added `"#EC CI_NOORDER`.

## 3. The decision (rows 11 to 16)

- Row 11: Jira's “Transition failed” with the validator's words “Drift Gate: blocked — 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item.”
- Row 12: “Details” for `ZCL_PM_AUTH` with the note “Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code.”
- Row 13: “Details” for `ZCL_PM_UTIL` with “REVIEW” and `DR-AUTH-001`, then “Decision” with “Approve” and “Reject”. The demo permits self-approval even with “Independent approval” on.
- Row 14: “Decision recorded for ZCL_PM_UTIL: APPROVED.” while the gate still reads “BLOCKED”.
- Row 15: the three REVIEW rows of demo step 2 carry “APPROVED”, “self-approval” and “carried over from run”.
- Row 16: “CLEARED”, “Cleared: every object passed or was approved.” and the summary “11 object(s): 0 FAIL · 3 REVIEW · 8 PASS”.

## 4. The record (rows 17 to 22)

- Row 17: “Attached record:” with the `drift-gate-record-` filename ending in `.md`, and “Record page in Confluence:”. Then the record page's table with the SHA-256 values of both archives. The hashes identify what was audited. They cannot establish that the archives are the true before and after states.
- Row 18: a run on the published real-code pair, `docs/samples/real-code-old.zip` and `docs/samples/real-code-new.zip`, with no “DEMO” label and the summary “19 object(s): 0 FAIL · 3 REVIEW · 16 PASS”. A card reads “Open-source abapGit package src/persist, before and after a rewrite by an AI coding agent”. This capture is not one of the guide's pictures.
- Row 19: the Rovo agent's explanation of a rule. `agent-answer.png` is a picture of the functional specification on the website, not of the guide. The drawn switches show “Read” on, “Approve” and “Reject” struck through and “Change a verdict” off.
- Row 20: a drawing of the MCP access. The list names the seven tools: `check-object`, `list-rules`, `explain-rule`, `gate-status`, `object-findings`, `open-reviews` and `object-history`. `check-object` stores nothing. The video does not show that an admin turns the tools on first; the guide's section “Use the tools from an MCP client (optional)” does.
- Row 21: the active rules by id: `DR-DB-001`, `DR-DB-002`, `DR-DB-005`, `DR-SIG-001`, `DR-AUTH-001`, `DR-TXN-001A`, `DR-LCK-001`, `DR-SUP-001`, `DR-HYG-001`, `DR-HYG-002`, `DR-STR-001`, `DR-OBJ-001`, `DR-OBJ-002` and `DR-MET-001`. Two runs of the same archives end on the same counts, 6 FAIL, 3 REVIEW and 2 PASS. A card says what a PASS means.
- Row 22: “Drift Gate for ABAP” above “PASS only means the rules found no issue.” and the address `driftgate.bansemir.net`, which leads to the setup guide at `https://bansemir.net/drift-gate/`. Below it: “SAP and ABAP are trademarks or registered trademarks of SAP SE. Drift Gate is an independent app.”

## How the video was made

- Every scene is drawn and animated with code and rendered to video. The music is computed by a script, without recordings or samples.
- The pictures of the app are thirteen pictures of the setup guide, `agent-answer.png` from the functional specification on the website, and one capture of the real-code run.
- The typefaces are Barlow, Barlow Condensed and JetBrains Mono, all under the SIL Open Font License 1.1.
- No scene shows another company's logo, and no scene opens the list under “Producer (declared, not verified)”.
