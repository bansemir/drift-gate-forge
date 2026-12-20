# Darf die Abfrage jetzt Aufträge aus anderen Werken lesen?

## Ausgangslage

Im Beispiel geht es um Instandhaltungsaufträge. Vor der Änderung liest die Klasse `ZCL_PM_ORDER_MGR` die Aufträge für das angegebene Werk. Danach fehlt in der WHERE-Klausel der Zusatz `AND werks = @iv_werks`. Die Abfrage kann jetzt auch Aufträge anderer Werke liefern. Wer darf entscheiden, ob das fachlich gewollt ist?

KI kann ABAP in Serie ändern. Die Abnahme bleibt manuell. Veröffentlichte Beschreibungen des Migrationsablaufs bei SAP schildern, wie das Entwicklungsteam die vorgeschlagenen Änderungen vor der Aktivierung prüft. Eine unabhängige Freigabe erwähnen sie nicht. Für die Entwicklungsleitung, die Qualitätssicherung und die Transportverantwortlichen ist deshalb wichtig, im Jira-Vorgang nachlesen zu können, wer welche Änderung freigegeben hat.

Ein Vergleich vor und nach der Änderung ist schon heute möglich. Das Open-Source-Werkzeug `abap-mcp` bewertet Unterschiede bei Lint-Befunden und an der Struktur, etwa wenn Methoden hinzukommen oder wegfallen. Mit Drift Gate suche ich in den ABAP-Anweisungen selbst nach Hinweisen auf verändertes Verhalten. Bei der Auftragsabfrage ist entscheidend, welche Zeilen das Programm lesen kann.

## Lösung

Im Jira-Vorgang wählt das Team zwei angehängte abapGit-Exporte desselben Pakets als Vorher- und Nachher-Stand aus. Die Forge-App Drift Gate vergleicht die Anweisungen und bewertet jedes geprüfte Objekt und das Paket mit PASS, REVIEW oder FAIL. Der Jira-Validator sperrt den konfigurierten Übergang, bis ein Prüflauf ohne FAIL und alle erforderlichen Freigaben durch identifizierte Personen protokolliert sind.

## Wie es gebaut wurde

Die Prüfsoftware habe ich im August 2026 zunächst als privates Werkzeug in Python geschrieben. Während des Einreichungszeitraums, ab dem 21. November 2026, habe ich die Prüfung in TypeScript neu umgesetzt. In dieser Zeit entstanden auch die Forge-App mit dem Jira-Panel, der Validator, das Abnahmeprotokoll, der Rovo-Agent und die MCP-Werkzeuge.

Für den Bau habe ich KI-Coding-Agenten mit Prüfschritten eingesetzt. Bei jeder Aufgabe setzte ein Agent die Änderung um, ein anderer prüfte sie. Im Entscheidungsprotokoll der Portierung ist jede Entscheidung mit ihrer Begründung festgehalten.

Maßstab für die Portierung war die Python-Referenz. Um die Ergebnisse zu vergleichen, spielen die Tests die aufgezeichneten Aufrufe der Referenz mit denselben Eingaben in der TypeScript-Fassung nach. Beim Stand `3e41469` bestand die Referenz 730 Tests. Für den Vergleich stehen 13.059 aufgezeichnete Aufrufe bereit, verteilt auf 36 Aufrufarten.

## Was es nicht ist

Für mein Werkzeug gilt „regelbasiert, deterministisch, läuft ohne LLM — gebaut mit KI“. Das Gate ist kein Korrektheitsbeweis. Die Engine führt eine deterministische, heuristische Prüfung mit Eskalation an einen Menschen (REVIEW) durch.

Von 27 Regeln im Katalog sind 14 aktiv. Sie erfassen Programme, Klassen, Interfaces und Funktionsgruppen. PASS heißt nur, dass die Regeln keinen Anlass für einen Befund gefunden haben. Eine Änderung an einer Join-Bedingung kann ihnen zum Beispiel entgehen.

Wer den Lauf startet, ordnet die Archive zu. Das Abnahmeprotokoll enthält die Hashwerte der beiden geprüften Archive sowie die Entscheidungen und die zugehörigen Konto-IDs. Ob die Archive den tatsächlichen Stand vor und nach der Änderung wiedergeben und wer den Code geändert hat, kann die App nicht feststellen.

## Was das für ein SAP-Entwicklungsteam heißt

Als AI-Enablement-Architekt führe ich KI-Agenten in SAP-Entwicklungsteams ein. Am Beispiel der Auftragsabfrage lässt sich mit dem Team klären, wie es die Arbeit der Agenten kontrolliert und wer die Verantwortung für die Abnahme übernimmt.

**M3 Governance & Qualität.** Mit den Verantwortlichen lege ich die Leitplanken für KI-erzeugten Code fest. Wir klären, wer einen Prüflauf anstößt, wer über REVIEW entscheidet und wo das Team die Entscheidungen dokumentiert. Bei eigenen Archiven darf die Person, die den Lauf gestartet hat, standardmäßig nicht selbst entscheiden. Das Team kann das Abnahmeprotokoll an den Vorgang hängen. Ist Confluence angebunden, entsteht zusätzlich eine Protokollseite.

**M4 Team-Enablement.** Im Workshop üben wir den Ablauf mit der Demo. Hier darf dieselbe Person den Lauf starten und entscheiden. Der erste Lauf über 11 Objekte ergibt 6 FAIL, 3 REVIEW und 2 PASS. Die fehlende Einschränkung auf das Werk ist ein FAIL. Wir geben das REVIEW-Objekt `ZCL_PM_UTIL` frei und versuchen, den Vorgang auf „Done“ zu setzen. Jira blockiert den Übergang. Der Rovo-Agent erklärt den Befund. Er entscheidet nie, erteilt keine Freigabe und ändert kein Urteil.

Ein FAIL erfordert einen neuen Lauf. Mit dem korrigierten Code sehen wir 0 FAIL, 3 REVIEW und 8 PASS. Die Freigabe für `ZCL_PM_UTIL` bleibt erhalten, weil sich weder die Dateien noch die Befunde geändert haben. Sobald wir die übrigen REVIEW-Objekte freigeben, lässt Jira den Übergang zu. Zum Abschluss lesen wir gemeinsam im Protokoll nach, welche Entscheidung aus dem ersten Lauf stammt.

SAP und ABAP sind Marken der SAP SE; das Projekt ist unabhängig.

[VIDEO-LINK] · [DEVPOST-LINK] · [MARKETPLACE-LINK]

---

**Quellen zu den Zahlen**

- Zwei abapGit-Exporte und die Hashwerte beider Archive — `docs/SETUP.md` (Try your own archives, What the app stores).
- Python-Fassung vom August 2026 — `docs/submission/devpost.md` (Built before the event).
- Beginn der Arbeiten am 21. November 2026 — `docs/build-record/progress.md` (Repository scaffold und Portierung).
- Getrennte Umsetzung und Prüfung je Aufgabe — `docs/build-record/execution-ledger.md` (Aufgaben und Reviews).
- Referenzstand `3e41469`, 730 Tests, 13.059 Aufrufe und 36 Aufrufarten — `golden/MANIFEST.json` (Referenz, Summe und Anzahl der Einträge in `calls`).
- 27 Regeln, davon 14 aktiv — `src/engine/rules/data/drift_rules.json`.
- 11 Objekte, erst 6 FAIL, 3 REVIEW und 2 PASS, dann 0 FAIL, 3 REVIEW und 8 PASS — `docs/SETUP.md` (Two-minute tour) und `golden/calls/run_audit.jsonl` (`extra:wave:demo_de`, `extra:wave:demo_fixed`).
