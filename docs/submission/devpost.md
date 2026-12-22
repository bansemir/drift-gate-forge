## Inspiration

AI can rewrite ABAP in batches. In the demo, one query still selects maintenance orders, but the filter for the plant is gone. Who signs off on reading orders from other plants?

Published accounts of SAP’s migration workflow describe a developer reviewing the fixes. They mention no independent sign-off. I built Drift Gate for ABAP. It is for QA and transport owners and development leads who manage SAP changes in Jira.

## What it does

Open Drift Gate on a Jira work item and run step 1 of the bundled demo. The AI change touches a fictional plant maintenance package. Of 11 objects, 6 FAIL, 3 REVIEW and 2 PASS. Open these three findings.

- `ZCL_PM_ORDER_MGR` lost `AND werks = @iv_werks` from its `WHERE` clause. The query can now read orders across plants (DR-DB-002).
- `ZCL_PM_AUTH` lost the `AUTHORITY-CHECK` for `I_QMEL` (DR-AUTH-001).
- `ZCL_PM_COST_CALC` kept the same query and added `"#EC CI_NOORDER`. That new suppression silences a check (DR-SUP-001).

Try moving the work item to Done with the validator installed. Jira blocks the transition. Review and approve `ZCL_PM_UTIL`, then run step 2 with the corrected code. Now there are 0 FAIL, 3 REVIEW and 8 PASS. The approval carries over because the files and findings stayed the same. Approve the other two REVIEW objects. With all three approvals recorded, the gate clears and the transition goes through.

## How it works

Attach two abapGit exports of the same package to the work item and select the before and after archives. Two ZIP files from the same git repository in abapGit's format, taken at two commits, work the same way. A script in the repository builds both archives from two commits in your own pipeline and attaches them to the work item. So far it has been tested against a stand-in for Jira’s interface, not against a live site. The Forge app compares ABAP statements and gives each audited object and the whole batch a PASS, REVIEW or FAIL verdict.

Rule-based, deterministic, runs without an LLM — built with AI.

A FAIL requires a new run. For each REVIEW, a person approves or rejects the change in the panel. By default, the person who started an archive run cannot decide. The demo allows self-approval. The Context tab lists other work items and Confluence pages that mention the object.

The Jira workflow validator blocks the configured transition until the app has recorded a run with no failures and all required approvals from identified people. You can attach a Markdown acceptance record with both archive hashes and each reviewer’s decision and account ID. With Confluence connected, you also get a record page. Each later version includes the previous record’s digest.

Ask the Rovo agent why the work item is blocked. It explains findings and never decides, approves or changes a verdict. Its six read-only actions are also available over MCP and return no source code. A seventh read-only MCP tool checks a file pair and can quote excerpts from the code you supply. A skill file in the repository tells a coding agent to run this check on every ABAP object it edited before it reports the change as done. I called all seven MCP tools from an outside client on the production installation.

## What already exists, and what this adds

SAP’s migration agent groups fixes by confidence. Developers review them before activation. A published remediation pipeline checks syntax, reruns ATC and runs unit tests.

The open-source tool `abap-mcp` gives a before/after verdict on lint findings and structural changes such as added or removed methods. Drift Gate checks for behavioural drift in the statements themselves. In the order query, the question is which rows the program can read. The missing filter blocks the change in the same Jira workflow where reviewers record their decisions.

## Honest limits

The engine performs a deterministic heuristic audit with REVIEW escalation. The catalogue has 27 rules, with 14 active rules covering programs, classes, interfaces and function groups. PASS means the rules found no problem to flag. It does not establish correctness. For example, a change to a join condition can escape detection.

The person starting the run declares the inputs. The hashes identify what was audited. The app cannot establish that the archives are the true before and after states or who made the change. The single-object check sees just one source file per version of a program, class or interface.

The workflow rule and the MCP tools rest on two Atlassian modules that are in Preview. Atlassian can change or withdraw a Preview module on shorter notice than a finished one.

## Built before the event

I first wrote the audit engine in Python in August 2026 as a private tool. I have never published its source. Since 30 November 2026 it has also run as a login-protected web app in my toolkit.

During the submission period I rebuilt the engine in TypeScript for Forge. All the Forge work was new in that period, including the Jira panel, validator, acceptance record, Rovo agent and MCP tools. I added two rules to both engines during that time. DR-DB-005 flags unpaired database statements and DR-OBJ-002 flags new objects for review.

## How we built it

I used AI coding agents with review gates. One agent implemented each task and another reviewed it. A ledger records the rulings.

I used the Python engine as the reference. Parity is checked by replaying the reference's recorded calls against the port and comparing the results. At commit `3e41469`, 730 reference tests passed. The corpus contains 13,059 calls of 36 kinds. One recorded wave compares real open-source ABAP (an abapGit package under the MIT licence) before and after a rewrite by an AI coding agent, and the port and the reference give the same result.

## Challenges we ran into

The port had to behave exactly like the Python engine. Two regular expressions in the lexer, copied as text, matched differently in JavaScript, for example in what counts as whitespace. The recorded calls held no such characters, so the replay stayed green with either version. Hand-written tests now pin these cases, and a review compared both expressions on every Unicode code point.

Forge was the second challenge. Its function ran the engine 3 to 6 times slower than my machine, and the platform ends a call after a fixed time. Archive runs therefore go through a queue. A run that never reports back counts as failed, so the gate stays closed. The single-object check accepts at most 100,000 characters per source.

A security review of one commit found that an object's history listed work items the reader may not browse. The app now reads each work item as the user and shows only what Jira lets that user see.

## Accomplishments that we're proud of

The whole path works on a production installation: the panel, the workflow rule that blocks the transition, the acceptance record, the Confluence record page, the Rovo agent and seven MCP tools. A second Atlassian account installed the app through the link on a fresh Jira site and ran the demo, and the workflow rule refused the move to Done.

The port gives the same result as the reference on all 13,059 recorded calls. The gate itself uses no LLM: the same two archives give the same verdict every time.

## What we learned

Drift Gate rests on one idea: the one who produces a change should not be the one who accepts it. Building it taught me the same for my own work. In an earlier tool of my SAP toolkit, a generator passed 1,681 unit tests while the code it generated had syntax errors. So here one agent implemented and another reviewed, and the port was compared with a reference it could not influence.

I also learned that a replay shows only what was recorded. Differential runs on generated archives against the live reference now back the corpus. And I learned to measure on the platform itself, because timings on my machine said little about Forge.

## What's next for Drift Gate for ABAP

The remaining 13 rules in the catalogue are inactive, with 12 in phase 2 and 1 in phase 3. Two examples are “FOR ALL ENTRIES without initial-table guard” and “Leftover AI suggestion comments”.

I haven’t built a Bitbucket app that shows the gate on a pull request yet. Connecting acceptance records to the Teamwork Graph is also future work.

## Category and bonus prizes

I’m entering Apps for Specialized Industries and targeting Best Agents, Best app with Atlassian MCP and Best Marketplace published app. The Forge app integrates Jira, Confluence and Rovo. To try it from an external client, turn on the MCP tools in Atlassian Administration for your site.

SAP and ABAP are trademarks of SAP SE. This project is independent and not affiliated with SAP SE.
