# Drift Gate video script

English title cards and captions only. Use one card per sentence in the opening. Keep captions clear of the code, verdicts and buttons throughout.

| # | Seconds | On screen | Caption |
| --- | --- | --- | --- |
| 1 | 18 | Two title cards, then the name Drift Gate on the second card. | AI changes ABAP in batches, and nobody independent signs off on the change. Drift Gate is for QA and transport owners and development leads who manage SAP changes in Jira. |
| 2 | 12 | Jira work item, Drift Gate panel, demo step 1. | Start the demo to compare two bundled ABAP archives. Rule-based, deterministic, runs without an LLM — built with AI. |
| 3 | 18 | Wave verdict FAIL, BLOCKED, object table, then the lost WHERE condition in ZCL_PM_ORDER_MGR. | Six of eleven objects fail. One query lost its plant filter and can now read orders from other plants. |
| 4 | 15 | ZCL_PM_AUTH, DR-AUTH-001, AUTHORITY-CHECK removed, Before. | The change removed an authorization check. A reviewer cannot approve a FAIL. |
| 5 | 14 | ZCL_PM_COST_CALC, DR-SUP-001, Before and After. | The query stayed the same. A new comment silences a check. |
| 6 | 14 | ZCL_PM_UTIL, Context and History. | Context finds work items and pages that mention this object. History shows who reviewed it before. |
| 7 | 15 | REVIEW for ZCL_PM_UTIL, Approve, APPROVED and self-approval. | The demo lets the person who started the run approve a REVIEW object. With real archives, another person must approve by default. |
| 8 | 20 | Earlier attempts to move to Done, corrected demo run, CLEARED, then Done. | Jira blocks Done until the run and required approvals are recorded. The fixes remove all six failures and the three approvals carry over. |
| 9 | 15 | Acceptance record attached in Jira and opened in Confluence. | The record shows who approved each REVIEW object and the hashes of both audited archives. |
| 10 | 12 | Rovo chat with Drift Gate, “Explain rule DR-AUTH-001” and the answer. | Rovo explains the rule without showing source code. It never decides, approves or changes a verdict. |
| 11 | 15 | Plain terminal with the MCP check-object call, two short sources and the returned verdict “fail”. | Check one file over MCP. Removing the authorization check returns FAIL without saving either source. |
| 12 | 10 | Closing title card with Drift Gate and [INSTALL-LINK]. | PASS only means the rules found no issue. Install Drift Gate at [INSTALL-LINK]. |

**Shot list**

## 1. Open with the review problem

Use the two sentences in the caption as the card text. Set SAP and ABAP in plain type. SAP and ABAP are trademarks of SAP SE. Drift Gate is an independent project.

**Before the shoot**, use an English demo site with Rovo and the shared installation. Keep browser controls, other applications, branding and notifications out of frame. Never open “Producer (declared, not verified)” under “Audit two attachments”.

- Use a company-managed space. In Space settings > Workflows > “Edit workflow”, choose the transition to Done. Under “Rules”, select the plus beside “Validate details”, choose “Drift Gate: acceptance cleared”, then “Select”, “Add” and “Update workflow”. Check for “Workflow updated”.
- In Atlassian Administration > Apps > Sites > your site > “Connected apps”, choose “Drift Gate for ABAP” > “View app details”. On the “Details” tab, find “TOOLS” and “Expose tools to MCP-compatible apps”. To turn on the seven MCP tools, select “Enable tools” and confirm with “Enable”. Check that the setting reads “Enabled”. Add the remote server and sign in as in “Use the tools from an MCP client (optional)” in `docs/SETUP.md`. Check that `check-object` is available before recording.
- Connect Confluence under “Connected apps”. In Space settings > Apps > “Drift Gate”, choose a space under “Confluence space for the acceptance record” where the app can add pages. Leave “Independent approval” and “Allow demo runs” on.
- Use one account that can edit and transition work items. Prepare the separate work item and page in scene 6 first. Create a fresh work item called “Drift Gate tour” for scenes 2–10. Capture the two refusals for scene 8 at the cues in scenes 2 and 3.

## 2. Run the bundled demo

Before starting a run, try to move “Drift Gate tour” to Done. Save the first refusal for scene 8. Open “View app actions” > “Drift Gate” on the work item. If asked, select “Allow access” and accept before recording the panel.

Show “NO RUN” and “No acceptance run yet.” Under “Try it with the demo”, select “Run the demo (step 1: the AI change)”. Hold on “The audit is running.” Let the panel update.

## 3. Read the verdict and the object table

Keep “DEMO”, “Demo step 1”, “BLOCKED” and “Blocked: 6 object(s) failed. Correct the code and run again.” readable. Add “Wave verdict: FAIL” as a title over the summary “11 object(s): 6 FAIL · 3 REVIEW · 2 PASS”. Show the “Object” and “Verdict” columns with FAIL first.

Select “Details” for `ZCL_PM_ORDER_MGR`. In “Findings”, show `DR-DB-002` and the WHERE clause. Point to `AND werks = @iv_werks` under “Before” and its absence under “After”. Select “Close”. Try Done again **before any approval on this work item** and save the second refusal for scene 8.

## 4. Read the missing authorization check

Select “Details” for `ZCL_PM_AUTH`. Frame “FAIL” and “Findings” with `DR-AUTH-001`, “AUTHORITY-CHECK removed” and the file and line. Hold on `AUTHORITY-CHECK OBJECT 'I_QMEL'` under “Before”. The removed statement has no “After” excerpt. Under “Decision”, show “Only REVIEW objects are decided. A FAIL is resolved by a new run with corrected code.” Select “Close”.

## 5. Find the suppression

Select “Details” for `ZCL_PM_COST_CALC`. In “Findings”, show `DR-SUP-001`, “New check suppression added”. Match the last line of the query under “Before” and “After” so the added `"#EC CI_NOORDER` is readable. Select “Close”.

## 6. Look up the same object in two tabs

**Before the shoot**, create another Jira work item and a Confluence page you can view. Put `ZCL_PM_UTIL` in the text of both. Allow a minute for search. On that other work item, run demo step 1 and approve `ZCL_PM_UTIL` as in scene 7 to give History an earlier decision.

On “Drift Gate tour”, select “Details” for `ZCL_PM_UTIL`. Select “Context”. Show the other work item's key and summary and the page title under “Work items that mention ZCL_PM_UTIL” and “Confluence pages that mention ZCL_PM_UTIL”. Select “History”. Hold on that work item's “DEMO” row with “REVIEW”, “APPROVED” and “Decided by”.

## 7. Record a decision

There is only one person on this site, so a second person cannot perform the approval. The demo permits self-approval even with “Independent approval” on.

In “Details” for `ZCL_PM_UTIL`, return to “Findings”. Show “REVIEW”, `DR-AUTH-001` and `DR-HYG-002`. Under “Decision”, select “Approve”. Hold on “Decision recorded for ZCL_PM_UTIL: APPROVED.” and the row's “APPROVED” and “self-approval”. The gate remains “BLOCKED”.

## 8. Try the transition again

Open with the two earlier “Transition failed” shots, labelled “Before the run” and “Before approvals”. Keep the validator's words readable.

- “Drift Gate: no acceptance run yet. Open the Drift Gate panel on this work item and start a run.”
- “Drift Gate: blocked — 6 failed, 0 rejected, 3 open review(s). Open the Drift Gate panel on this work item.”

Return to the state after scene 7. Follow “Try it” under “Block a workflow transition”. In step 1, use “Details” > “Approve” for `ZCL_PM_LOCK_MGR` and `ZCL_PM_AUTHCHECK` after reviewing each. Show all three approvals with the gate still “BLOCKED”.

Select “Run the demo (step 2: corrected code)”. Cut the wait. Hold on “Demo step 2”, “11 object(s): 0 FAIL · 3 REVIEW · 8 PASS” and “APPROVED” with “carried over from run” on the three unchanged REVIEW rows. Show “CLEARED” and “Cleared: every object passed or was approved.” Move the work item to Done and hold on “Done”.

## 9. Attach the acceptance record

Under “Acceptance record”, select “Attach the acceptance record”. Wait for “The acceptance record is attached to this work item.” Show “Attached record:” and the `drift-gate-record-` filename ending in `.md`. Follow “Record page in Confluence:”. Frame “Decisions” with the approver and “carried over from run”, then “Input hashes” with both SHA-256 values. The hashes identify what was audited. They cannot establish that the archives are the true before and after states.

## 10. Ask about the rule

Stay on the cleared work item. Open Rovo chat, search for “Drift Gate” in the agent switcher and select the agent. Choose just “Explain rule DR-AUTH-001”. Hold on the question and the explanation naming `DR-AUTH-001` and describing the removed authorization check. Wording varies. Keep the answer free of source code and never type a request for approval.

## 11. Check one file over MCP

Frame only a plain terminal with no client name, window title or sign-in details. Use a short standalone program to isolate the removal from scene 4. Show the MCP `check-object` call with these complete inputs.

```json
{
  "objectType": "PROG",
  "objectName": "ZDEMO",
  "oldSource": "REPORT zdemo.\nAUTHORITY-CHECK OBJECT 'I_QMEL' ID 'ACTVT' FIELD '03'.\nWRITE 'x'.\n",
  "newSource": "REPORT zdemo.\nWRITE 'x'.\n"
}
```

Hold on the actual response with `"verdict": "fail"` and `"rule_id": "DR-AUTH-001"` readable. This single-file check stores nothing and leaves the work item alone.

## 12. Close with the limit and the link

Set “Drift Gate” above “A deterministic heuristic audit with REVIEW escalation”. Use the caption as the card text below it and keep [INSTALL-LINK] visible throughout.
