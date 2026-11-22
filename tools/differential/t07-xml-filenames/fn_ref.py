import json, sys
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.parsers.filename_logic import classify_filename, unescape_name
with open(sys.argv[1]) as fh, open(sys.argv[2], "w") as out:
    for line in fh:
        n = json.loads(line)["name"]
        out.write(json.dumps({"c": list(classify_filename(n)), "u": unescape_name(n)}) + "\n")
