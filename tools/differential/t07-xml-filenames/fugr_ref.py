import json, sys, dataclasses
import xml.etree.ElementTree as ET
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.parsers.fugr_xml import parse_fugr_functions
with open(sys.argv[1]) as fh, open(sys.argv[2], "w") as out:
    for line in fh:
        try: r = {"r": [[k, dataclasses.asdict(v)] for k, v in parse_fugr_functions(json.loads(line)["doc"]).items()]}
        except ET.ParseError: r = {"raises": True}
        out.write(json.dumps(r) + "\n")
