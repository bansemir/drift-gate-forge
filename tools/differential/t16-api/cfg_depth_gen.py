import sys, json, random
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.models.request import WaveConfig
rnd = random.Random(7)
out=[]
def emit(t):
    try:
        w = WaveConfig.model_validate_json(t); out.append({"text":t,"ok":True,"values":w.model_dump(mode="json")})
    except Exception as e: out.append({"text":t,"ok":False})
def shape(d, kind, core):
    o=[];c=[]
    for i in range(d):
        k = kind if kind in "ao" else rnd.choice("ao")
        if k=="a": o.append("["); c.append("]")
        else: o.append('{"a":'); c.append("}")
    return "".join(o)+core+"".join(reversed(c))
for d in list(range(190,206))*6:
    for kind in "aom":
        for core in ["", "1", '"s"', "null", "[]", "{}", "[1]", '{"a":1}']:
            body = shape(d, kind, core) if core!="" else shape(d,kind,"[]")
            where = rnd.choice(["x","language_extra","wave_name","first","last"])
            if where=="wave_name": t='{"wave_name":'+body+'}'
            elif where=="first": t='{"x":'+body+',"language":"de"}'
            elif where=="last": t='{"language":"de","x":'+body+'}'
            else: t='{"x":'+body+'}'
            emit(t)
json.dump(out, open("cfg_depth_cases.json","w"))
print(len(out), sum(o["ok"] for o in out))
