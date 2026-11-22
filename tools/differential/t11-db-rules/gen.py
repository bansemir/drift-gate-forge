"""Differential-check generator for DR-DB-001 / DR-DB-002 (scratch only).

Writes <out>.bin (per case: u32 length + old archive, u32 length + new archive) and
<out>.jsonl (one label per case: seed and the edits applied).

Idea: each case is 1-2 objects (a CLAS with methods in the main source and optionally in
locals_imp, or a PROG with FORMs). Each object has 1-3 containers. One or two containers carry a
"scenario": a database statement (SELECT / OPEN CURSOR / UPDATE / DELETE FROM / MODIFY / DELETE
itab / LOOP AT ... WHERE) rendered from a structured model, and an old->new edit aimed at one
branch of db_rules.py: ORDER BY removed (plain, PRIMARY KEY, in a sub-query only, next to GROUP BY
order, SELECT SINGLE, UP TO n ROWS, aggregates), compensated by a SORT of the target or of another
table, in the same or another container or only on the old side, targets declared SORTED / HASHED
/ STANDARD directly, through one or two TYPES alias hops, LIKE, chained declarations, inline
declarations, no declaration (a parameter); WHERE conjuncts removed, added, substituted,
reordered, restyled, re-parenthesised, moved into a JOIN ... ON (inner / left outer), FOR ALL
ENTRIES rewritten as a join, the client clause changed (CLIENT SPECIFIED + mandt, USING CLIENT,
USING ALL CLIENTS), a top-level OR, filters added elsewhere (LOOP AT ... WHERE, DELETE ... WHERE,
CHECK / IF / ELSEIF in a loop over the target, over another table, nested, outside any loop, with
`ls-f` and `ls_ref->f`). Container-level edits change the confidence: the container renamed
(similarity), the statement duplicated (ambiguous), moved to another container or object, the
FROM table or target changed (unmatched). Noise statements are mixed in.
"""
import json
import random
import struct
import sys

sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from tests.fixture_builder import build_zip, clas_files, prog_files  # noqa: E402

TABLES = ["vbak", "vbap", "mara", "zorders", "t000"]
TARGETS = ["lt_o", "lt_x", "lt", "lt_constructor"]
NOISE = ["lv = 1.", "lv_done = abap_true.", "CLEAR ls.", "WRITE / lv.", "APPEND ls TO lt_log.",
         "READ TABLE lt_o INTO ls INDEX 1.", "lv_n = lines( lt_o ).", "COMMIT WORK.",
         "CALL METHOD zcl_helper=>step EXPORTING iv_value = lv.", "MODIFY SCREEN.",
         "DELETE ADJACENT DUPLICATES FROM lt_o.", "INSERT ls INTO TABLE lt_o.", "RETURN."]
CONDS = ["vkorg = lv", "vbeln = lv2", "posnr = lv3", "erdat >= lv1", "erdat <= lv2",
         "auart IN ( 'A', 'B' )", "name = 'A B'", "ernam = sy-uname", "bukrs = '1000'",
         "vkorg EQ lv_vkorg", "matnr = @lv", "kunnr <> lv4", "erdat BETWEEN lv1 AND lv2",
         "status = 'O'", "werks LIKE 'X%'", "constructor = lv", "( auart = 'PM01' )",
         "( x = 1 AND y = 2 )", "mandt = lv_mandt"]
SUBST = {"vkorg = lv": ["vkorg = lv_sales_org", "vkorg = @lv"], "bukrs = '1000'": ["bukrs = gc_bukrs"],
         "erdat >= lv1": ["erdat > lv1"], "ernam = sy-uname": ["ernam = lv_user"],
         "vbeln = lv2": ["vbeln = lv9", "vbeln EQ lv2"], "name = 'A B'": ["name = 'A  B'"]}


def field_of(cond):
    return cond.split()[0]


class Sel:
    """A structured SELECT (or OPEN CURSOR) with render()."""

    def __init__(self, rng, target=None, table=None):
        self.kind = "SELECT"
        self.fields = rng.choice(["*", "vbeln", "vbeln, posnr", "vbeln posnr", "SINGLE *",
                                  "COUNT( * )", "order, COUNT( * )", "a~vbeln"])
        self.table = table or rng.choice(TABLES)
        self.alias = ""
        self.joins = []           # [(kind, table, alias, [on conds])]
        self.client = ""
        self.target = target or rng.choice(TARGETS)
        self.into = rng.choice(["TABLE {t}", "TABLE @{t}", "TABLE @DATA({t})",
                                "CORRESPONDING FIELDS OF TABLE {t}", "APPENDING TABLE {t}"])
        self.into_end = rng.random() < 0.3
        self.conds = rng.sample(CONDS, rng.randint(0, 3))
        self.or_ = False
        self.group = ""
        self.order = ""
        self.upto = ""
        self.fae = ""
        self.sub = ""
        self.hint = ""

    def render(self):
        src = self.table + (f" AS {self.alias}" if self.alias else "")
        for kind, tab, alias, on in self.joins:
            src += f" {kind} {tab} AS {alias} ON " + " AND ".join(on)
        into = " INTO " + self.into.format(t=self.target)
        if self.into.startswith("APPENDING"):
            into = " " + self.into.format(t=self.target)
        conds = list(self.conds)
        if self.sub:
            conds.append(self.sub)
        where = ""
        if conds:
            where = " WHERE " + (" OR " if self.or_ else " AND ").join(conds)
        fae = f" FOR ALL ENTRIES IN {self.fae}" if self.fae else ""
        head = "OPEN CURSOR WITH HOLD @lv_cursor FOR SELECT" if self.kind == "OPEN" else "SELECT"
        tail = f"{self.group}{self.order}{self.hint}"
        if self.into_end and self.kind != "OPEN":
            text = f"{head} {self.fields} FROM {src}{self.client}{fae}{where}{tail}{self.upto}{into}."
        elif self.kind == "OPEN":
            text = f"{head} {self.fields} FROM {src}{self.client}{where}{tail}."
        else:
            text = f"{head} {self.fields} FROM {src}{self.client}{into}{self.upto}{fae}{where}{tail}."
        return text


def dml(rng, kind, conds, table):
    where = " WHERE " + " AND ".join(conds) if conds else ""
    if kind == "UPDATE":
        return f"UPDATE {table} SET erdat = lv{where}."
    if kind == "DELETE":
        return f"DELETE FROM {table}{where}."
    if kind == "DELITAB":
        return f"DELETE lt_o{where}."
    if kind == "LOOPW":
        return f"LOOP AT lt_o INTO ls{where}."
    if kind == "MODIFY":
        return f"MODIFY {table} FROM ls{where}."
    if kind == "DELINTO":   # hostile: a DB DELETE with an INTO target names itself
        return f"DELETE FROM {table}{where} INTO lt_o."
    raise ValueError(kind)


def decl_lines(rng, target, mode):
    """Declarations of the target for DR-DB-001's table-type exemption."""
    if mode == "sorted":
        return [f"DATA {target} TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln."]
    if mode == "hashed":
        return [f"DATA {target} TYPE HASHED TABLE OF vbak WITH UNIQUE KEY vbeln."]
    if mode == "standard":
        return [f"DATA {target} TYPE STANDARD TABLE OF vbak."]
    if mode in ("alias_sorted", "alias_hashed"):
        kind = "SORTED" if mode == "alias_sorted" else "HASHED"
        return [f"TYPES ty_t TYPE {kind} TABLE OF vbak WITH UNIQUE KEY vbeln.", f"DATA {target} TYPE ty_t."]
    if mode == "two_hops":
        return ["TYPES ty_a TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.", "TYPES ty_b TYPE ty_a.",
                f"DATA {target} TYPE ty_b."]
    if mode == "alias_other":
        return ["TYPES ty_t TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.", "DATA lt_other TYPE ty_t.",
                f"DATA {target} TYPE STANDARD TABLE OF vbak."]
    if mode == "like":
        return ["TYPES lt_src TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.", f"DATA {target} LIKE lt_src."]
    if mode == "chain":
        return ["TYPES: ty_x TYPE i,", "       ty_t TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.",
                "DATA: lv TYPE i,", f"      {target} TYPE ty_t."]
    if mode == "unresolved":
        return [f"DATA {target} TYPE ty_from_another_object."]
    if mode == "class_data":
        return [f"CLASS-DATA {target} TYPE HASHED TABLE OF vbak WITH UNIQUE KEY vbeln."]
    if mode == "statics":
        return [f"STATICS {target} TYPE SORTED TABLE OF vbak WITH NON-UNIQUE KEY vbeln."]
    if mode == "types_direct":
        return [f"TYPES {target} TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln."]
    if mode == "type_ref":
        return [f"DATA {target} TYPE REF TO data."]
    if mode == "alias_kw":
        return ["TYPES standard TYPE SORTED TABLE OF vbak WITH UNIQUE KEY vbeln.",
                f"DATA {target} TYPE standard."]
    return []


def filter_lines(rng, target, cond, mode):
    f = field_of(cond)
    rest = cond[len(f):]
    if mode == "loop_where":
        return [f"LOOP AT {target} INTO ls WHERE {cond}.", "ENDLOOP."]
    if mode == "delete_where":
        return [f"DELETE {target} WHERE NOT {cond}."]
    if mode == "check_in_loop":
        return [f"LOOP AT {target} INTO ls.", f"CHECK ls-{f}{rest}.", "ENDLOOP."]
    if mode == "if_in_loop":
        return [f"LOOP AT {target} REFERENCE INTO ls_ref.", f"IF ls_ref->{f}{rest}.", "CONTINUE.", "ENDIF.",
                "ENDLOOP."]
    if mode == "elseif_in_loop":
        return [f"LOOP AT {target} INTO ls.", "IF lv_x = 1.", "lv = 2.", f"ELSEIF ls-{f}{rest}.", "lv = 3.",
                "ENDIF.", "ENDLOOP."]
    if mode == "check_outside":
        return [f"CHECK {cond}."]
    if mode == "check_other_loop":
        return ["LOOP AT lt_other INTO ls.", f"CHECK {cond}.", "ENDLOOP."]
    if mode == "check_inner_other":
        return [f"LOOP AT {target} INTO ls.", "LOOP AT lt_other INTO ls2.", f"CHECK ls-{f}{rest}.", "ENDLOOP.",
                "ENDLOOP."]
    if mode == "check_inner_target":
        return ["LOOP AT lt_other INTO ls2.", f"LOOP AT {target} INTO ls.", f"CHECK ls-{f}{rest}.", "ENDLOOP.",
                "ENDLOOP."]
    if mode == "if_guard":
        return [f"IF {target} IS NOT INITIAL AND {cond}.", "ENDIF."]
    if mode == "assign":
        return [f"lv_flag = boolc( {cond} )."]
    if mode == "select_loop":
        return [f"SELECT * FROM vbak INTO ls WHERE vbeln = lv.", f"CHECK {cond} AND {target} IS NOT INITIAL.",
                "ENDSELECT."]
    if mode == "sort_target":
        return [f"SORT {target} BY vbeln."]
    return []


def scenario(rng, log):
    """(old statements, new statements, new statements for another container, old ones for it)."""
    kind = rng.choice(["order", "order", "order", "where", "where", "where", "where", "dml", "both"])
    elsewhere_new, elsewhere_old = [], []
    if kind == "dml":
        k = rng.choice(["UPDATE", "DELETE", "DELITAB", "LOOPW", "MODIFY", "DELINTO"])
        table = rng.choice(TABLES)
        conds = rng.sample(CONDS, rng.randint(1, 4))
        new_conds = [c for c in conds if rng.random() < 0.5]
        if rng.random() < 0.3:
            new_conds.append(rng.choice(CONDS))
        old = [dml(rng, k, conds, table)]
        new = [dml(rng, k, new_conds, table)]
        if k == "LOOPW":
            old.append("ENDLOOP."); new.append("ENDLOOP.")
        if k == "DELINTO" and rng.random() < 0.5:
            # the removed condition reappears in the rewritten statement itself
            gone = [c for c in conds if c not in new_conds]
            if gone:
                new = [new[0][:-1] + " " + gone[0] + "."]
        log.append(f"dml:{k}")
        return old, new, elsewhere_new, elsewhere_old
    s = Sel(rng)
    if rng.random() < 0.15:
        s.kind = "OPEN"
        log.append("open_cursor")
    if kind in ("order", "both"):
        s.order = rng.choice([" ORDER BY vbeln", " ORDER BY PRIMARY KEY", " ORDER BY vbeln DESCENDING",
                              " ORDER BY erdat, vbeln"])
        if rng.random() < 0.1:
            s.group, s.order = " GROUP BY order", ""
            log.append("group_by_order")
        if rng.random() < 0.1:
            s.sub = "vbeln IN ( SELECT vbeln FROM vbap WHERE posnr = lv ORDER BY vbeln )"
            log.append("subquery_order")
        if rng.random() < 0.15:
            s.upto = " UP TO 10 ROWS"
            log.append("upto")
    if kind in ("where", "both") and len(s.conds) < 2:
        s.conds += rng.sample([c for c in CONDS if c not in s.conds], 2)
    if rng.random() < 0.15:
        s.client = rng.choice([" CLIENT SPECIFIED", " USING CLIENT '100'", " USING ALL CLIENTS"])
        if s.client == " CLIENT SPECIFIED":
            s.conds.insert(0, "mandt = sy-mandt")
        log.append("client_old" + s.client.strip().replace(" ", "_"))
    if rng.random() < 0.1:
        s.or_ = True
        log.append("or_old")
    if rng.random() < 0.15:
        s.alias = "a"
        s.joins.append((rng.choice(["INNER JOIN", "LEFT OUTER JOIN"]), "vbap", "b", ["a~vbeln = b~vbeln"]))
        log.append("join_old")
    if rng.random() < 0.1:
        s.fae = "lt_keys"
        s.conds.append("vbeln = lt_keys-vbeln")
        log.append("fae_old")
    old_text = s.render()
    # --- the edit
    import copy
    n = copy.deepcopy(s)
    edits = []
    if kind in ("order", "both"):
        if rng.random() < 0.85:
            n.order = ""
            edits.append("drop_order")
        if s.sub and rng.random() < 0.5:
            n.sub = ""
            edits.append("drop_sub")
        if rng.random() < 0.2:
            n.upto = ""
            edits.append("drop_upto")
        if rng.random() < 0.15:
            n.group = " GROUP BY vbeln"
            edits.append("add_group")
    if kind in ("where", "both"):
        e = rng.choice(["remove1", "remove1", "remove2", "remove_all", "subst", "subst_add", "add", "reorder",
                        "restyle", "paren", "deparen", "or_new", "to_on", "fae_join", "client_drop",
                        "client_add", "between_fold", "dup_conj"])
        edits.append(e)
        conds = list(n.conds)
        if e == "remove1" and conds:
            conds.pop(rng.randrange(len(conds)))
        elif e == "remove2" and len(conds) >= 2:
            for _ in range(2):
                conds.pop(rng.randrange(len(conds)))
        elif e == "remove_all":
            conds = []
        elif e in ("subst", "subst_add") and conds:
            i = rng.randrange(len(conds))
            conds[i] = rng.choice(SUBST.get(conds[i], [conds[i] + "_x"]))
            if e == "subst_add":
                conds += rng.sample(CONDS, 2)
        elif e == "add":
            conds.append(rng.choice(CONDS))
        elif e == "reorder":
            rng.shuffle(conds)
        elif e == "restyle":
            conds = [c.replace(" EQ ", " = ").replace("= lv", "= @lv") for c in conds]
        elif e == "paren" and conds:
            i = rng.randrange(len(conds))
            conds[i] = f"( {conds[i]} )"
        elif e == "deparen":
            conds = [c[2:-2] if c.startswith("( ") else c for c in conds]
        elif e == "or_new":
            n.or_ = not n.or_
        elif e == "to_on" and conds:
            moved = conds.pop(rng.randrange(len(conds)))
            n.alias = "a"
            if n.joins:
                kind_, tab, alias, on = n.joins[0]
                n.joins[0] = (kind_, tab, alias, on + [moved])
            else:
                n.joins.append((rng.choice(["INNER JOIN", "LEFT OUTER JOIN"]), "vbap", "b",
                                ["a~vbeln = b~vbeln", moved]))
        elif e == "fae_join":
            n.fae = ""
            conds = [c for c in conds if "lt_keys" not in c]
            n.alias = "a"
            n.joins.append(("INNER JOIN", "@lt_keys", "k", ["k~vbeln = a~vbeln"] + conds[:1]))
            conds = conds[1:]
        elif e == "client_drop":
            n.client = ""
            conds = [c for c in conds if not c.startswith("mandt")]
        elif e == "client_add":
            n.client = rng.choice([" USING CLIENT '200'", " CLIENT SPECIFIED"])
            if conds and rng.random() < 0.7:
                conds.pop(0)
        elif e == "between_fold":
            conds = [c for c in conds if not c.startswith("erdat")] + ["erdat BETWEEN lv1 AND lv2"]
        elif e == "dup_conj" and conds:
            conds.append(conds[0])
            conds.pop(0) if len(conds) > 2 and rng.random() < 0.5 else None
        n.conds = conds
        # a filter elsewhere re-applying a removed condition
        gone = [c for c in s.conds if c not in conds]
        if gone and rng.random() < 0.6:
            mode = rng.choice(["loop_where", "delete_where", "check_in_loop", "if_in_loop", "elseif_in_loop",
                               "check_outside", "check_other_loop", "check_inner_other", "check_inner_target",
                               "if_guard", "assign", "select_loop"])
            lines = filter_lines(rng, n.target, rng.choice(gone), mode)
            where_to = rng.choice(["same", "other", "other_old"])
            edits.append(f"filter:{mode}:{where_to}")
            if where_to == "same":
                edits.append("filter_same")
                return_lines = lines
            else:
                return_lines = []
                (elsewhere_new if where_to == "other" else elsewhere_old).extend(lines)
        else:
            return_lines = []
    else:
        return_lines = []
    if rng.random() < 0.08:
        n.table = rng.choice(TABLES)
        edits.append("from_change")
    if rng.random() < 0.08:
        n.target = rng.choice(TARGETS)
        edits.append("target_change")
    if rng.random() < 0.1:
        n.into_end = not n.into_end
        edits.append("into_moved")
    if rng.random() < 0.1:
        n.fields = n.fields.replace(" ", ", ") if "," not in n.fields else n.fields
        edits.append("strict_fields")
    new_text = n.render()
    old_stmts, new_stmts = [old_text], [new_text]
    if kind in ("order", "both"):
        # compensation and declarations
        r = rng.random()
        if r < 0.35:
            mode = rng.choice(["sorted", "hashed", "standard", "alias_sorted", "alias_hashed", "two_hops",
                               "alias_other", "like", "chain", "unresolved", "class_data", "statics",
                               "types_direct", "type_ref", "alias_kw"])
            lines = decl_lines(rng, n.target, mode)
            where_to = rng.choice(["both", "both", "new", "old", "other_new"])
            edits.append(f"decl:{mode}:{where_to}")
            if where_to in ("both", "old"):
                old_stmts = lines + old_stmts
            if where_to in ("both", "new"):
                new_stmts = lines + new_stmts
            if where_to == "other_new":
                elsewhere_new.extend(lines)
        elif r < 0.6:
            mode = rng.choice(["target", "other", "other_container", "old_only", "short"])
            edits.append(f"sort:{mode}")
            if mode == "target":
                new_stmts.append(f"SORT {n.target} BY vbeln.")
            elif mode == "other":
                new_stmts.append("SORT lt_other BY vbeln.")
            elif mode == "other_container":
                elsewhere_new.append(f"SORT {n.target}.")
            elif mode == "old_only":
                old_stmts.append(f"SORT {s.target} BY vbeln.")
            else:
                new_stmts.append("SORT.")
    new_stmts += return_lines
    if rng.random() < 0.12:
        # duplicate the statement on both sides: ambiguous pairs
        old_stmts.append(old_text)
        new_stmts.append(new_text)
        edits.append("duplicate")
    log.extend(edits)
    log.append(kind)
    return old_stmts, new_stmts, elsewhere_new, elsewhere_old


def noise(rng):
    return rng.sample(NOISE, rng.randint(0, 3))


def build_case(rng):
    log = []
    objects = []
    nobj = rng.choice([1, 1, 1, 2])
    for oi in range(nobj):
        is_clas = rng.random() < 0.6
        ncont = rng.randint(1, 3)
        names = [f"m{oi}_{k}" for k in range(ncont)]
        old_bodies = {nm: noise(rng) for nm in names}
        new_bodies = {nm: list(b) for nm, b in old_bodies.items()}
        for _ in range(rng.choice([1, 1, 2])):
            nm = rng.choice(names)
            o, n, en, eo = scenario(rng, log)
            pos = rng.randint(0, len(old_bodies[nm]))
            old_bodies[nm][pos:pos] = o
            new_bodies[nm][pos:pos] = n
            others = [x for x in names if x != nm] or [nm]
            target = rng.choice(others)
            if en:
                new_bodies[target].extend(en)
            if eo:
                old_bodies[target].extend(eo)
        # container-level edits
        new_names = {nm: nm for nm in names}
        r = rng.random()
        if r < 0.08 and ncont >= 1:
            nm = rng.choice(names)
            new_names[nm] = nm + "_renamed"
            log.append("container_renamed")
        elif r < 0.14 and ncont >= 2:
            a, b = rng.sample(names, 2)
            if new_bodies[a]:
                st = new_bodies[a].pop(rng.randrange(len(new_bodies[a])))
                new_bodies[b].append(st)
                log.append("stmt_moved")
        elif r < 0.18:
            nm = rng.choice(names)
            del new_names[nm]
            log.append("container_removed")
        def render(bodies, nmap):
            out = []
            for nm in names:
                if nm not in nmap:
                    continue
                kw = "METHOD" if is_clas else "FORM"
                end = "ENDMETHOD." if is_clas else "ENDFORM."
                out.append(f"  {kw} {nmap[nm]}.")
                out += [f"    {line}" for line in bodies[nm]]
                out.append(f"  {end}")
            return out
        name = f"zcl_db{oi}" if is_clas else f"zdb{oi}"
        if is_clas:
            def src(bodies, nmap):
                return "\n".join([f"CLASS {name} IMPLEMENTATION."] + render(bodies, nmap) + ["ENDCLASS."])
            objects.append(("clas", name, src(old_bodies, {n: n for n in names}), src(new_bodies, new_names)))
        else:
            def src(bodies, nmap):
                return "\n".join([f"REPORT {name}."] + render(bodies, nmap))
            objects.append(("prog", name, src(old_bodies, {n: n for n in names}), src(new_bodies, new_names)))
    if nobj == 2 and rng.random() < 0.3:
        log.append("cross_object_filter")
    def zipit(side):
        files = {}
        for kind, name, o, n in objects:
            text = o if side == "old" else n
            files.update(clas_files(name, text) if kind == "clas" else prog_files(name, text))
        return build_zip(files)
    return zipit("old"), zipit("new"), log


def main():
    out, count, seed = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    with open(out + ".bin", "wb") as fb, open(out + ".jsonl", "w") as fl:
        for i in range(count):
            rng = random.Random(seed * 1_000_003 + i)
            o, n, log = build_case(rng)
            fb.write(struct.pack("<L", len(o)) + o + struct.pack("<L", len(n)) + n)
            fl.write(json.dumps({"seed": seed, "i": i, "log": log}) + "\n")


main()
