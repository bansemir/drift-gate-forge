<!-- Draft for the owner to review before publishing. Replace [PUBLISHER NAME], [POSTAL ADDRESS], [CONTACT EMAIL] and [DATE]. -->

# Drift Gate for ABAP — Privacy statement

Last updated [DATE]

## Who is responsible for the data

Drift Gate processes data about the people who use the app on a Jira site. The controller under the GDPR is the organisation that runs the Jira site and installed the app, usually your employer or client. The publisher provides the app and processes this data only on the organisation’s behalf (Art. 28 GDPR). The app runs on Atlassian’s Forge platform, with Atlassian acting as a sub-processor. The publisher, not Atlassian, answers to users for how the app handles data.

The publisher ([PUBLISHER NAME], [POSTAL ADDRESS], [CONTACT EMAIL]) is the controller for messages you send it and for the logs, metrics and installation details Atlassian shows it. The publisher has not appointed a data protection officer and is under no obligation to do so.

## Publisher and contact

[PUBLISHER NAME], a freelance consultant in Germany, publishes Drift Gate for ABAP. Write to [POSTAL ADDRESS] or email [CONTACT EMAIL] for support.

## Purposes and legal bases

The app records who started a run and who approved or rejected an object so you can trace the acceptance of a code change. The organisation responsible chooses the legal basis, which may be its legitimate interest in documenting acceptance (Art. 6(1)(f) GDPR) or the performance of the employment contract (Art. 6(1)(b) GDPR).

The publisher processes your messages to answer them and uses logs, metrics and installation details to find errors and run the app securely, all in the publisher’s legitimate interest (Art. 6(1)(f) GDPR).

## Your rights

You have the right to access (Art. 15 GDPR), rectification (Art. 16), erasure (Art. 17), restriction of processing (Art. 18) and data portability (Art. 20).

**You have the right to object at any time on grounds relating to your particular situation (Art. 21 GDPR) if processing is based on a legitimate interest (Art. 6(1)(f) GDPR).**

For data the app stores on your Jira site, contact the organisation that runs the site, for example the site admin or the organisation’s data protection officer. The publisher has no access to this data. The app has no function to correct or delete individual runs or decisions, so the organisation can delete the app’s data only as a whole by uninstalling it and can delete Jira and Confluence records in those services.

Where the publisher is the controller, email [CONTACT EMAIL].

## Right to complain

You can lodge a complaint with a data protection supervisory authority, particularly in the member state where you usually live, where you work or where the alleged infringement took place (Art. 77 GDPR).

## What Drift Gate reads, stores and writes

Drift Gate reads Jira work items and their attachments. For an audit, it reads two abapGit exports of the same ABAP package. The Context tab searches work items and, if connected, Confluence pages for mentions of an object name.

The app does not store the archives. It reads them from the work item's attachments for the run and keeps only their names, attachment ids and hashes.

The personal data the app processes includes (1) the Atlassian account id of the person who starts a run and the start time, (2) for each decision, the account id, approval or rejection, time, comment and whether it was a self-approval, (3) mentions of these accounts in the Confluence record, which cause Confluence to notify each person mentioned every time the page is written, and (4) details that can identify people, such as names or developer initials in code excerpts, comments, the wave name or file names. The app does not read or store names or email addresses from Atlassian profiles.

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

Decision comments appear in the attached acceptance record and on the record page in Confluence.

## Where the data stays

At installation, Atlassian provisions Forge SQL storage for your site. The app keeps its data in its own database on Atlassian's Forge platform, inside your site's installation. Jira and Confluence hold the content written to them.

The audit runs inside the app. Nothing leaves Atlassian during the audit. The app has no external network access and calls no language model. The optional tools below return answers to the people and clients that request them.

## Recipients and place of processing

Atlassian receives data as the operator of Jira, Confluence, Rovo and the Forge platform. The publisher does not share data with anyone else or sell it.

According to Atlassian’s documentation as of 21 December 2026, the app’s data is held in Atlassian’s Forge storage in the location an admin has chosen for your Jira site. If the admin makes no choice or selects “Global”, Atlassian chooses the location. This choice covers everything the app stores (runs, decisions, findings with code excerpts and settings), while acceptance records attached to work items and record pages are content in your site’s Jira and Confluence. Atlassian’s documentation does not say where technical logs are stored. Atlassian aims to run the app in the same location but may run individual calls elsewhere. For transfers outside the European Economic Area, Atlassian names the EU-U.S. Data Privacy Framework and, where no adequacy decision applies, standard contractual clauses.

## Who can see the data

People who can view the Jira work item can see its panel and attached records. Context searches use your permissions. Everyone who may read the Confluence space can read the page and its excerpts. Space editors can change the page.

The History tab for an object shows who made decisions about the same object in other work items you may view.

## What Rovo and MCP clients receive

When you ask the Rovo agent a question, Atlassian's Rovo processes your question and the answers from the app's read-only actions. These answers include gate status, verdicts, rule ids, object names, file names and line ranges. For an object that was decided, they also include the decision and the Atlassian account id of the person who decided, but only `object-history` includes the time of the decision. They contain no source code and no decision comments. The agent explains results. It never decides, approves or changes a verdict.

External access through the Model Context Protocol (MCP) is off by default. If an admin enables the tools and you authorise an external MCP client, that client receives the answers it requests through Atlassian. The six work-item and rule tools return no source code. Work-item results are limited to items you may browse.

The operator of an external MCP client decides what the client does with the answers, including whether it passes them on to a language model provider.

The seventh tool, `check-object`, audits two versions of a source file you supply. It returns the verdict and findings with excerpts of those sources to your MCP client. It stores nothing.

## Required data and automated decisions

You have no legal or contractual obligation to provide data to the publisher. The app records your Atlassian account id when you start a run or make a decision, and you cannot use the app without this. There is no automated decision-making, including profiling (Art. 22 GDPR). The gate blocks a work item transition and makes no decisions about people.

## Retention and deletion

Drift Gate keeps its data in your site's Forge storage while installed. When you uninstall the app, Atlassian marks the data as deleted (it is soft deleted) and keeps it for its retention period, currently 28 days from uninstallation. Atlassian then deletes it for good.

Reinstalling creates a new installation and does not automatically restore data. To recover retained data, request recovery from Atlassian within 21 days of the original uninstallation. Recovery depends on eligibility and requires the app to be uninstalled.

If you already reinstalled, data in the replacement installation will not carry over. Uninstall the replacement before submitting a request. This does not restart either deadline. Keep the app uninstalled until Atlassian finishes processing the request.

Acceptance records attached to Jira work items and record pages in Confluence are your site's content. They stay there after uninstallation until you delete them in Jira or Confluence.

Jira stores the `aiGate` property on the work item. It stays there after uninstallation, with the value it had; the publisher saw this on 22 December 2026. It contains no personal data.

The publisher deletes messages you send as soon as the matter is settled unless the law requires the publisher to keep them. Atlassian keeps technical logs for its own retention periods.

## What the publisher can see

The publisher has no access to your site. The app has no function that shows or sends stored data to the publisher. The publisher supplies app updates that run on your installation and can change the structure of the database.

For each installation, Atlassian’s developer console shows the publisher the site name, app version, environment, installation date, licence and whether an admin has left “Logs access”, “Analytics access” and “Custom metrics access” on. The publisher sees technical metrics and, when “Logs access” is on, technical logs.

Log entries can include work item keys and ids; project, space, run, job, attachment and page ids; account type, permission check results, action names, language, outcomes, timings and memory use. Errors can include messages and stack traces. When the app retries a database statement after a transport failure, it logs the first 60 characters of the SQL statement.

## Information for organisations

You are responsible for processing on your site. Inform your employees about it (Art. 13 GDPR), using this statement if you wish. The app records who approved or rejected what and when. Check whether your works council has a right of co-determination (§ 87 Abs. 1 Nr. 6 BetrVG) and add the app to your record of processing activities. The publisher will enter into a data processing agreement (Art. 28 GDPR) if you request one at [CONTACT EMAIL].
