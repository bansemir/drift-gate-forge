<!-- Draft for the owner to review before publishing. Replace [PUBLISHER NAME], [POSTAL ADDRESS], [CONTACT EMAIL] and [DATE]. -->

# Drift Gate for ABAP — Privacy statement

Last updated [DATE]

## Publisher and contact

[PUBLISHER NAME], a freelance consultant in Germany, publishes Drift Gate for ABAP. Write to [POSTAL ADDRESS] or email [CONTACT EMAIL] for support.

To exercise your rights of access, correction, erasure, restriction, portability or objection, contact [CONTACT EMAIL]. The publisher cannot see or change the data that the app stores in your site's installation. For that data, contact the administrator of your Jira site.

## What Drift Gate reads, stores and writes

Drift Gate reads Jira work items and their attachments. For an audit, it reads two abapGit exports of the same ABAP package. The Context tab searches work items and, if connected, Confluence pages for mentions of an object name.

The app does not store the archives. It reads them from the work item's attachments for the run and keeps only their names, attachment ids and hashes.

The app stores the following data for your site.

- Findings, including the code excerpts in their evidence. These can be whole statements and, for one rule (`DR-HYG-002`, test classes shrunk or removed), a complete test-class include. Very long excerpts are shortened for storage, and the panel says so.
- Each object's type, name, verdict and SHA-256 hashes of its files and findings. The hashes determine whether a decision carries over to a new run.
- Run details including the work item, who started the run and when, the wave name, the declared producer, the attachment names and ids, the SHA-256 hashes of both archives, the verdicts, the engine and rule-catalog versions, and the error text of a failed run.
- Each decision, including the person's account id, approval or rejection, time, comment, whether it was a self-approval and, for a carried decision, the original run.
- Project settings for independent approval, demo runs and the Confluence space chosen for records, if any.
- The last record attachment id, the Confluence page id and link if applicable, and whether the last record job could write the page. For each record the app keeps its version number, the time it was written, its digest and the previous version's digest.

Drift Gate writes to a work item in three ways.

1. It sets the searchable `aiGate` property with the gate status, reason, counts of FAIL objects and rejected and open reviews, wave verdict, run, demo and identical-input flags, and time of writing.
2. When someone requests an acceptance record, it attaches a Markdown file with the run, archive hashes, decisions, people who made them and audit report, including code excerpts.
3. With Confluence connected and a space chosen, it links to the record page there.

Drift Gate writes one Confluence page per run in the chosen space. The page includes findings, code excerpts and decisions, and mentions the Atlassian accounts of the person who started the run and everyone who decided. To fit a large record on the page, the app may omit excerpts or shorten findings. If the record still exceeds the limit, the app writes no page.

## Where the data stays

At installation, Atlassian provisions Forge SQL storage for your site. The app keeps its data in its own database on Atlassian's Forge platform, inside your site's installation. Jira and Confluence hold the content written to them.

The audit runs inside the app. Nothing leaves Atlassian during the audit. The app has no external network access and calls no language model. The optional tools below return answers to the people and clients that request them.

## Who can see the data

People who can view the Jira work item can see its panel and attached records. Context searches use your permissions. Everyone who may read the Confluence space can read the page and its excerpts. Space editors can change the page.

## What Rovo and MCP clients receive

When you ask the Rovo agent a question, Atlassian's Rovo processes your question and the answers from the app's read-only actions. These answers include gate status, verdicts, rule ids, object names, file names and line ranges. For an object that was decided, they also include the decision, its time and the Atlassian account id of the person who decided. They contain no source code and no decision comments. The agent explains results. It never decides, approves or changes a verdict.

External access through the Model Context Protocol (MCP) is off by default. If an admin enables the tools and you authorise an external MCP client, that client receives the answers it requests through Atlassian. The six work-item and rule tools return no source code. Work-item results are limited to items you may browse.

The seventh tool, `check-object`, audits two versions of a source file you supply. It returns the verdict and findings with excerpts of those sources to your MCP client. It stores nothing.

## Retention and deletion

Drift Gate keeps its data in your site's Forge storage while installed. When you uninstall the app, Atlassian marks the data as deleted (it is soft deleted) and keeps it for its retention period, currently 28 days from uninstallation. Atlassian then deletes it for good.

Reinstalling creates a new installation and does not automatically restore data. To recover retained data, request recovery from Atlassian within 21 days of the original uninstallation. Recovery depends on eligibility and requires the app to be uninstalled.

If you already reinstalled, data in the replacement installation will not carry over. Uninstall the replacement before submitting a request. This does not restart either deadline. Keep the app uninstalled until Atlassian finishes processing the request.

Acceptance records attached to Jira work items and record pages in Confluence are your site's content. They stay there after uninstallation until you delete them in Jira or Confluence.

## What the publisher can see

The publisher has no access to your site or the app's stored data. Atlassian shows the publisher technical logs and metrics unless a site admin turns off the corresponding switches in Atlassian Administration under “Analytics access”, “Logs access” and “Custom metrics access”.

Log entries can include work item keys and ids; project, space, run, job, attachment and page ids; account type, permission check results, action names, language, outcomes, timings and memory use. Errors can include messages and stack traces. When the app retries a database statement after a transport failure, it logs the first 60 characters of the SQL statement.
