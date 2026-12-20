## Listing name

Drift Gate for ABAP

## Tagline

Catch behavioural drift in ABAP changes before a Jira work item moves to Done

## Summary

Compare two abapGit exports on a Jira work item. Inspect ABAP statements flagged for possible changes in behaviour, record review decisions and block a workflow transition until the change clears the gate.

## Description

A maintenance order query used to read orders for one plant. After an AI rewrite, it can read orders across plants. In a batch of ABAP changes, would your reviewer spot the missing filter?

Drift Gate helps QA and transport owners and development leads who manage SAP changes in Jira. Try the bundled demo to see the missing WHERE condition, a removed AUTHORITY-CHECK and a new suppression that silences a check. Open each finding to see the rule and the statements that triggered it.

For your own change, attach two abapGit exports of the same package to a Jira work item. Select the before and after archives in the Drift Gate panel and start a run. The app compares statements in programs, classes, interfaces and function groups. Each audited object and the batch get a verdict.

A FAIL requires a new run. For each REVIEW, a person approves or rejects the change in the panel. By default, the person who started an archive run cannot decide. In the demo, you can review your own run. When you rerun the corrected demo, an approval carries over because the object's files and findings stayed the same.

Add the Jira workflow validator to the transition you want to guard. It blocks that transition until there is a recorded run with no failures and identified people have recorded all required approvals. Ask the Rovo agent why a work item is blocked. It explains findings and never decides, approves or changes a verdict.

Attach a Markdown acceptance record to the work item to share the decisions, reviewers' account IDs and hashes of both audited archives. The hashes identify what was audited. The app cannot establish that the two archives are the true before and after states.

The open-source tool abap-mcp gives a before/after verdict on lint findings and structural changes. Drift Gate checks for behavioural drift in the statements themselves, such as which rows a query can read.

The engine performs a deterministic heuristic audit with REVIEW escalation. PASS means the rules found nothing to flag. A change to a join condition can still go undetected.

Rule-based, deterministic, runs without an LLM — built with AI.

SAP and ABAP are trademarks of SAP SE. Drift Gate is an independent project.

## Highlights

### Find the missing filter

Open the demo order query and see where the plant condition disappeared. Follow the finding back to the affected ABAP statement.

### Keep review decisions in Jira

See which objects still need a decision. Add the validator to a workflow transition so a failed run or a missing approval blocks the move to Done.

### Share the acceptance record

Attach a Markdown file with both archive hashes, the audit report and each reviewer's decision. Each later version includes the previous record's digest.

## What this listing does not include

This free Marketplace edition works with Jira only. The Confluence record page and the Context tab's page search belong to the edition installed by link. In this edition, the acceptance record is the Markdown file attached to the work item. The Context tab still searches Jira work items. Panel messages about Confluence refer to a connection this edition cannot have.

## Privacy and security answers

During the audit, no data leaves Atlassian; no external network access; no model calls.

Each installation has its own Forge SQL database on Atlassian. It stores run details and verdicts, file and finding hashes, findings with code excerpts, decisions with account IDs, times and comments, project settings, record attachment IDs, versions and digests. For one rule an excerpt can span an entire test-class include. The app does not store the archives. It reads them from Jira attachments and keeps their names, attachment IDs and SHA-256 hashes.

This edition requests two permissions. Both editions use them.

- `read:jira-work` reads work items and attachments and searches Jira for related work items.
- `write:jira-work` writes the searchable `aiGate` property and attaches the Markdown record in Jira. The linked edition can also add a link to the record page.

The edition installed by link requests six permissions in total. With Confluence connected, it uses four more.

- `read:space:confluence` lists spaces for the record and checks access.
- `read:page:confluence` finds the record page and reads its current version.
- `write:page:confluence` creates or updates the record page in the chosen space.
- `search:confluence` searches pages for object names in the Context tab.

People who can read the work item or the Confluence space can see the corresponding records, including code excerpts. Rovo receives no source code from the app. External MCP access is off by default. If enabled, authorised clients receive the answers they request. The `check-object` tool can return excerpts of supplied code and stores nothing.

On uninstallation, Atlassian soft deletes the Forge data and deletes it permanently after 28 days. Reinstalling does not automatically restore data. Request recovery within 21 days of the original uninstallation. Eligibility applies and the app must remain uninstalled during recovery. Jira attachments and Confluence pages remain until you delete them.

## Support and documentation

- Support email [CONTACT EMAIL]
- Documentation [DOCUMENTATION URL]
- Privacy statement [PRIVACY URL]
- Terms of use [TERMS URL]

## Review ticket

OPEN
