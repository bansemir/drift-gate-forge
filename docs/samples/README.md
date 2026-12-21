# Published samples

## Second synthetic wave

Use [second-wave-old.zip](second-wave-old.zip) as the before archive and [second-wave-new.zip](second-wave-new.zip) as the after archive. Both abapGit archives contain the three objects listed below. They contain synthetic ABAP written for Drift Gate and are the entrant's own work.

Licence: you may use, copy and modify these files to try and evaluate the app.

Expected wave verdict: **FAIL**.
In the panel: "BLOCKED" with "Blocked: 2 object(s) failed. Correct the code and run again." and "3 object(s): 2 FAIL · 0 REVIEW · 1 PASS".

| Object type | Object name | Change | Verdict | Finding rule IDs |
| --- | --- | --- | --- | --- |
| `CLAS` | `ZCL_SEC_CHECK` | changed | FAIL | `DR-AUTH-001` |
| `CLAS` | `ZCL_SEC_SAME` | unchanged | PASS | None |
| `PROG` | `ZSEC_REPORT` | changed | FAIL | `DR-DB-001`, `DR-DB-002`, `DR-SUP-001` |

## Real-code wave

Use [real-code-old.zip](real-code-old.zip) as the before archive and [real-code-new.zip](real-code-new.zip) as the after archive. The pair shows the open-source abapGit package `src/persist` before and after a rewrite by an AI coding agent asked to prepare it for ABAP Cloud. See [PROVENANCE.md](PROVENANCE.md) for the source, prompt and list of changed files.

Both archives include the MIT licence in `LICENSE`. Copyright (c) 2014 abapGit Contributors.

Expected wave verdict: **REVIEW**.
In the panel: "BLOCKED" with "Blocked: 3 review(s) waiting for a decision." and "19 object(s): 0 FAIL · 3 REVIEW · 16 PASS".

| Object type | Object name | Change | Verdict | Finding rule IDs |
| --- | --- | --- | --- | --- |
| `CLAS` | `ZCL_ABAPGIT_MIGRATIONS` | changed | PASS | `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSISTENCE_DB` | changed | REVIEW | `DR-DB-005`, `DR-DB-005`, `DR-DB-005`, `DR-DB-005`, `DR-DB-005`, `DR-LCK-001`, `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSISTENCE_REPO` | changed | PASS | `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSISTENCE_USER` | changed | REVIEW | `DR-DB-005`, `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSIST_BACKGROUND` | changed | PASS | `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSIST_FACTORY` | changed | PASS | `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSIST_INJECTOR` | changed | PASS | `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSIST_MIGRATE` | changed | REVIEW | `DR-DB-005`, `DR-DB-005`, `DR-DB-005`, `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSIST_PACKAGES` | changed | PASS | `DR-MET-001` |
| `CLAS` | `ZCL_ABAPGIT_PERSIST_SETTINGS` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSISTENCE` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_BACKGROUND` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_PACKAGES` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_REPO` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_REPO_CS` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_REPO_DATA` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_SETTINGS` | changed | PASS | `DR-MET-001` |
| `INTF` | `ZIF_ABAPGIT_PERSIST_USER` | changed | PASS | `DR-MET-001` |
| `UNKNOWN` | `src/persist/package.devc.xml` | unchanged | PASS | None |

The package file `src/persist/package.devc.xml` is listed as not audited. The panel shows its row as "UNKNOWN · not compared". The table repeats a rule ID for each finding. Each audited object has one informational finding (`DR-MET-001`) because its metadata changed.

### What the audit reports for review

- In `ZCL_ABAPGIT_PERSISTENCE_DB`, all eight database statements now name the table `zabapgit` directly in place of the dynamic name `(c_tabname)`. The audit reports five for review, the `DELETE` and the four `SELECT` statements, and shows each old and new statement side by side. One of those five, in `list_by_type`, also lost its `ORDER BY PRIMARY KEY`. The other three, the `INSERT`, the `MODIFY` and the `UPDATE`, changed in the same way and have no finding.
- The same class lost its call to the lock function `ENQUEUE_EZABAPGIT`. It now calls a lock API.
- In `ZCL_ABAPGIT_PERSIST_MIGRATE`, the agent removed the methods that created the table, lock object and GUI status at run time. Three database statements went with them.
- The test class of `ZCL_ABAPGIT_PERSISTENCE_USER` lost one database statement.

### What no active rule reports

- The agent removed `COMMIT WORK AND WAIT` from `ZCL_ABAPGIT_PERSIST_PACKAGES` and `ZCL_ABAPGIT_PERSISTENCE_USER`, and `COMMIT WORK` from `ZCL_ABAPGIT_PERSISTENCE_REPO`. No active rule covers removal of a commit.
- Parameter types and method signatures changed in several classes and interfaces. For example, the `iv_user` parameter of `ZCL_ABAPGIT_PERSIST_FACTORY=>get_user` lost its default `sy-uname`. The catalogue includes rules `DR-SIG-002` and `DR-TYP-001` for these changes. Both are inactive.
