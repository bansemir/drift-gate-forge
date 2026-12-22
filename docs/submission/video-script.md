# Drift Gate video script

English title cards and captions only. Each title card has a row of its own. Keep captions clear of the code, verdicts and buttons throughout. Cover the account's name and avatar in every picture.

| # | Seconds | On screen | Caption |
| --- | --- | --- | --- |
| 1 | 7 | Title card. | AI tools can now rewrite ABAP, SAP's programming language, a batch of programs at a time. |
| 2 | 8 | Title card. | In the demo, one rewritten query lost its plant filter. Who signs off on reading orders from other plants? |
| 3 | 8 | Title card with the name Drift Gate for ABAP. | For QA, transport owners and development leads who manage SAP changes in Jira. |
| 4 | 7 | Jira work item, first try at Done, Transition failed. | This work item carries an AI change. Jira refuses Done: nothing has been audited yet. |
| 5 | 7 | Drift Gate panel, NO RUN, the two attachment fields. | The panel takes two archives of one package: before and after the AI change. |
| 6 | 7 | Demo step 1 selected, the audit is running. | The demo runs the same audit on a fictional plant maintenance package. |
| 7 | 8 | BLOCKED, 11 objects: 6 FAIL, 3 REVIEW, 2 PASS. | Fixed rules give each of the 11 objects a verdict: 6 FAIL, 3 REVIEW, 2 PASS. No AI model is called. |
| 8 | 7 | Second try at Done, Transition failed with the counts. | A second try at Done fails. Jira blocks the transition until the gate is cleared. |
| 9 | 7 | Object table with the verdicts. | FAIL needs corrected code and a new audit. REVIEW waits for a person's decision. |
| 10 | 8 | ZCL_PM_ORDER_MGR, DR-DB-002, the lost WHERE condition. | The query from the start: its plant filter is gone, so it can read orders from other plants. |
| 11 | 8 | ZCL_PM_AUTH, DR-AUTH-001, then ZCL_PM_COST_CALC, DR-SUP-001. | Two more FAILs: a removed authorization check, and a new comment that silences a code check. |
| 12 | 8 | REVIEW for ZCL_PM_UTIL, the finding. | REVIEW: the rules are not sure. This check left one class but appears elsewhere in the change. |
| 13 | 6 | ZCL_PM_UTIL, Context. | The reviewer sees which work items and Confluence pages mention the object. |
| 14 | 9 | Approve, APPROVED and self-approval. | In the demo, whoever started the audit may approve. With your own archives, another person must, by default. |
| 15 | 7 | Three approvals, the gate still BLOCKED. | Three approvals are in. Six objects still FAIL, so the gate stays blocked. |
| 16 | 7 | Demo step 2, 0 FAIL, CLEARED. | Corrected code, audited again: the plant filter is back. 0 FAIL, and the gate is CLEARED. |
| 17 | 7 | The three REVIEW rows, carried over from run. | The three approvals carry over: those objects and their findings did not change. |
| 18 | 4 | The work item in status Done. | The third try at Done goes through. |
| 19 | 7 | Acceptance record attached in Jira. | The acceptance record: a file on the work item and, with Confluence connected, a page. |
| 20 | 5 | Record page in Confluence, Decisions. | The record names who approved each REVIEW object, and when. |
| 21 | 6 | Record page in Confluence, Input hashes. | It lists the hashes of both archives, which identify what was audited. |
| 22 | 5 | A run on two attached archives of real code, 19 objects, no demo. | Your own archives get the same audit. Here: real code, 19 objects. |
| 23 | 8 | Rovo chat with Drift Gate, the question and the answer. | In Rovo chat, the Drift Gate agent explains a rule or a block. It reads results and never decides. |
| 24 | 9 | Plain terminal with the MCP check-object call and the returned verdict. | Over MCP, an AI client checks one file of its own, before and after. Nothing is stored. |
| 25 | 9 | Closing title card with Drift Gate for ABAP and [INSTALL-LINK]. | PASS only means the rules found no issue. Install Drift Gate at [INSTALL-LINK]. |

**Shot list**

## 1. The problem (rows 1 to 3)

Use each row's caption as the card text. On the third card, set “Drift Gate for ABAP” above “An acceptance gate in Jira”. Set SAP and ABAP in plain type. SAP and ABAP are trademarks of SAP SE. Drift Gate is an independent project.

**Before the shoot**, use an English demo site with Rovo and the shared installation. Keep browser controls, other applications, branding and notifications out of frame. Never open “Producer (declared, not verified)” under “Audit two attachments”.

- Use a company-managed space. In Space settings > Workflows > “Edit workflow”, choose the transition to Done. Under “Rules”, select the plus beside “Validate details”, choose “Drift Gate: acceptance cleared”, then “Select”, “Add” and “Update workflow”. Check for “Workflow updated”.
- In Atlassian Administration > Apps > Sites > your site > “Connected apps”, choose “Drift Gate for ABAP” > “View app details”. On the “Details” tab, find “TOOLS” and “Expose tools to MCP-compatible apps”. To turn on the seven MCP tools, select “Enable tools” and confirm with “Enable”. Check that the setting reads “Enabled”. Add the remote server and sign in as in “Use the tools from an MCP client (optional)” in `docs/SETUP.md`. Check that `check-object` is available before recording.
- Connect Confluence under “Connected apps”. In Space settings > Apps > “Drift Gate”, choose a space under “Confluence space for the acceptance record” where the app can add pages. Leave “Independent approval” and “Allow demo runs” on.
- Use one account that can edit and transition work items. Prepare the separate work item and page in section 5 first. Create a fresh work item called “Drift Gate tour” for rows 4 to 21 and 23.

## 2. Blocked (rows 4 and 5)

Before starting a run, try to move “Drift Gate tour” to Done. Show Jira's “Transition failed”. Keep the validator's words readable.

“Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run.”

Open “View app actions” > “Drift Gate” on the work item. If asked, select “Allow access” and accept before recording the panel. Show “NO RUN” and “No acceptance run yet.” Under “Audit two attachments”, frame both fields, “Before: the export from before the AI change” and “After: the export from after the AI change”.

## 3. The audit (rows 6 to 9)

Under “Try it with the demo”, select “Run the demo (step 1: the AI change)”. Hold on “The audit is running.” Let the panel update.

Keep “DEMO”, “Demo step 1”, “BLOCKED” and “Blocked: 6 object(s) failed. Correct the code and run again.” readable. Hold on the summary “11 object(s): 6 FAIL · 3 REVIEW · 2 PASS”.

Try Done again **before any approval on this work item**. Show “Transition failed” with the validator's counts.

“Drift Gate: blocked — 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item.”

Return to the object table. Show the “Object” and “Verdict” columns with FAIL first.

## 4. Why it failed (rows 10 and 11)

Select “Details” for `ZCL_PM_ORDER_MGR`. In “Findings”, show `DR-DB-002` and the WHERE clause. Point to `AND werks = @iv_werks` under “Before” and its absence under “After”. Select “Close”.

Select “Details” for `ZCL_PM_AUTH`. Frame “FAIL” and “Findings” with `DR-AUTH-001`, “AUTHORITY-CHECK removed” and the file and line. Hold on `AUTHORITY-CHECK OBJECT 'I_QMEL'` under “Before”. The removed statement has no “After” excerpt. Select “Close”.

Select “Details” for `ZCL_PM_COST_CALC`. In “Findings”, show `DR-SUP-001`, “New check suppression added”. Match the last line of the query under “Before” and “After” so the added `"#EC CI_NOORDER` is readable. Select “Close”.

## 5. A person decides (rows 12 to 15)

**Before the shoot**, create another Jira work item and a Confluence page you can view. Put `ZCL_PM_UTIL` in the text of both. Allow a minute for search.

On “Drift Gate tour”, select “Details” for `ZCL_PM_UTIL`. In “Findings”, show “REVIEW” and `DR-AUTH-001`. Frame the sentence that says the statement was “found verbatim elsewhere in the new wave”.

Select “Context”. Show the other work item's key and summary and the page title under “Work items that mention ZCL_PM_UTIL” and “Confluence pages that mention ZCL_PM_UTIL”. The “History” tab is not shown.

There is only one person on this site, so a second person cannot perform the approval. The demo permits self-approval even with “Independent approval” on.

In “Details” for `ZCL_PM_UTIL`, return to “Findings”. Under “Decision”, select “Approve”. Hold on “Decision recorded for ZCL_PM_UTIL: APPROVED.” and the row's “APPROVED” and “self-approval”. The gate remains “BLOCKED”.

Follow “Try it” under “Block a workflow transition”. In step 3, use “Details” > “Approve” for `ZCL_PM_LOCK_MGR` and `ZCL_PM_AUTHCHECK` after reviewing each. Show all three approvals with the gate still “BLOCKED”.

## 6. Corrected and cleared (rows 16 to 18)

Select “Run the demo (step 2: corrected code)”. Cut the wait. Hold on “Demo step 2” and “11 object(s): 0 FAIL · 3 REVIEW · 8 PASS”. Show “CLEARED” and “Cleared: every object passed or was approved.”

Show “APPROVED” with “carried over from run” on the three unchanged REVIEW rows.

On the third try, move the work item to Done and hold on “Done”.

## 7. On record (rows 19 to 21)

Under “Acceptance record”, select “Attach the acceptance record”. Wait for “The acceptance record is attached to this work item.” Show “Attached record:” and the `drift-gate-record-` filename ending in `.md`.

Follow “Record page in Confluence:”. Frame “Decisions” with the approver and “carried over from run”.

Frame “Input hashes” with both SHA-256 values. The hashes identify what was audited. They cannot establish that the archives are the true before and after states.

## 8. Beyond the demo (rows 22 to 24)

On a separate work item, attach `docs/samples/real-code-old.zip` and `docs/samples/real-code-new.zip`. Under “Audit two attachments”, choose the old archive for “Before” and the new one for “After”. Select “Start the acceptance run”. Frame the panel from the heading “Drift Gate” to the line that starts “Findings:”, without the work item's title or the object table. There is no “DEMO” label. Keep “Before: real-code-old.zip · After: real-code-new.zip” and “19 object(s): 0 FAIL · 3 REVIEW · 16 PASS” readable.

Return to the cleared work item. Open Rovo chat, search for “Drift Gate” in the agent switcher and select the agent. Choose just “Explain rule DR-AUTH-001”. Hold on the question and the explanation naming `DR-AUTH-001` and describing the removed authorization check. Wording varies. Keep the answer free of source code and never type a request for approval.

Frame only a plain terminal with no client name, window title or sign-in details. Use a short standalone program to isolate the removal from row 11. Show the MCP `check-object` call with these complete inputs.

```json
{
  "objectType": "PROG",
  "objectName": "ZDEMO",
  "oldSource": "REPORT zdemo.\nAUTHORITY-CHECK OBJECT 'I_QMEL' ID 'ACTVT' FIELD '03'.\nWRITE 'x'.\n",
  "newSource": "REPORT zdemo.\nWRITE 'x'.\n"
}
```

Hold on the actual response with `"verdict": "fail"` and `"rule_id": "DR-AUTH-001"` readable. This single-file check stores nothing and leaves the work item alone.

## 9. The limit and the link (row 25)

Set “Drift Gate for ABAP” above “A deterministic heuristic audit with REVIEW escalation”. Use the caption as the card text below it and keep [INSTALL-LINK] visible throughout.
