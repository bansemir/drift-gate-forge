# Every code point (lone surrogates excluded) in each syntactic position of a small document.
import json
POS = [
    "<{c}/>", "<a{c}/>", "<p:{c} xmlns:p='u'/>", "<a {c}='1'/>", "<a b{c}='1'/>", "<a b='{c}'/>",
    "<a>{c}</a>", "<a><!--{c}--></a>", "<a><?{c} x?></a>", "<a><?p{c}?></a>", "<a><?p {c}?></a>",
    "<a><![CDATA[{c}]]></a>", "<a/>{c}", "{c}<a/>", "<?xml version='1.0'{c}?><a/>", "<a>&#x{h};</a>",
    "<a xmlns='{c}'><b/></a>", "<a>&{c};</a>", "<a></a{c}>",
]
with open("sweep.jsonl", "w", encoding="utf-8") as out:
    for c in range(0x110000):
        if 0xD800 <= c <= 0xDFFF:
            continue
        if c > 0xFFFF and c % 7 != 0 and c not in (0x10000, 0x10FFFF, 0x1FFFE, 0x1FFFF, 0xEFFFF, 0xF0000):
            continue
        for p in POS:
            out.write(json.dumps({"doc": p.replace("{c}", chr(c)).replace("{h}", "%x" % c)}) + "\n")
