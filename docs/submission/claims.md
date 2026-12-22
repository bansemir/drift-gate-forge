| Claim | Where in devpost.md | Evidence |
| --- | --- | --- |
| AI can rewrite a batch of ABAP objects. | Inspiration | https://software-heroes.com/en/blog/sap-teched-2026-en and https://mindsetconsulting.com/sap-teched-2026-berlin-summary-and-takeaways |
| The demo query loses its plant filter. | Inspiration | `golden/calls/run_audit.jsonl` — extra:wave:demo_de, ZCL_PM_ORDER_MGR, old and new excerpts |
| The accounts of the migration workflow describe developer review without specifying an independent sign-off. | Inspiration | https://software-heroes.com/en/blog/sap-teched-2026-en and https://mindsetconsulting.com/sap-teched-2026-berlin-summary-and-takeaways |
| I built Drift Gate for ABAP. | Inspiration | `docs/submission/checklist.md` — Final app name in the developer console. `README.md` — title |
| The Jira panel has a bundled demonstration of an AI change to a fictional plant maintenance package. | What it does | `docs/SETUP.md` — Two-minute tour (demo run), steps 1–2. `test/app/demo.test.ts` checks the bundled archives. |
| Step 1 has 11 objects, with 6 FAIL, 3 REVIEW and 2 PASS. | What it does | `golden/calls/run_audit.jsonl` — extra:wave:demo_de. `docs/build-record/progress.md` — 30 November, GEC-9 |
| DR-DB-002 finds the missing plant restriction in the WHERE clause of ZCL_PM_ORDER_MGR, widening the selection. | What it does | `golden/calls/run_audit.jsonl` — extra:wave:demo_de, DR-DB-002, line 21 |
| DR-AUTH-001 finds the removed I_QMEL authorization check in ZCL_PM_AUTH. | What it does | `golden/calls/run_audit.jsonl` — extra:wave:demo_de, DR-AUTH-001 on ZCL_PM_AUTH |
| DR-SUP-001 finds the new CI_NOORDER suppression on an unchanged query in ZCL_PM_COST_CALC. | What it does | `golden/calls/run_audit.jsonl` — extra:wave:demo_de, DR-SUP-001, line 21 |
| The configured validator blocks Done after step 1. | What it does | `docs/build-record/progress.md` — 30 November, GEC-10 |
| Step 2 corrects the failures and yields 0 FAIL, 3 REVIEW and 8 PASS. | What it does | `golden/calls/run_audit.jsonl` — extra:wave:demo_fixed. `test/app/demo.test.ts` — corrected step |
| Approval of ZCL_PM_UTIL carries over when the files and findings stay the same. | What it does | `docs/SETUP.md` — Two-minute tour, steps 4 and 6. `test/app/carry-over.test.ts` |
| Approving the remaining two reviews clears the gate with three approvals. | What it does | `docs/build-record/progress.md` — 30 November, GEC-9, step 7 |
| The cleared demo can move to Done. | What it does | `docs/build-record/progress.md` — 30 November, GEC-10, transition after step 2 |
| The Forge panel takes two attached abapGit exports as before and after. | How it works | `manifest.yml` — Jira issue panel. `docs/SETUP.md` — Try your own archives |
| Two ZIP files from the same git repository in abapGit's format, taken at two commits, work the same way. | How it works | `docs/submission/rehearsal.md` — 21 December 2026, archives of two git commits as input. `docs/SETUP.md` — Try your own archives |
| A script in the repository builds both archives from two commits in your own pipeline and attaches them to the work item. | How it works | `docs/pipeline/drift-gate-attach.mjs` and `docs/pipeline/README.md`. `docs/SETUP.md` — Let a pipeline attach the archives (optional) |
| So far it has been tested against a stand-in for Jira’s interface, not against a live site. | How it works | `test/docs/pipeline.test.ts` and `docs/SETUP.md` — last paragraph of Let a pipeline attach the archives (optional) |
| The engine pairs statements and assigns PASS, REVIEW or FAIL to audited objects and the batch. | How it works | `README.md` — engine overview. `test/engine/pipeline.test.ts` and `golden/calls/run_audit.jsonl` — wave_verdict and objects |
| The audit uses deterministic rules and runs without an LLM. | How it works | `README.md` — engine overview. `test/engine/scaffold.test.ts` |
| AI assisted the build. | How it works | `docs/build-record/execution-ledger.md` — rulings R3 and R4 |
| A FAIL requires another run. | How it works | `docs/SETUP.md` — Two-minute tour, step 3 |
| A person approves or rejects each REVIEW in the panel. | How it works | `docs/SETUP.md` — Try your own archives, step 6 |
| Independent approval defaults to on for attachment runs and excludes the starter. | How it works | `docs/SETUP.md` — Install and Try your own archives, step 6 |
| The demo permits self-approval. | How it works | `docs/SETUP.md` — Two-minute tour, step 4 |
| Context lists work items and Confluence pages mentioning the object. | How it works | `docs/SETUP.md` — The Context tab. `test/app/context.test.ts` |
| The validator requires a recorded run without failures and recorded approvals for all required reviews. | How it works | `test/app/transition.test.ts` and `src/app/domain/gate.ts` — computeGate. `docs/SETUP.md` — Block a workflow transition |
| Decisions identify the people who made them. | How it works | `docs/SETUP.md` — What the app stores, Decisions |
| A Markdown attachment records archive hashes, decisions and reviewer account IDs. | How it works | `docs/SETUP.md` — Two-minute tour, step 8. `src/app/domain/record.ts` — decisions table |
| Connecting Confluence also enables a record page. | How it works | `docs/SETUP.md` — Connect Confluence (optional). `test/app/record-page.test.ts` |
| Later record versions carry the previous digest. | How it works | `test/app/record-chain.test.ts` and `docs/SETUP.md` — Two-minute tour, step 8 |
| Rovo explains blocks and findings without deciding, approving or changing verdicts. | How it works | `resources/agent/prompts/agent-prompt.txt` and `test/app/agent.test.ts` — read-only actions |
| MCP exposes the same six read-only actions as the Rovo agent. | How it works | `manifest.yml` — rovo:agent actions and rovo:mcp tools. `test/app/manifest.test.ts` |
| The shared actions return no source code. | How it works | `test/app/agent.test.ts` — no customer code. `test/app/agent-views.test.ts` |
| The seventh MCP tool checks one file pair and can return excerpts of caller-supplied code without writing data. | How it works | `docs/SETUP.md` — Use the tools from an MCP client, check-object. `test/app/object-check.test.ts` |
| A skill file in the repository tells a coding agent to run this check on every ABAP object it edited before it reports the change as done. | How it works | `docs/skill/drift-gate/SKILL.md` and `docs/SETUP.md` — Use the tools from an MCP client |
| I called all seven MCP tools from an outside client on the production installation. | How it works | `docs/submission/rehearsal.md` — 20 December 2026, row 10 |
| SAP’s migration agent sorts fixes by confidence. | What already exists, and what this adds | https://software-heroes.com/en/blog/sap-teched-2026-en |
| Developers review the fixes before activation. | What already exists, and what this adds | https://mindsetconsulting.com/sap-teched-2026-berlin-summary-and-takeaways and https://software-heroes.com/en/blog/sap-teched-2026-en |
| A published remediation pipeline gates fixes on syntax, an ATC re-check and unit tests. | What already exists, and what this adds | https://builder.aws.com — remediation factory article, 11 September 2026 |
| The open-source tool abap-mcp compares before and after at the level of lint findings and structure, including methods. | What already exists, and what this adds | https://github.com/palimkarakshay/abap-mcp — README, compare_abap |
| Drift Gate checks for behavioural drift such as a WHERE change that widens a selection. | What already exists, and what this adds | `test/engine/detectors-db.test.ts` and `golden/calls/run_audit.jsonl` — extra:wave:demo_de, DR-DB-002 |
| The missing filter is a FAIL that blocks the transition in the same workflow where people record review decisions. | What already exists, and what this adds | `golden/calls/run_audit.jsonl` — extra:wave:demo_de, DR-DB-002. `docs/SETUP.md` — Block a workflow transition, Try it |
| The audit uses deterministic heuristics with REVIEW escalation. | Honest limits | `README.md` — engine overview |
| The catalogue has 27 rules, 14 active. | Honest limits | `src/engine/rules/data/drift_rules.json` — phase 1. `README.md` — engine overview |
| Archive audits cover programs, classes, interfaces and function groups. | Honest limits | `docs/SETUP.md` — Known limits, What the audit is |
| PASS reports only what the rules detected and cannot establish correctness. | Honest limits | `docs/SETUP.md` — Known limits, What the audit is |
| A change to a join condition can go unseen. | Honest limits | `docs/SETUP.md` — Known limits, DR-DB-005 and ON conditions |
| The starter declares the inputs and producer. The hashes identify audited bytes but cannot authenticate the before and after states or authorship. | Honest limits | `docs/SETUP.md` — Try your own archives, step 4, and Known limits, What the audit is |
| The single-object tool sees one source file per side for a program, class or interface. | Honest limits | `docs/SETUP.md` — Use the tools from an MCP client, check-object |
| The workflow rule and the MCP tools rest on two Atlassian modules that are in Preview. | Honest limits | `manifest.yml` — jira:workflowValidator and rovo:mcp. `docs/SETUP.md` — Known limits, The workflow rule and The tools for MCP clients |
| Atlassian can change or withdraw a Preview module on shorter notice than a finished one. | Honest limits | `docs/SETUP.md` — Known limits, The workflow rule |
| The original engine was the entrant’s private Python tool from August 2026. | Built before the event | `docs/build-record/execution-ledger.md` — initial reference, catalogue 2026-08-17.1. `README.md` — Parity with the reference. Entrant’s account of origin, “The audit engine was first written by the entrant in Python in August 2026, as a private tool.” |
| The entrant has kept the Python source unpublished. | Built before the event | `docs/build-record/progress.md` — 30 November merge, local repositories without remotes. The full publication history comes from the entrant, “Its source was never published.” |
| The toolkit has offered the engine behind a login since 30 November 2026. | Built before the event | `docs/build-record/progress.md` — 30 November, Report wording, reference HTTP layer and web interface. The access history comes from the entrant, “Since 30 November 2026 it also runs as a login-protected web app in the entrant's own toolkit.” |
| The TypeScript rebuild for Forge took place during the submission period. | Built before the event | `docs/build-record/progress.md` — 21–22 November, scaffold through Task 16 and Plan 2, Task 2 |
| The Forge panel, validator, record, agent and tools were all new during the event. | Built before the event | `docs/build-record/progress.md` — 22–24 November, Plan 2, Tasks 1 and 10–13, Plan 3, Tasks 2, 3 and 6 |
| Both engines gained DR-DB-005 for unpaired database statements and DR-OBJ-002 for new objects. | Built before the event | `docs/build-record/progress.md` — 29 November, Catalog 2026-11-29.1, reference and port |
| AI coding agents with review gates split implementation and review between agents. | How we built it | `docs/build-record/execution-ledger.md` — rulings R3 and R4 and task reviews |
| The ledger records rulings. | How we built it | `docs/build-record/execution-ledger.md` — Rulings. `docs/build-record/README.md` |
| The port checks parity by replaying the Python reference’s calls and comparing results. | How we built it | `README.md` — Parity with the reference. `test/engine/pipeline.test.ts` — audit replay |
| The reference at 3e41469 passed 730 tests. | How we built it | `golden/MANIFEST.json` — reference_commit and reference_tests_passed |
| The corpus has 13,059 calls of 36 kinds. | How we built it | `golden/MANIFEST.json` — sum and count of entries in calls. `README.md` — Parity with the reference |
| One recorded wave compares real open-source ABAP (an abapGit package under the MIT licence) before and after a rewrite by an AI coding agent, and the port and the reference give the same result. | How we built it | `docs/samples/PROVENANCE.md` and `golden/calls/run_audit.jsonl` — extra:wave:real_code |
| The port had to behave exactly like the Python engine. | Challenges we ran into | `README.md` — Parity with the reference |
| Two regular expressions in the lexer, copied as text, matched differently in JavaScript, for example in what counts as whitespace. | Challenges we ran into | `docs/build-record/progress.md` — 21 November, Task 5: normalizer and lexer, the accepted deviation |
| The recorded calls held no such characters, so the replay stayed green with either version. | Challenges we ran into | `docs/build-record/progress.md` — 21 November, Task 5, “What the corpus cannot see” |
| Hand-written tests pin these cases, and a review compared both expressions on every Unicode code point. | Challenges we ran into | `test/engine/lexer.test.ts` and `docs/build-record/progress.md` — 21 November, Task 5, the reviewer's probe of 1,114,112 code points |
| Forge ran the engine 3 to 6 times slower than the build machine, and the platform ends a call after a fixed time. | Challenges we ran into | `README.md` — Measured costs, On Forge. `manifest.yml` — timeoutSeconds |
| Archive runs go through a queue. | Challenges we ran into | `manifest.yml` — consumer. `docs/build-record/progress.md` — 23 November, Plan 2, Task 8 |
| A run that never reports back counts as failed, so the gate stays closed. | Challenges we ran into | `src/app/domain/inputs.ts` and `docs/build-record/progress.md` — 22 November, Plan 2, Task 4, ruling F2 |
| The single-object check accepts at most 100,000 characters per source. | Challenges we ran into | `src/app/usecases/objectCheck.ts` and `docs/build-record/progress.md` — 24 November, ruling P3-6 |
| A security review of one commit found that an object's history listed work items the reader may not browse; the app now reads each work item as the user. | Challenges we ran into | `docs/build-record/progress.md` — 23 November, Plan 2, Task 7, security fix. `src/app/ports.ts` |
| The whole path works on a production installation: the panel, the workflow rule, the acceptance record, the Confluence record page, the Rovo agent and seven MCP tools. | Accomplishments that we're proud of | `docs/submission/rehearsal.md` — 22 December 2026, pass 2, rows 1 to 10, and 20 December 2026, row 10 |
| A second Atlassian account installed the app through the link on a fresh Jira site and ran the demo, and the workflow rule refused the move to Done. | Accomplishments that we're proud of | `docs/build-record/progress.md` — 22 December 2026, Submitted on Devpost, Outside test |
| The port gives the same result as the reference on all 13,059 recorded calls. | Accomplishments that we're proud of | `golden/MANIFEST.json` and `README.md` — Parity with the reference |
| The gate uses no LLM, and the same two archives give the same verdict every time. | Accomplishments that we're proud of | `README.md` — engine overview. `test/engine/scaffold.test.ts` |
| Drift Gate rests on the idea that the one who produces a change should not be the one who accepts it. | What we learned | `docs/SETUP.md` — Try your own archives, Independent approval |
| An earlier generator in the entrant's SAP toolkit passed 1,681 unit tests while the code it generated had syntax errors. | What we learned | `docs/build-record/progress.md` — 22 December 2026, Submitted on Devpost: the entrant's account of a review outside this repository |
| One agent implemented and another reviewed, and the port was compared with a reference it could not influence. | What we learned | `docs/build-record/execution-ledger.md` — rulings R3 and R4. `AGENTS.md` — the reference is read-only |
| A replay shows only what was recorded, and differential runs on generated archives against the live reference back the corpus. | What we learned | `README.md` — Parity with the reference. `tools/differential/README.md` |
| Timings on the build machine said little about Forge. | What we learned | `README.md` — Measured costs, On Forge |
| The remaining 13 rules in the catalogue are inactive, with 12 in phase 2 and 1 in phase 3. | What's next for Drift Gate for ABAP | `src/engine/rules/data/drift_rules.json` — phase counts. `README.md` — active rules |
| Two examples are “FOR ALL ENTRIES without initial-table guard” and “Leftover AI suggestion comments”. | What's next for Drift Gate for ABAP | `src/engine/rules/data/drift_rules.json` — DR-DB-003 (phase 2) and DR-CCM-001 (phase 3) |
| I haven’t built a Bitbucket app that shows the gate on a pull request yet. | What's next for Drift Gate for ABAP | `manifest.yml` — Jira and Confluence compatibility, no Bitbucket modules |
| Connecting acceptance records to the Teamwork Graph is also future work. | What's next for Drift Gate for ABAP | `manifest.yml` — no Teamwork Graph connector or graph scopes |
| The Forge app integrates Jira, Confluence and Rovo. | Category and bonus prizes | `manifest.yml` — products, panel, validator, agent and MCP modules. `docs/SETUP.md` — Connect Confluence |
| An admin turns on external MCP tools for the site in Atlassian Administration. | Category and bonus prizes | `docs/SETUP.md` — Use the tools from an MCP client, step 1 |
| SAP and ABAP are trademarks of SAP SE. | Category and bonus prizes | `README.md` — trademark notice |
| The project is independent and unaffiliated with SAP SE. | Category and bonus prizes | `README.md` — independence statement |
