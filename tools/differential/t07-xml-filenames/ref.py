# Reads JSON lines {"doc": str}, writes JSON lines with the ElementTree result (scratch only).
import json, sys
import xml.etree.ElementTree as ET
def tree(e):
    return {"tag": e.tag, "attrib": list(e.attrib.items()), "text": e.text, "tail": e.tail, "children": [tree(c) for c in e]}
with open(sys.argv[1], encoding="utf-8", errors="surrogatepass") as fh, open(sys.argv[2], "w", encoding="utf-8") as out:
    for line in fh:
        doc = json.loads(line)["doc"]
        try:
            res = {"tree": tree(ET.fromstring(doc))}
        except ET.ParseError as ex:
            res = {"raises": "ParseError", "msg": str(ex)}
        except Exception as ex:
            res = {"raises": type(ex).__name__, "msg": str(ex)}
        out.write(json.dumps(res, ensure_ascii=True) + "\n")
