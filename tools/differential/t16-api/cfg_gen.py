import sys, json, random
sys.path.insert(0, "/Library/Vibes/toolkit/abap-drift-auditor")
from app.models.request import WaveConfig
rnd = random.Random(16)
FIELDS = ["wave_name","producer","target_release","policy_profile","language"]
ENUMS = {"producer": ["sap_ccm_agent","joule_abap_ai","smartshift","panaya","copilot_generic","other","unknown"],
 "target_release": ["pce_2022","pce_2023","pce_2025","cloud_latest","btp","pre_2022_or_ecc"], "language":["en","de"]}
STRS = ["", "wave", "x", "Wave 1", "\u00e4\u00df", "\U0001F600", "\u0000", "a"*300, " ", "default", "strict", "unknown", "\ud800", "\udc00", "a\ud800b", "\U0001f600"]
def junk():
    return rnd.choice([None, True, False, 0, 1, -1, 1.5, 1e30, 12345678901234567890123, "", "x", "EN", "En", " en", "en ", "de\n", "SAP_CCM_AGENT", "Unknown", "pce_2024", "PCE_2023", [], ["en"], [1,2], {}, {"a":1}, {"language":"en"}, [[]], "\ud800"])
def good(f):
    if f in ENUMS: return rnd.choice(ENUMS[f])
    return rnd.choice(STRS)
def enc(o):
    return json.dumps(o, ensure_ascii=rnd.random()<0.5)
out = []
def emit(text):
    try:
        w = WaveConfig.model_validate_json(text)
        out.append({"text": text, "ok": True, "values": w.model_dump(mode="json")})
    except Exception as e:
        out.append({"text": text, "ok": False, "err": type(e).__name__})
N = 4000
for i in range(N):
    kind = rnd.choice(["valid","valid","missing","wrongtype","enumbad","extra","nonobj","nested","mixed","null"])
    o = {}
    for f in FIELDS:
        if rnd.random() < 0.7: o[f] = good(f)
    if kind == "missing":
        for f in FIELDS:
            if rnd.random() < 0.5: o.pop(f, None)
    elif kind == "wrongtype":
        f = rnd.choice(FIELDS); o[f] = junk()
    elif kind == "enumbad":
        f = rnd.choice(list(ENUMS)); v = good(f)
        o[f] = rnd.choice([v.upper(), v.title(), " "+v, v+" ", v[:-1], v+"x", v.replace("_","-")]) if v else "x"
    elif kind == "extra":
        for _ in range(rnd.randint(1,3)): o[rnd.choice(["foo","Wave_Name","WAVE_NAME","__proto__","constructor","toString","language ", "", "x"*20])] = junk()
    elif kind == "null":
        o[rnd.choice(FIELDS)] = None
    elif kind == "nested":
        o[rnd.choice(FIELDS)] = rnd.choice([{"wave_name":"x"}, [{"language":"en"}], {"value":"en"}, [["en"]]])
    elif kind == "mixed":
        for f in rnd.sample(FIELDS, rnd.randint(0,3)): o[f] = junk()
    if kind == "nonobj":
        text = rnd.choice(["[]", "null", "true", "false", "0", "1.5", '"{}"', '[{"language":"en"}]', "", " ", "{", "{}}", "[{}]", "{} {}", "nul", '{"language":"en"}x', "\n{}\n", "\t{ }"])
    else:
        text = enc(o)
    emit(text)
for t in ['{"wave_name":"a","wave_name":"b"}', '{"language":"de","language":"en"}', '{"language":"xx","language":"en"}', '{"wave_name":1,"wave_name":"a"}']:
    emit(t)
json.dump(out, open("cfg_cases.json","w"), ensure_ascii=True)
print(len(out), sum(1 for o in out if o["ok"]))
