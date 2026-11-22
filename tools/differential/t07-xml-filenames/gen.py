# Differential document generator for parseXml vs ET.fromstring (scratch only).
# Two families: (1) random well-formed-ish trees (namespaces, attributes, text, CDATA, comments,
# PIs, entities, declarations) serialized and then mutated 0-3 times with hazard characters,
# deletions, duplications and swaps; (2) fragment soup: random concatenations of small pieces.
import json, random, sys

R = random.Random(int(sys.argv[2]) if len(sys.argv) > 2 else 7)
CLEAN = [0.0]
N = int(sys.argv[1]) if len(sys.argv) > 1 else 1000

NS_URIS = ["http://www.sap.com/abapxml", "u", "urn:x", " sp ", "a}b", "", "{", "http://www.w3.org/XML/1998/namespace",
           "http://www.w3.org/2000/xmlns/", "x&amp;y", "x&#125;", "x\ty", "x\ny", "x\r\ny"]
PREFIXES = ["asx", "p", "q", "xml", "xmlns", "xmlfoo", "a", "P", "_n", "n1", "x-y", "\u00e4", "\u0132", "\u4dc0"]
NAMECH = ["a", "b", "Z", "_", "-", ".", "1", "\u00e4", "\u00b7", "\u0132", "\u0134", "\u0300", "\u0387", "\u0e2f", "\u0e46",
          "\u3001", "\u3005", "\u4e00", "\u4dc0", "\uff10", "\uff21", "\u203f", "\u2070", "\u02d0", "\u0640", "\U00010000",
          "\U0001F600", "\u00c0", "\u00d7", "\u00f7", "\u037e", "\u0370", "\u1fff", "\u200c", "\u2c00", "\uac00", "\ud7a3",
          "\ud7a4", "\uf900", "\ufdf0", "\ufffd", ":"]
TAGS = ["abapGit", "asx:abap", "asx:values", "VSEOCLASS", "CLSNAME", "item", "FUNCNAME", "IMPORT", "RSIMP", "PARAMETER",
        "TYP", "OPTIONAL", "DEFAULT", "EXCEPTION", "STARTING_FOLDER", "FOLDER_LOGIC", "a", "b", "p:c", "q:d", "xml:x",
        "xmlns:y", "_x", "x.y", "x-y", "x1"]
HAZARD = ["\t", "\n", "\r", "\r\n", " ", "\x0c", "\x00", "\x01", "\x1f", "\x7f", "\x85", "\xa0", "\u2028", "\u3000", "\ufeff",
          "\ufffe", "\uffff", "\ufdd0", "\U0001fffe", "\U0010ffff", "<", ">", "&", ";", '"', "'", "=", "/", "?", "!", "[", "]",
          "-", ":", "{", "}", "#", "x", "]]>", "<!--", "-->", "<![CDATA[", "<?", "?>", "&amp;", "&lt;", "&#65;", "&#x10FFFF;",
          "&#0;", "&#xD800;", "&#x110000;", "&foo;", "&#X41;", "&#9;", "&#13;", "&#10;", "<?xml version='1.0'?>"] + NAMECH
TEXT = ["x", " ", "  \n  ", "\n", "\r\n", "\r", "\t", "Z_GET", "demo", "/src/", "PREFIX", "FULL", "\u00e4\u00f6\u00fc",
        "\U0001F600", "&amp;", "&lt;", "&gt;", "&quot;", "&apos;", "&#65;", "&#x20AC;", "&#13;", "&#10;", "&#9;", ">", "]]",
        "]>", "a]b", "\x85", "\u2028", "\ufeff", "X", "", "-"]


def rname(allow_colon=True):
    if R.random() < 0.6 + 0.38 * CLEAN[0]:
        return R.choice(TAGS) if allow_colon else R.choice([t for t in TAGS if ":" not in t])
    n = R.randint(1, 4)
    s = "".join(R.choice(NAMECH) for _ in range(n))
    if not allow_colon:
        s = s.replace(":", "")
    return s or "a"


def rvalue():
    pieces = [R.choice(["1", "v1.0.0", "LCL_OBJECT_CLAS", "", " ", "\t", "\n", "\r\n", "\r", "&amp;", "&lt;", "&#9;",
                        "&#10;", "&#13;", "&#x20;", ">", "]]>", "'", "\u00e4", "\U0001F600", "X", "a b"]) for _ in range(R.randint(0, 3))]
    return "".join(pieces)


def attrs(depth_decls):
    out = []
    for _ in range(R.choice([0, 0, 1, 1, 2, 3])):
        r = R.random()
        if r < 0.25:
            pre = R.choice(PREFIXES)
            name = "xmlns" if R.random() < 0.3 else "xmlns:" + pre
            uri = (R.choice(NS_URIS[:3]) if R.random() < CLEAN[0] else R.choice(NS_URIS)) if R.random() < 0.8 else rvalue()
            if R.random() < CLEAN[0]:
                pre = R.choice(["asx", "p", "q", "a"]); name = "xmlns" if name == "xmlns" else "xmlns:" + pre
            out.append((name, uri))
            if name.startswith("xmlns:"):
                depth_decls.add(pre)
        elif r < 0.45:
            pre = R.choice(sorted(depth_decls) + ["xml", "zz"]) if depth_decls else R.choice(["xml", "zz", "p"])
            if R.random() < CLEAN[0]:
                pre = R.choice(sorted(depth_decls) + ["xml"])
            out.append((pre + ":" + rname(False), rvalue()))
        else:
            out.append((rname(False) if R.random() < 0.8 + 0.2 * CLEAN[0] else rname(), rvalue()))
    if out and R.random() < 0.05 * (1 - CLEAN[0]):
        out.append(R.choice(out))                       # duplicate
    s = ""
    for name, value in out:
        q = '"' if R.random() < 0.85 else "'"
        sp = R.choice([" ", " ", "\n", "\t", "\r\n", "  "])
        eq = R.choice(["=", "=", " = ", "=\n"])
        value = value.replace(q, "&quot;" if q == '"' else "&apos;")
        s += sp + name + eq + q + value + q
    return s


def element(depth, decls):
    decls = set(decls)
    name = rname()
    if ":" in name and R.random() < 0.5 + 0.5 * CLEAN[0] and name.split(":")[0] not in decls:
        pre = name.split(":")[0]
        decls.add(pre)
        a = " xmlns:" + pre + '="' + R.choice(NS_URIS[:3]) + '"' + attrs(decls)
    else:
        a = attrs(decls)
    if R.random() < 0.25 or depth > 4:
        return "<" + name + a + R.choice(["/>", " />", "\n/>"])
    body = ""
    for _ in range(R.randint(0, 4)):
        r = R.random()
        if r < 0.35:
            body += R.choice(TEXT)
        elif r < 0.75:
            body += element(depth + 1, decls)
        elif r < 0.83:
            body += "<![CDATA[" + R.choice(["", "x", "<a>", "]]", "\r\nx", "&amp;", " "]) + "]]>"
        elif r < 0.91:
            body += "<!--" + R.choice(["", " c ", "-", " a-b ", "\u00e4", "x\r\ny"]) + "-->"
        else:
            body += "<?" + R.choice(["pi", "p-i", "xml-stylesheet", "xmlx", "XmL", "p:q", "\u00e4", "x"]) + R.choice(["", " body", " a?b", "  "]) + "?>"
    return "<" + name + a + ">" + body + "</" + name + R.choice([">", " >", "\n>"])


DECLS = ["", "", "", '<?xml version="1.0" encoding="utf-8"?>\n', '<?xml version="1.0"?>', "<?xml version='1.0' encoding='UTF-8' standalone='yes'?>",
         '<?xml version="1.1"?>', '<?xml version="2.0"?>', '<?xml version=""?>', '<?xml version="1.0" encoding="latin-1"?>',
         '<?xml version="1.0" encoding="utf-16"?>', '<?xml version="1.0" standalone="no" ?>', '<?xml version = "1.0" ?>',
         '<?xml  version="1.0"\r\n encoding="x"?>', '<?xml version="1.0" encoding="1"?>', '<?xml version="1.0"encoding="x"?>',
         '<?xml version="1.0" standalone="maybe"?>', '<?xml encoding="utf-8"?>', '<?xml?>', '<?xml ?>', '<?xml version="1.0" ?  >',
         '<?xml version="1.0"??>', '<?xml version="a b"?>', '<?xml version="1.0" foo="x"?>', '<?xml-stylesheet href="a"?>']
PROLOG = ["", "", "\n", " ", "<!-- c -->", "<?pi x?>", "\r\n", "\t", "\ufeff", "<!---->\n"]


def doc_tree():
    decl = R.choice(DECLS[:13]) if R.random() < CLEAN[0] else R.choice(DECLS)
    d = (("\ufeff" if R.random() < 0.15 else "") + decl + R.choice(PROLOG) + element(0, set())
         + R.choice(["", "", "\n", " \n ", "<!-- e -->", "<?pi?>", "\r\n"]))
    for _ in range(R.choice([0, 0, 1, 1, 2, 3]) if R.random() > CLEAN[0] else 0):
        if not d:
            break
        op = R.random()
        i = R.randrange(len(d) + 1)
        if op < 0.4:
            d = d[:i] + R.choice(HAZARD) + d[i:]
        elif op < 0.6:
            j = min(len(d), i + R.randint(1, 3))
            d = d[:i] + d[j:]
        elif op < 0.75:
            j = min(len(d), i + R.randint(1, 8))
            d = d[:i] + d[i:j] + d[i:]
        elif op < 0.9:
            j = min(len(d), i + 1)
            d = d[:i] + R.choice(HAZARD) + d[j:]
        else:
            j = R.randrange(len(d) + 1)
            a, b = sorted((i, j))
            d = d[:a] + d[b:] + d[a:b]
    return d


SOUP = ["<a>", "</a>", "<b/>", "<p:c>", "</p:c>", ' xmlns:p="u"', ' xmlns="d"', ' x="1"', " p:y='2'", ">", "/>", "x", " ",
        "\n", "&amp;", "&#65;", "<![CDATA[z]]>", "<!--c-->", "<?pi?>", '<?xml version="1.0"?>', "\ufeff", "]]>", "<", "&",
        "\u00e4", "\u0132", "<\u00e4/>", "<a\u00b7/>", "<\U00010000/>"] + HAZARD


def doc_soup():
    return "".join(R.choice(SOUP) for _ in range(R.randint(1, 12)))


with open("gen.jsonl", "w", encoding="utf-8") as out:
    for k in range(N):
        CLEAN[0] = R.choice([0.0, 0.5, 0.9, 1.0])
        d = doc_tree() if k % 4 else doc_soup()
        if "DOCTYPE" in d or any(0xD800 <= ord(c) <= 0xDFFF for c in d):
            continue
        out.write(json.dumps({"doc": d}) + "\n")
