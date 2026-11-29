"""Random before/after waves aimed at catalog 2026-11-29.1 (DR-DB-005, DR-OBJ-002, review-only ids).

usage (the reference's interpreter, the reference on PYTHONPATH):
    PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=/Library/Vibes/toolkit/abap-drift-auditor \\
        <ref>/.venv/bin/python gen.py <out.jsonl> <count> <seed>

Each line: {"n", "old" (base64 zip), "new" (base64 zip), "audit" (the reference's WaveAudit as JSON)}.
A case is one class with one to four methods of database and other statements; the new side
renames result targets, drops and adds conditions and ORDER BY, changes tables, adds joins, moves
statements between methods (also into new ones), removes and renames methods, and sometimes adds a
second, new class that holds a statement verbatim. Nothing here is written into the reference.
"""
from __future__ import annotations

import base64
import copy
import json
import random
import sys

from app.engines.pipeline import run_audit
from app.models.request import WaveConfig
from tests.fixture_builder import build_zip, clas_files

TABLES = ["mara", "mard", "marc", "zpm_order"]
TARGETS = ["lt_a", "lt_b", "lt_c", "lt_d"]
CONJUNCTS = ["werks = iv_werks", "lgort = iv_lgort", "matnr = iv_matnr", "lvorm = space",
             "mtart IN s_mtart", "ersda > iv_date"]
PLAIN = ["lv_x = lv_x + 1.", "COMMIT WORK.", "AUTHORITY-CHECK OBJECT 'Z_OBJ' ID 'ACTVT' FIELD '03'.",
         # forms `db_key` keys although the head may be an internal table, and their sure twins
         "MODIFY lt_a FROM ls_row.", "MODIFY lt_a FROM ls_row INDEX sy-tabix TRANSPORTING flag.",
         "DELETE lt_b FROM 11.", "INSERT LINES OF lt_a FROM 2 TO 3 INTO TABLE lt_b.",
         "MODIFY zpm_order FROM TABLE lt_c.", "DELETE zpm_order FROM TABLE lt_c.",
         "INSERT INTO zpm_order VALUES ls_row.", "UPDATE (lv_tab) SET flag = 'X' WHERE id = lv_id.",
         "CALL FUNCTION 'Z_PM_POST' EXCEPTIONS OTHERS = 1.", "CLEAR lv_x.",
         "EXEC SQL.\n      DELETE FROM mara WHERE matnr = 'X'\n    ENDEXEC."]
MARKS = ["", "", "", " ##SUBRC_OK", " ##FM_SUBRC_OK", " ##NO_HANDLER", " ##NEEDED", " ##MADE_UP"]


def new_stmt(rng: random.Random) -> dict:
    roll = rng.random()
    if roll < 0.55:
        return {"k": "select", "table": rng.choice(TABLES), "target": rng.choice(TARGETS),
                "conj": rng.sample(CONJUNCTS, rng.randint(0, 3)), "order": rng.random() < 0.4,
                "inline": False, "join": None, "mark": ""}
    if roll < 0.65:
        return {"k": "update", "table": rng.choice(TABLES), "conj": rng.sample(CONJUNCTS, rng.randint(0, 2)), "mark": ""}
    if roll < 0.75:
        return {"k": "delete", "table": rng.choice(TABLES), "conj": rng.sample(CONJUNCTS, rng.randint(0, 2)), "mark": ""}
    if roll < 0.80:
        return {"k": "insert", "table": rng.choice(TABLES), "mark": ""}
    if roll < 0.88:
        return {"k": "sort", "target": rng.choice(TARGETS)}
    if roll < 0.92:
        return {"k": "itab_delete", "target": rng.choice(TARGETS)}
    return {"k": "plain", "text": rng.choice(PLAIN)}


def render(st: dict) -> str:
    where = (" WHERE " + " AND ".join(st["conj"])) if st.get("conj") else ""
    mark = st.get("mark", "")
    k = st["k"]
    if k == "select":
        frm = st["table"] if not st["join"] else f"{st['table']} AS a INNER JOIN {st['join']} AS b ON b~matnr = a~matnr"
        order = " ORDER BY matnr" if st["order"] else ""
        if st["inline"]:
            return f"SELECT * FROM {frm}{where}{order} INTO TABLE @DATA({st['target']}){mark}."
        return f"SELECT * FROM {frm} INTO TABLE {st['target']}{where}{order}{mark}."
    if k == "update":
        return f"UPDATE {st['table']} SET flag = 'X'{where}{mark}."
    if k == "delete":
        return f"DELETE FROM {st['table']}{where}{mark}."
    if k == "insert":
        return f"INSERT {st['table']} FROM ls_row{mark}."
    if k == "sort":
        return f"SORT {st['target']} BY matnr."
    if k == "itab_delete":
        return f"DELETE {st['target']} WHERE matnr IS INITIAL."
    return st["text"]


def mutate(st: dict, rng: random.Random) -> dict | None:
    st = copy.deepcopy(st)
    roll = rng.random()
    if roll < 0.40:
        return st
    if roll < 0.50:
        return None
    k = st["k"]
    if k in ("sort", "itab_delete", "plain"):
        return st
    if "mark" in st and roll < 0.56:
        st["mark"] = rng.choice(MARKS)
        return st
    if k == "select" and roll < 0.68:
        st["target"] = rng.choice(TARGETS + ["lt_new", "lt_stock"])
        st["inline"] = rng.random() < 0.5
        if rng.random() < 0.5 and st["conj"]:
            st["conj"] = st["conj"][:-1]
        return st
    if "conj" in st and roll < 0.78:
        if st["conj"]:
            st["conj"].pop(rng.randrange(len(st["conj"])))
        return st
    if "conj" in st and roll < 0.84:
        extra = rng.choice(CONJUNCTS)
        if extra not in st["conj"]:
            st["conj"].append(extra)
        return st
    if k == "select" and roll < 0.90:
        st["order"] = not st["order"]
        return st
    if roll < 0.95:
        st["table"] = rng.choice(TABLES)
        return st
    if k == "select":
        st["join"] = None if st["join"] else rng.choice(TABLES)
    return st


def class_source(name: str, methods: list[tuple[str, list[dict]]], sorted_target: str | None) -> str:
    decl = "".join(f"    METHODS {m}.\n" for m, _ in methods)
    out = [f"CLASS {name} DEFINITION PUBLIC.\n  PUBLIC SECTION.\n{decl}ENDCLASS.\nCLASS {name} IMPLEMENTATION.\n"]
    for m, stmts in methods:
        out.append(f"  METHOD {m}.\n")
        if sorted_target:
            out.append(f"    DATA {sorted_target} TYPE SORTED TABLE OF mara WITH UNIQUE KEY matnr.\n")
        for st in stmts:
            out.append("    " + render(st) + "\n")
        out.append("  ENDMETHOD.\n")
    out.append("ENDCLASS.\n")
    return "".join(out)


def big_case(rng: random.Random) -> tuple[bytes, bytes]:
    """One method with 90 to 115 SELECTs under unique targets, all renamed on the new side: the
    number of unpaired statements straddles the reference's UNPAIRED_LIMIT of 100."""
    n = rng.randint(90, 115)
    olds, news = [], []
    for i in range(n):
        st = {"k": "select", "table": rng.choice(TABLES[:2]), "target": f"lt_o{i}",
              "conj": rng.sample(CONJUNCTS, rng.randint(0, 3)), "order": rng.random() < 0.4,
              "inline": False, "join": None, "mark": ""}
        olds.append(st)
        if rng.random() < 0.05:
            continue                                     # removed
        nw = copy.deepcopy(st)
        nw["target"] = f"lt_n{i}"
        roll = rng.random()
        if roll < 0.2 and nw["conj"]:
            nw["conj"].pop()
        elif roll < 0.3:
            nw["order"] = False
        elif roll < 0.35:
            nw["table"] = rng.choice(TABLES)
        news.append(nw)
    if rng.random() < 0.3:
        news.append({"k": "sort", "target": f"lt_n{rng.randrange(n)}"})
    return (build_zip(clas_files("zcl_t", class_source("zcl_t", [("m0", olds)], None))),
            build_zip(clas_files("zcl_t", class_source("zcl_t", [("m0", news)], None))))


def case(rng: random.Random) -> tuple[bytes, bytes]:
    if rng.random() < 0.01:
        return big_case(rng)
    old_methods = [(f"m{i}", [new_stmt(rng) for _ in range(rng.randint(0, 5))]) for i in range(rng.randint(1, 4))]
    new_methods: list[tuple[str, list[dict]]] = []
    dropped: list[dict] = []
    for name, stmts in old_methods:
        if rng.random() < 0.08:
            dropped.extend(stmts)
            continue                                     # method removed
        kept = []
        for st in stmts:
            m = mutate(st, rng)
            if m is None:
                dropped.append(st)
            else:
                kept.append(m)
        if rng.random() < 0.15:
            kept.insert(rng.randint(0, len(kept)), new_stmt(rng))
        if rng.random() < 0.10:
            rng.shuffle(kept)
        new_methods.append((name + "_x" if rng.random() < 0.08 else name, kept))
    if dropped and rng.random() < 0.45:                  # a dropped statement lands somewhere else
        st = copy.deepcopy(rng.choice(dropped))
        if rng.random() < 0.5 and st.get("conj"):
            st["conj"] = st["conj"][:-1]
        if new_methods and rng.random() < 0.5:
            rng.choice(new_methods)[1].append(st)
        else:
            new_methods.append(("m_new", [st]))
    if not new_methods:
        new_methods.append(("m0", []))
    sorted_new = rng.choice(TARGETS) if rng.random() < 0.12 else None
    old_files = [clas_files("zcl_t", class_source("zcl_t", old_methods, None))]
    new_files = [clas_files("zcl_t", class_source("zcl_t", new_methods, sorted_new))]
    if rng.random() < 0.20:                              # a second class, old or new or both
        body = [copy.deepcopy(rng.choice(dropped))] if dropped and rng.random() < 0.6 else [new_stmt(rng)]
        other = clas_files("zcl_other", class_source("zcl_other", [("run", body)], None))
        where = rng.random()
        if where < 0.6:
            new_files.append(other)
        elif where < 0.8:
            old_files.append(other)
        else:
            old_files.append(other)
            new_files.append(other)
    return build_zip(old_files), build_zip(new_files)


def main() -> None:
    out, count, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    rng = random.Random(seed)
    tally: dict[str, int] = {}
    with open(out, "w", encoding="ascii", newline="\n") as fh:
        for n in range(count):
            old_zip, new_zip = case(rng)
            audit = run_audit(old_zip, new_zip, WaveConfig())
            for obj in audit.objects:
                for f in obj.findings:
                    key = f"{f.rule_id}/{f.severity.value}"
                    tally[key] = tally.get(key, 0) + 1
            fh.write(json.dumps({"n": n, "old": base64.b64encode(old_zip).decode("ascii"),
                                 "new": base64.b64encode(new_zip).decode("ascii"),
                                 "audit": audit.model_dump(mode="json")}, ensure_ascii=True) + "\n")
    print(f"gen: {count} cases, seed {seed}; reference findings: "
          + ", ".join(f"{k} {v}" for k, v in sorted(tally.items())))


if __name__ == "__main__":
    main()
