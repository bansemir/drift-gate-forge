"""Edited audits: takes real WaveAudit dicts (model_dump JSON, from ref15.py output) and edits them with the
mutations below, so that only the renderer can tell the result apart from a pipeline audit. Each edited dict
is validated through the reference's model (WaveAudit.model_validate, as the export route does with
MarkdownExportRequest) and rendered in both languages. Writes jsonl {audit, en, de, log}.
usage: mut15.py <base.jsonl> <out.jsonl> <count> <seed>"""
import copy, json, random, sys
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.formatter.output import render_markdown  # noqa: E402
from app.models.audit import WaveAudit  # noqa: E402
from app.models.enums import Language  # noqa: E402
from app.rules.doc_references import DOC_REFERENCES  # noqa: E402

base_path, out_path, count, seed = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
rng = random.Random(seed)
bases = [json.loads(l)["audit"] for l in open(base_path) if '"audit"' in l]
KEYS = list(DOC_REFERENCES)
WS = [" ", "  ", "\t", "\n", "\r\n", "\r", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e", "\x1f", "\x85", "\xa0", "\u1680", "\u2000", "\u200a",
      "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff", "\u200b", "\u180e"]
NASTY = ["", " ", "x", "a|b", "|", "# head", "## x", "`x`", "```", "```abap", "``` x ```", "<b>x</b>", "<script>alert(1)</script>",
         "[l](http://x)", "![i](u)", "a\nb", "a\r\nb", "a\rb", "\n", "\n\n", "x\n", "  x  ", "x   ", "x\u00a0", "x\x1f", "x\x85", "x\u2028",
         "x\ufeff", "\U0001F600", "W\u00e4ve \u2014 1", "\u2013", "x" * 3000, "-" * 200, "| a | b |", "- item", "> q", "***", "_x_", "**x**",
         "constructor", "__proto__", "toString", "hasOwnProperty", "None", "null", "0", "false", "\ud800", "\u0000", "a\x00b", "\\n", "{x}", "${x}", "%s", "{0}"]

def nasty():
    s = rng.choice(NASTY)
    r = rng.random()
    if r < 0.15: s += "".join(rng.choice(WS) for _ in range(rng.randint(1, 4)))
    elif r < 0.25: s = "".join(rng.choice(WS) for _ in range(rng.randint(1, 3))) + s
    return s

def nasty_text():  # for a detail text: sometimes ends in whitespace of every kind
    return rng.choice(["", nasty(), "line1\nline2 " + nasty(), nasty() + "".join(rng.choice(WS) for _ in range(rng.randint(1, 5)))])

def mk_finding(sev=None):
    ev = {"old_excerpt": rng.choice(["", nasty(), "SELECT * FROM t.\n  ORDER BY x.", "```\nx\n```\n", "x \n\n", "\n"]),
          "new_excerpt": rng.choice(["", nasty(), "SELECT * FROM t.", "a|b\r\nc\n"]),
          "file": rng.choice(["", "zcl_a.clas.abap", nasty(), "src/zcl_a.clas.locals_imp.abap"]),
          "line_start": rng.choice([0, 0, 1, 10, 999999, -1]), "line_end": 0}
    ev["line_end"] = rng.choice([0, ev["line_start"], ev["line_start"] + rng.randint(1, 5), max(ev["line_start"] - 3, 0), -2])
    return {"rule_id": rng.choice(["DR-DB-001", "DR-SUP-001", nasty(), "X"]), "severity": sev or rng.choice(["info", "review", "fail"]),
            "title_en": nasty(), "title_de": nasty(), "detail_en": nasty_text(), "detail_de": nasty_text(),
            "match_confidence": rng.choice([None, None, "exact", "unique", "ambiguous", "unmatched"]),
            "derived_rule": rng.random() < 0.3,
            "anchors": rng.choice([[], [], rng.sample(KEYS, k=min(2, len(KEYS))), [rng.choice(KEYS)] * 2, ["no_such_key"], ["", rng.choice(KEYS), nasty()], ["constructor", "__proto__"]]),
            "tags": [], "evidence": ev}

def mk_object():
    f = [mk_finding() for _ in range(rng.choice([0, 1, 2, 5]))]
    return {"obj_type": rng.choice(["CLAS", "INTF", "PROG", "FUGR", "UNKNOWN"]), "obj_name": nasty(),
            "change": rng.choice(["changed", "new", "deleted", "unchanged"]), "verdict": rng.choice(["pass", "review", "fail"]),
            "findings": f,
            "format_drift": [{"file": nasty(), "note_en": nasty_text(), "note_de": nasty_text(), "downgrade": rng.random() < 0.5} for _ in range(rng.choice([0, 0, 1, 3]))],
            "containers": [], "files_old": [], "files_new": [],
            "not_audited_reason_en": rng.choice(["", "", nasty()]), "not_audited_reason_de": rng.choice(["", "", nasty()])}

def edit(a, log):
    r = rng.random()
    objs = a["objects"]
    if r < 0.05: a["objects"] = []; log.append("empty wave")
    elif r < 0.12: a["wave_name"] = nasty(); log.append("wave_name")
    elif r < 0.18: a["producer_declared"] = rng.choice(["sap_ccm_agent", "joule_abap_ai", "smartshift", "panaya", "copilot_generic", "other", "unknown", "", nasty(), "SMARTSHIFT", "constructor"]); log.append("producer")
    elif r < 0.22: a["wave_verdict"] = rng.choice(["pass", "review", "fail"]); log.append("verdict")
    elif r < 0.28:
        k = rng.choice(list(a["stats"])); a["stats"][k] = rng.choice([0, 1, -1, 999999999, 10**12]); log.append("stats")
    elif r < 0.40: a["objects"].append(mk_object()); log.append("add object")
    elif r < 0.46 and objs: rng.shuffle(objs); log.append("shuffle")
    elif r < 0.50 and objs: objs.append(copy.deepcopy(rng.choice(objs))); log.append("dup object")
    elif r < 0.60 and objs:
        o = rng.choice(objs); o["findings"].append(mk_finding(rng.choice(["info", "review", "fail"]))); log.append("add finding")
    elif r < 0.64 and objs: rng.choice(objs)["findings"] = []; log.append("clear findings")
    elif r < 0.70 and objs:
        o = rng.choice(objs); o["obj_type"] = rng.choice(["CLAS", "INTF", "PROG", "FUGR", "UNKNOWN"]); o["obj_name"] = nasty(); log.append("obj type/name")
    elif r < 0.76 and objs:
        o = rng.choice(objs); o["format_drift"].append({"file": nasty(), "note_en": nasty_text(), "note_de": nasty_text(), "downgrade": rng.random() < 0.5}); log.append("drift")
    elif r < 0.80 and objs:
        o = rng.choice(objs); o["not_audited_reason_en"] = nasty(); o["not_audited_reason_de"] = rng.choice(["", nasty()]); log.append("reason")
    elif r < 0.88:
        a["policy_result"]["profile_name"] = nasty()
        a["policy_result"]["dropped"] = [{"rule_id": nasty(), "tag": rng.choice(["", nasty(), "sup:CI_NOORDER"]), "obj_name": rng.choice(["", nasty()])} for _ in range(rng.choice([0, 1, 4]))]; log.append("policy")
    elif r < 0.96:
        f = a["footer"]
        for k in ("app_version", "rule_catalog_version", "input_sha256_old", "input_sha256_new", "timestamp_utc"):
            if rng.random() < 0.4: f[k] = rng.choice(["", nasty(), "1.2.3", "a" * 64])
        f["serializer_warnings_en"] = rng.choice([[], [nasty()], [nasty(), nasty(), ""]]); f["serializer_warnings_de"] = rng.choice([[], [nasty()], ["", nasty()]]); log.append("footer")
    elif objs:
        # last finding of the last object ends in whitespace: only rstrip decides what is rendered
        for o in reversed(objs):
            if o["findings"]:
                fi = o["findings"][-1]; k = rng.choice(["detail_en", "detail_de"])
                fi[k] = (fi[k] or "d") + "".join(rng.choice(WS) for _ in range(rng.randint(1, 4)))
                fi["evidence"]["old_excerpt"] = fi["evidence"]["new_excerpt"] = ""; fi["anchors"] = []; log.append("trailing ws"); break

n = 0
with open(out_path, "w") as fo:
    for i in range(count):
        a = copy.deepcopy(rng.choice(bases)) if rng.random() < 0.9 else WaveAudit().model_dump(mode="json")
        log = []
        for _ in range(rng.randint(1, 8)): edit(a, log)
        try:
            m = WaveAudit.model_validate(a)
        except Exception as exc:  # noqa: BLE001
            print("invalid edit", log, str(exc)[:200], file=sys.stderr); continue
        fo.write(json.dumps({"audit": a, "en": render_markdown(m, Language.EN), "de": render_markdown(m, Language.DE), "log": log}, ensure_ascii=True) + "\n"); n += 1
print("written", n, file=sys.stderr)
