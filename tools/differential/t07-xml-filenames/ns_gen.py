# Namespace-heavy documents for the fix-round differential (scratch only): deep redeclaration
# chains, many siblings redeclaring, the default namespace undeclared and redeclared, prefixes
# used before their declaration on the same tag, out-of-scope uses, and declarations mixed with
# errors (bad URIs, reserved prefixes, duplicates, unbound prefixes) at random depths.
import json, random, sys

R = random.Random(int(sys.argv[2]))
N = int(sys.argv[1])
PREFIXES = ["p", "q", "s", "asx", "xml", "xmlns", "xmlfoo", "a"]
GOOD = ["u", "v", "w", "http://www.sap.com/abapxml", "x y", " sp ", "&amp;", "a&#9;b"]
BAD = ["", "x}y", "&#125;", "http://www.w3.org/2000/xmlns/", "http://www.w3.org/XML/1998/namespace"]


def uri(err):
    return R.choice(BAD) if R.random() < err else R.choice(GOOD)


def decls(err, depth_prefixes):
    out = []
    for _ in range(R.choice([0, 0, 1, 1, 2, 3])):
        r = R.random()
        if r < 0.25:
            v = R.choice(["", "", "d", "e", "x}y"]) if R.random() < err * 2 else R.choice(["", "d", "e"])
            out.append(("xmlns", v))
        else:
            p = R.choice(PREFIXES) if R.random() < err * 2 else R.choice(["p", "q", "s", "asx", "a"])
            out.append(("xmlns:" + p, uri(err) if p != "xml" else R.choice(["http://www.w3.org/XML/1998/namespace", "u"])))
            depth_prefixes.add(p)
    seen, uniq = set(), []
    for name, v in out:
        if name in seen and R.random() > err:
            continue
        seen.add(name)
        uniq.append((name, v))
    return uniq


def qname(known, err):
    pool = sorted(known) + ["xml"]
    if R.random() < err:
        pool += ["zz", "xmlns", "XML"]
    if R.random() < 0.5:
        return R.choice(["e", "f", "VALUES", "item"])
    return R.choice(pool) + ":" + R.choice(["e", "f", "values", "k"])


def element(depth, known, err, maxdepth):
    known = set(known)
    ds = decls(err, known)
    attrs = []
    for _ in range(R.choice([0, 0, 1, 2])):
        attrs.append((qname(known, err), R.choice(["1", "", "v"])))
    items = ds + attrs
    R.shuffle(items)                                   # declarations after their use, too
    name = qname(known, err)
    a = "".join(f' {k}="{v}"' for k, v in items)
    if depth >= maxdepth or R.random() < 0.2:
        return f"<{name}{a}/>"
    kids = "".join(element(depth + 1, known, err, maxdepth) for _ in range(R.choice([1, 1, 2, 3])))
    return f"<{name}{a}>{kids}</{name}>"


def chain(n, err):
    # a deep chain redeclaring the same prefixes and the default namespace, with uses at the bottom
    # and siblings after each level closes
    opens, closes = [], []
    for i in range(n):
        d = ""
        if R.random() < 0.5:
            d += f' xmlns:p="u{i}"'
        if R.random() < 0.3:
            d += R.choice([f' xmlns="d{i}"', ' xmlns=""'])
        if R.random() < err:
            d += R.choice([' xmlns:p=""', ' xmlns:q="x}y"', ' zz:a="1"', ' xmlns:p="u" xmlns:p="v"'])
        tag = R.choice(["e", "p:e"]) if i else "e"
        opens.append(f"<{tag}{d}>")
        closes.append(f"</{tag}>" + R.choice(["", "<p:after/>", "<after/>", "<q:after/>"]))
    return "".join(opens) + "<p:leaf q:x='1'/>" + "".join(reversed(closes))


def siblings(n, err):
    root = '<r xmlns:p="root" xmlns:q="qroot">'
    kids = []
    for j in range(n):
        d = R.choice([f' xmlns:p="u{j}"', f' xmlns="d{j}"', ' xmlns=""', "", f' xmlns:q="q{j}" xmlns:p="v{j}"'])
        if R.random() < err:
            d += R.choice([' xmlns:p=""', ' xmlns:xml="u"', ' bad:x="1"'])
        kids.append(f"<c{d}><p:in/><in2/><q:in3 p:a='1'/></c><p:between/>")
    return root + "".join(kids) + "<p:last/><q:last/><last/></r>"


with open("ns_gen.jsonl", "w", encoding="utf-8") as out:
    for k in range(N):
        err = R.choice([0.0, 0.0, 0.02, 0.1])
        kind = k % 3
        if kind == 0:
            doc = element(0, set(), err, R.randint(2, 7))
        elif kind == 1:
            doc = chain(R.randint(1, 200), err)
        else:
            doc = siblings(R.randint(1, 200), err)
        out.write(json.dumps({"doc": doc}) + "\n")
