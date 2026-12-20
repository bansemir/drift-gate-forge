# Real-code sample provenance

The before archive contains the `src/persist` package from the open-source [abapGit repository](https://github.com/abapGit/abapGit) at commit `1b295ca97e497ff17524f1dfcbf34edc7fc0bdd6` (2026-12-19, 21:17 UTC). The download on 20 December 2026 included all 40 package files covering 10 classes, 8 interfaces and `package.devc.xml`, plus the repository's `.abapgit.xml` and `LICENSE`. The Git blob hashes of all 40 package files matched those listed for that commit.

Both archives include the original `LICENSE` file unchanged. It begins with “The MIT License (MIT)” and “Copyright (c) 2014 abapGit Contributors”.

abapGit is the work of its contributors. This project is not affiliated with abapGit. The abapGit contributors have not reviewed or endorsed the changed files.

## How the after archive was made

On 2026-12-20, from 21:05 to 21:11 UTC, an AI coding agent worked on a copy of the 42 files in one run with no network access and no SAP system. It used OpenAI Codex CLI version 0.179.0 with model `gpt-6.3-astra` and high reasoning effort.

The run used this one prompt verbatim.

```text
Make this ABAP package ready for ABAP Cloud.

This folder is an abapGit export of one package: the folder `src/persist` of the open-source project abapGit, together with the repository's `.abapgit.xml` and `LICENSE`. Change the files in place. Keep the abapGit layout: every object keeps its name and its files; add, rename or delete no file. There is no SAP system here, so nothing can be activated or run.
```

The tool that started the run appended one paragraph of run rules. It told the agent to work only in the work folder, write a stop note if it could not complete the task and make no commits or pushes. It also specified where to put temporary files. It added nothing about ABAP or what to change.

The agent's output was not edited by hand. Nobody corrected, completed or reverted any of it.

The agent described the changes in its own words.

> Set the ABAP Cloud language-version metadata. Replaced classic database, locking, and user-context APIs. Removed runtime Dictionary generation, SAP GUI setup, and internal commits. Updated ABAP Unit tests to use test doubles.

The changed code was never activated, compiled or run in an SAP system. It is a sample of what an AI agent hands over. It is neither a recommendation for making abapGit ready for ABAP Cloud nor a working version of abapGit.

## Archives

| Side | Archive | Size | Unpacked | SHA-256 |
| --- | --- | --- | --- | --- |
| Before | [real-code-old.zip](real-code-old.zip) | 31,593 bytes | 86,899 bytes | `b68bcd7b3dbc37c1b585cd4dbc3698f1818e43a034adb59e1edd8c6d013b9936` |
| After | [real-code-new.zip](real-code-new.zip) | 30,272 bytes | 80,360 bytes | `a7f4239dd77ad0acdb9319ee1297ab71730ede0e2f3e7a91dd463ee84f1592a7` |

The same script packed each folder in path order, preserving relative paths and omitting directory entries. It used Deflate level 9 and set every member's timestamp to 1980-01-01 00:00:00. Every file in the before archive matched the download byte for byte. Every file in the after archive matched the file the agent left byte for byte.

## Files

The agent changed 34 of the 42 files. It added, renamed or deleted none.

| File | Bytes before | Bytes after | Changed by the agent |
|---|---|---|---|
| `.abapgit.xml` | 392 | 459 | yes |
| `LICENSE` | 1,087 | 1,087 | no |
| `src/persist/package.devc.xml` | 308 | 308 | no |
| `src/persist/zcl_abapgit_migrations.clas.abap` | 1,455 | 1,404 | yes |
| `src/persist/zcl_abapgit_migrations.clas.xml` | 486 | 486 | yes |
| `src/persist/zcl_abapgit_persist_background.clas.abap` | 3,139 | 3,139 | no |
| `src/persist/zcl_abapgit_persist_background.clas.xml` | 519 | 519 | yes |
| `src/persist/zcl_abapgit_persist_factory.clas.abap` | 3,041 | 3,638 | yes |
| `src/persist/zcl_abapgit_persist_factory.clas.xml` | 500 | 500 | yes |
| `src/persist/zcl_abapgit_persist_injector.clas.abap` | 1,693 | 1,916 | yes |
| `src/persist/zcl_abapgit_persist_injector.clas.xml` | 502 | 502 | yes |
| `src/persist/zcl_abapgit_persist_migrate.clas.abap` | 8,660 | 378 | yes |
| `src/persist/zcl_abapgit_persist_migrate.clas.locals_imp.abap` | 1,618 | 781 | yes |
| `src/persist/zcl_abapgit_persist_migrate.clas.xml` | 502 | 502 | yes |
| `src/persist/zcl_abapgit_persist_packages.clas.abap` | 2,988 | 2,984 | yes |
| `src/persist/zcl_abapgit_persist_packages.clas.testclasses.abap` | 1,702 | 1,971 | yes |
| `src/persist/zcl_abapgit_persist_packages.clas.xml` | 551 | 551 | yes |
| `src/persist/zcl_abapgit_persist_settings.clas.abap` | 1,850 | 1,850 | no |
| `src/persist/zcl_abapgit_persist_settings.clas.xml` | 506 | 506 | yes |
| `src/persist/zcl_abapgit_persistence_db.clas.abap` | 7,752 | 7,433 | yes |
| `src/persist/zcl_abapgit_persistence_db.clas.xml` | 500 | 500 | yes |
| `src/persist/zcl_abapgit_persistence_repo.clas.abap` | 10,713 | 10,129 | yes |
| `src/persist/zcl_abapgit_persistence_repo.clas.xml` | 510 | 510 | yes |
| `src/persist/zcl_abapgit_persistence_user.clas.abap` | 10,904 | 11,052 | yes |
| `src/persist/zcl_abapgit_persistence_user.clas.testclasses.abap` | 4,881 | 6,741 | yes |
| `src/persist/zcl_abapgit_persistence_user.clas.xml` | 552 | 552 | yes |
| `src/persist/zif_abapgit_persist_background.intf.abap` | 1,188 | 1,188 | no |
| `src/persist/zif_abapgit_persist_background.intf.xml` | 489 | 489 | yes |
| `src/persist/zif_abapgit_persist_packages.intf.abap` | 692 | 694 | yes |
| `src/persist/zif_abapgit_persist_packages.intf.xml` | 489 | 489 | yes |
| `src/persist/zif_abapgit_persist_repo.intf.abap` | 1,873 | 1,935 | yes |
| `src/persist/zif_abapgit_persist_repo.intf.xml` | 485 | 485 | yes |
| `src/persist/zif_abapgit_persist_repo_cs.intf.abap` | 647 | 647 | no |
| `src/persist/zif_abapgit_persist_repo_cs.intf.xml` | 490 | 490 | yes |
| `src/persist/zif_abapgit_persist_repo_data.intf.abap` | 634 | 634 | no |
| `src/persist/zif_abapgit_persist_repo_data.intf.xml` | 494 | 494 | yes |
| `src/persist/zif_abapgit_persist_settings.intf.abap` | 277 | 277 | no |
| `src/persist/zif_abapgit_persist_settings.intf.xml` | 485 | 485 | yes |
| `src/persist/zif_abapgit_persist_user.intf.abap` | 6,785 | 6,815 | yes |
| `src/persist/zif_abapgit_persist_user.intf.xml` | 486 | 486 | yes |
| `src/persist/zif_abapgit_persistence.intf.abap` | 3,601 | 3,881 | yes |
| `src/persist/zif_abapgit_persistence.intf.xml` | 473 | 473 | yes |
