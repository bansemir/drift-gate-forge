# Published samples

## Second synthetic wave

Use [second-wave-old.zip](second-wave-old.zip) as the before archive and [second-wave-new.zip](second-wave-new.zip) as the after archive. Both abapGit archives contain the three objects listed below. They contain synthetic ABAP written for Drift Gate and are the entrant's own work.

Licence: you may use, copy and modify these files to try and evaluate the app.

Expected wave verdict: **FAIL**.

| Object type | Object name | Change | Verdict | Finding rule IDs |
| --- | --- | --- | --- | --- |
| `CLAS` | `ZCL_SEC_CHECK` | changed | FAIL | `DR-AUTH-001` |
| `CLAS` | `ZCL_SEC_SAME` | unchanged | PASS | None |
| `PROG` | `ZSEC_REPORT` | changed | FAIL | `DR-DB-001`, `DR-DB-002`, `DR-SUP-001` |
