"""Input documents for the `xml_tree` and `extra:fugr` golden cases (see `extra_cases.py`).

`XML_DOCS` pins what `xml.etree.ElementTree.fromstring` does with a `str` -- the call the
reference makes before every XML read -- so that the port's own XML reader (saxes plus the
expat rules in `src/engine/parsers/xml.ts`) can be replayed against the reference's results:
real abapGit shapes first, then every behaviour the port reproduces, well-formed and malformed,
with and without namespaces. No document has a DOCTYPE: rejecting every DOCTYPE is the port's one
deliberate deviation, covered by a hand-written test instead.

`FUGR_DOCS` adds function-group metadata shapes for `parse_fugr_functions`.

Every character outside printable ASCII is written as an escape (`\\x..`, `\\N{...}`,
`\\U........`) so that no editor or tool can normalise it away.
"""
from __future__ import annotations

ASX = "http://www.sap.com/abapxml"
BOM = "\N{ZERO WIDTH NO-BREAK SPACE}"
DECL = '<?xml version="1.0" encoding="utf-8"?>\n'


def abapgit(serializer: str, inner: str, *, bom: bool = False, newline: str = "\n") -> str:
    """The metadata frame abapGit writes (as `tests/fixture_builder._xml` builds it)."""
    body = (DECL + f'<abapGit version="v1.0.0" serializer="{serializer}" serializer_version="v1.0.0">\n'
            f' <asx:abap xmlns:asx="{ASX}" version="1.0">\n'
            f"  <asx:values>\n{inner}\n  </asx:values>\n </asx:abap>\n</abapGit>\n")
    return (BOM if bom else "") + body.replace("\n", newline)


CLAS_INNER = ("   <VSEOCLASS>\n    <CLSNAME>ZCL_X</CLSNAME>\n    <LANGU>E</LANGU>\n"
              "    <DESCRIPT>Demo class</DESCRIPT>\n    <STATE>1</STATE>\n    <CLSCCINCL>X</CLSCCINCL>\n"
              "    <FIXPT>X</FIXPT>\n    <UNICODE>X</UNICODE>\n   </VSEOCLASS>")
FUGR_INNER = ("   <AREAT>Demo group</AREAT>\n   <INCLUDES>\n    <SOBJ_NAME>LZGRPTOP</SOBJ_NAME>\n"
              "    <SOBJ_NAME>SAPLZGRP</SOBJ_NAME>\n   </INCLUDES>\n"
              "   <FUNCTIONS><item><FUNCNAME>Z_GET</FUNCNAME><SHORT_TEXT>demo</SHORT_TEXT><IMPORT><RSIMP>"
              "<PARAMETER>IV_ID</PARAMETER><TYP>EQUI-EQUNR</TYP></RSIMP><RSIMP><PARAMETER>IV_PLANT</PARAMETER>"
              "<OPTIONAL>X</OPTIONAL><TYP>IWERK</TYP></RSIMP></IMPORT><EXPORT><RSEXP><PARAMETER>ES_EQUI"
              "</PARAMETER><TYP>EQUI</TYP></RSEXP></EXPORT><EXCEPTION><RSEXC><EXCEPTION>NOT_FOUND"
              "</EXCEPTION></RSEXC></EXCEPTION></item></FUNCTIONS>")
DOT_ABAPGIT = (DECL + f'<asx:abap xmlns:asx="{ASX}" version="1.0">\n <asx:values>\n  <DATA>\n'
               "   <MASTER_LANGUAGE>E</MASTER_LANGUAGE>\n   <STARTING_FOLDER>/src/</STARTING_FOLDER>\n"
               "   <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>\n   <IGNORE>\n    <item>/.gitignore</item>\n"
               "    <item>/LICENSE</item>\n   </IGNORE>\n  </DATA>\n </asx:values>\n</asx:abap>\n")

ABAPGIT_SHAPES: list[tuple[str, str]] = [
    ("clas", abapgit("LCL_OBJECT_CLAS", CLAS_INNER)),
    ("clas_bom", abapgit("LCL_OBJECT_CLAS", CLAS_INNER, bom=True)),
    ("clas_crlf", abapgit("LCL_OBJECT_CLAS", CLAS_INNER, newline="\r\n")),
    ("clas_german", abapgit("LCL_OBJECT_CLAS", "   <VSEOCLASS>\n    <CLSNAME>ZCL_GROESSE</CLSNAME>\n"
                            "    <LANGU>D</LANGU>\n    <DESCRIPT>Gr\xf6\xdfe pr\xfcfen \N{EURO SIGN} &amp; "
                            "&lt;mehr&gt;</DESCRIPT>\n   </VSEOCLASS>")),
    ("intf", abapgit("LCL_OBJECT_INTF", "   <VSEOINTERF>\n    <CLSNAME>ZIF_X</CLSNAME>\n"
                     "    <LANGU>E</LANGU>\n    <DESCRIPT>Demo interface</DESCRIPT>\n"
                     "    <EXPOSURE>2</EXPOSURE>\n    <STATE>1</STATE>\n    <UNICODE>X</UNICODE>\n"
                     "   </VSEOINTERF>")),
    ("prog", abapgit("LCL_OBJECT_PROG", "   <PROGDIR>\n    <NAME>Z_PM_AGING_REPORT</NAME>\n"
                     "    <SUBC>1</SUBC>\n   </PROGDIR>\n   <TPOOL/>")),
    ("prog_dynpro", abapgit("LCL_OBJECT_PROG", "   <PROGDIR>\n    <NAME>ZREP</NAME>\n    <SUBC>1</SUBC>\n"
                            "   </PROGDIR>\n   <DYNPROS>\n    <item>\n     <HEADER>\n      <PROGRAM>ZREP</PROGRAM>\n"
                            "      <SCREEN>0100</SCREEN>\n     </HEADER>\n     <FLOW_LOGIC>\n"
                            "      <RPY_DYFLOW>\n       <LINE>PROCESS BEFORE OUTPUT.</LINE>\n"
                            "      </RPY_DYFLOW>\n     </FLOW_LOGIC>\n    </item>\n   </DYNPROS>\n"
                            "   <TPOOL>\n    <item>\n     <ID>R</ID>\n     <ENTRY>Report</ENTRY>\n"
                            "     <LENGTH>6</LENGTH>\n    </item>\n   </TPOOL>")),
    ("fugr", abapgit("LCL_OBJECT_FUGR", FUGR_INNER)),
    ("fugr_bom_crlf", abapgit("LCL_OBJECT_FUGR", FUGR_INNER, bom=True, newline="\r\n")),
    ("tabl", abapgit("LCL_OBJECT_TABL", "   <DD02V>\n    <TABNAME>ZTAB</TABNAME>\n    <DDLANGUAGE>E</DDLANGUAGE>\n"
                     "    <TABCLASS>TRANSP</TABCLASS>\n    <DDTEXT>Demo table</DDTEXT>\n"
                     "    <CONTFLAG>A</CONTFLAG>\n   </DD02V>\n   <DD09L>\n    <TABNAME>ZTAB</TABNAME>\n"
                     "    <AS4LOCAL>A</AS4LOCAL>\n    <TABKAT>0</TABKAT>\n   </DD09L>\n   <DD03P_TABLE>\n"
                     "    <DD03P>\n     <FIELDNAME>MANDT</FIELDNAME>\n     <KEYFLAG>X</KEYFLAG>\n"
                     "     <ROLLNAME>MANDT</ROLLNAME>\n     <NOTNULL>X</NOTNULL>\n    </DD03P>\n"
                     "    <DD03P>\n     <FIELDNAME>ID</FIELDNAME>\n     <KEYFLAG>X</KEYFLAG>\n"
                     "     <INTTYPE>C</INTTYPE>\n     <INTLEN>000020</INTLEN>\n    </DD03P>\n"
                     "   </DD03P_TABLE>")),
    ("devc", abapgit("LCL_OBJECT_DEVC", "   <DEVC>\n    <CTEXT>Demo package</CTEXT>\n   </DEVC>")),
    ("dot_abapgit", DOT_ABAPGIT),
    ("dot_abapgit_bom", BOM + DOT_ABAPGIT),
    ("dot_abapgit_full", DOT_ABAPGIT.replace("/src/", "/abap/").replace("PREFIX", "FULL")),
    ("dot_abapgit_empty_folder", DOT_ABAPGIT.replace("<STARTING_FOLDER>/src/</STARTING_FOLDER>",
                                                     "<STARTING_FOLDER/>")),
    ("dot_abapgit_no_folder_logic", DOT_ABAPGIT.replace("   <FOLDER_LOGIC>PREFIX</FOLDER_LOGIC>\n", "")),
    ("dot_abapgit_unclosed", "<asx:abap><unclosed>"),
    ("dot_abapgit_unbound", "<asx:abap><asx:values/></asx:abap>"),
    ("abapgit_root_only", DECL + "<abapGit/>\n"),
    ("abapgit_root_bom", BOM + DECL + "<abapGit/>\n"),
    ("abapgit_compact", '<abapGit version="v1.0.0" serializer="LCL_OBJECT_CLAS" serializer_version="v1.0.0">'
                        f'<asx:abap xmlns:asx="{ASX}" version="1.0"><asx:values><VSEOCLASS><CLSNAME>ZCL_C'
                        "</CLSNAME></VSEOCLASS></asx:values></asx:abap></abapGit>"),
    ("abapgit_attr_order", '<abapGit serializer_version="v1.0.0" serializer="LCL_OBJECT_PROG" version="v1.0.0"/>'),
    ("abapgit_ns_on_root", f'<abapGit xmlns:asx="{ASX}" version="v1.0.0"><asx:abap version="1.0">'
                           "<asx:values><PROGDIR><NAME>ZP</NAME></PROGDIR></asx:values></asx:abap></abapGit>"),
    ("abapgit_tabs", abapgit("LCL_OBJECT_CLAS", CLAS_INNER).replace("  ", "\t")),
    ("asx_envelope", f'<asx:abap xmlns:asx="{ASX}" version="1.0"><asx:values/></asx:abap>'),
    ("asx_two_values", f'<asx:abap xmlns:asx="{ASX}"><asx:values><A>1</A></asx:values>'
                       "<asx:values><B>2</B></asx:values></asx:abap>"),
    ("asx_heading_whitespace", "\n\n  " + DOT_ABAPGIT.split("\n", 1)[1]),
]

DECLARATIONS: list[tuple[str, str]] = [
    ("decl_latin1", '<?xml version="1.0" encoding="latin-1"?><a>\xe4</a>'),
    ("decl_utf16", '<?xml version="1.0" encoding="utf-16"?><a>x</a>'),
    ("decl_bogus_encoding", '<?xml version="1.0" encoding="bogus"?><a>x</a>'),
    ("decl_encoding_empty", '<?xml version="1.0" encoding=""?><a/>'),
    ("decl_encoding_digit", '<?xml version="1.0" encoding="1x"?><a/>'),
    ("decl_encoding_space", '<?xml version="1.0" encoding="x y"?><a/>'),
    ("decl_encoding_nonascii", '<?xml version="1.0" encoding="\xe4"?><a/>'),
    ("decl_version_11", '<?xml version="1.1"?><a>\x85\N{LINE SEPARATOR}</a>'),
    ("decl_version_20", '<?xml version="2.0"?><a/>'),
    ("decl_version_empty", '<?xml version=""?><a/>'),
    ("decl_version_letters", '<?xml version="abc_-."?><a/>'),
    ("decl_version_space", '<?xml version="1.0 "?><a/>'),
    ("decl_version_nonascii", '<?xml version="1\xe4"?><a/>'),
    ("decl_single_quotes", "<?xml version='1.0' encoding='UTF-8'?><a/>"),
    ("decl_spaces_around_eq", '<?xml version = "1.0" ?><a/>'),
    ("decl_newlines", '<?xml\r\n version="1.0"\r\n\tencoding="x"\n?>\r\n<a/>'),
    ("decl_standalone_yes", '<?xml version="1.0" standalone="yes"?><a/>'),
    ("decl_standalone_no", '<?xml version="1.0" encoding="utf-8" standalone="no" ?><a/>'),
    ("decl_standalone_maybe", '<?xml version="1.0" standalone="maybe"?><a/>'),
    ("decl_wrong_order", '<?xml version="1.0" standalone="no" encoding="u"?><a/>'),
    ("decl_no_version", '<?xml encoding="u"?><a/>'),
    ("decl_no_space", '<?xml version="1.0"encoding="u"?><a/>'),
    ("decl_unknown_attr", '<?xml version="1.0" foo="x"?><a/>'),
    ("decl_empty", "<?xml?><a/>"),
    ("decl_space_only", "<?xml ?><a/>"),
    ("decl_unclosed", '<?xml version="1.0" ?  ><a/>'),
    ("decl_double_question", '<?xml version="1.0"??><a/>'),
    ("decl_question_text", '<?xml version="1.0"?>?><a/>'),
    ("decl_twice", '<?xml version="1.0"?><?xml version="1.0"?><a/>'),
    ("decl_after_newline", '\n<?xml version="1.0"?><a/>'),
    ("decl_after_comment", '<!-- c --><?xml version="1.0"?><a/>'),
    ("decl_after_root", '<a/><?xml version="1.0"?>'),
    ("decl_in_element", '<a><?xml version="1.0"?></a>'),
    ("decl_uppercase", '<?XML version="1.0"?><a/>'),
    ("decl_only", '<?xml version="1.0"?>'),
    ("decl_only_newline", '<?xml version="1.0"?>\n'),
    ("decl_then_comment", '<?xml version="1.0"?><!-- c -->\n<a/>'),
    ("decl_at_end_of_input", "<?xml"),
]

BOMS: list[tuple[str, str]] = [
    ("bom_once", BOM + "<a>x</a>"),
    ("bom_twice", BOM + BOM + "<a>x</a>"),
    ("bom_in_text", "<a>" + BOM + "</a>"),
    ("bom_in_attribute", '<a b="' + BOM + '"/>'),
    ("bom_after_root", "<a/>" + BOM),
    ("bom_after_space", " " + BOM + "<a/>"),
    ("bom_then_decl", BOM + '<?xml version="1.0"?><a/>'),
    ("bom_then_space_decl", BOM + ' <?xml version="1.0"?><a/>'),
    ("bom_only", BOM),
]

DOCUMENT_LEVEL: list[tuple[str, str]] = [
    ("empty", ""),
    ("spaces", "   "),
    ("newlines", "\n\r\n\t"),
    ("only_comment", "<!-- c -->"),
    ("only_pi", "<?pi x?>"),
    ("text_only", "text only"),
    ("two_roots", "<a/><b/>"),
    ("after_text", "<a/>x"),
    ("after_whitespace", "<a/> \r\n\t"),
    ("after_comment", "<a/><!-- c -->\n"),
    ("after_pi", "<a/><?pi?>"),
    ("after_cdata", "<a/><![CDATA[]]>"),
    ("after_charref", "<a/>&#32;"),
    ("after_entity", "<a/>&amp;"),
    ("before_text", "x<a/>"),
    ("before_charref", "&#32;<a/>"),
    ("before_cdata", "<![CDATA[x]]><a/>"),
    ("before_comment_pi", "<!-- c --><?pi x?>\n<a/>"),
    ("formfeed_before_root", "\x0c<a/>"),
    ("unclosed", "<a>"),
    ("mismatched", "<a><b></a>"),
    ("close_only", "</a>"),
    ("empty_tag", "<>"),
    ("empty_close", "<a></>"),
    ("lt_space", "< a/>"),
    ("self_close_space", "<a/ >"),
    ("end_tag_space", "<a></a >"),
    ("end_tag_newline", "<a></a\n>"),
    ("tab_before_slash", "<a\t/>"),
    ("markup_declaration_in_content", "<a><!ELEMENT x ANY></a>"),
    ("conditional_section", "<a><![INCLUDE[x]]></a>"),
]

NAMESPACES: list[tuple[str, str]] = [
    ("ns_default", '<a xmlns="u"><b/><c xmlns="v"><d/></c></a>'),
    ("ns_prefixed_attr", '<a xmlns:p="u" p:x="1" y="2"><p:b/></a>'),
    ("ns_declared_after_use", '<p:a p:x="1" xmlns:p="u"/>'),
    ("ns_unbound_element", "<p:a/>"),
    ("ns_unbound_attr", '<a p:x="1"/>'),
    ("ns_out_of_scope", '<a><p:b xmlns:p="u"/><p:c/></a>'),
    ("ns_xml_attr", '<a xml:lang="de" xml:space="preserve"/>'),
    ("ns_xml_element", "<xml:a/>"),
    ("ns_xml_redeclared", '<a xmlns:xml="http://www.w3.org/XML/1998/namespace" xml:lang="en"/>'),
    ("ns_xml_rebound", '<a xmlns:xml="x"/>'),
    ("ns_xml_bound_to_xmlns_uri", '<a xmlns:xml="http://www.w3.org/2000/xmlns/"/>'),
    ("ns_xmlns_declared", '<a xmlns:xmlns="x"/>'),
    ("ns_xmlns_element", "<xmlns:a/>"),
    ("ns_undeclare_prefix", '<a xmlns:p=""/>'),
    ("ns_undeclare_default", '<a xmlns=""/>'),
    ("ns_undeclare_default_child", '<a xmlns="u"><b xmlns=""><c/></b></a>'),
    ("ns_default_xml_uri", '<a xmlns="http://www.w3.org/XML/1998/namespace"/>'),
    ("ns_default_xmlns_uri", '<a xmlns="http://www.w3.org/2000/xmlns/"/>'),
    ("ns_prefix_xmlns_uri", '<a xmlns:p="http://www.w3.org/2000/xmlns/"/>'),
    ("ns_prefix_xml_uri", '<a xmlns:p="http://www.w3.org/XML/1998/namespace"/>'),
    ("ns_uri_close_brace", '<a xmlns:p="x}y"/>'),
    ("ns_default_close_brace", '<a xmlns="x}y"/>'),
    ("ns_uri_close_brace_charref", '<a xmlns:p="&#125;"/>'),
    ("ns_uri_open_brace", '<a xmlns:p="{" p:b="1"/>'),
    ("ns_uri_spaces", '<a xmlns:p=" u " p:b="1"/>'),
    ("ns_uri_tab_charref", '<a xmlns:p="u&#9;"><p:b/></a>'),
    ("ns_uri_newline", '<a xmlns:p="u\n"><p:b/></a>'),
    ("ns_uri_entities", '<a xmlns:p="a&amp;b&lt;c"><p:b/></a>'),
    ("ns_uri_nonascii", '<a xmlns="urn:\xe4\N{EURO SIGN}\U0001f600"/>'),
    ("ns_redeclare_nested", '<a xmlns:p="u"><p:b xmlns:p="v"/><p:c/></a>'),
    ("ns_duplicate_expanded", '<a xmlns:p="u" xmlns:q="u" p:b="1" q:b="2"/>'),
    ("ns_same_local_two_uris", '<a xmlns:p="u" xmlns:q="v" p:b="1" q:b="2" b="3"/>'),
    ("ns_attr_not_in_default", '<a xmlns="u" b="1"/>'),
    ("ns_attr_named_xmlns", '<a xmlns:p="u" p:xmlns="x"/>'),
    ("ns_attr_xmlns_prefix_lookalike", '<a xmlnsx="1" xmlns_y="2"/>'),
    ("ns_prefix_xmlfoo", '<xmlfoo:a xmlns:xmlfoo="u"/>'),
    ("ns_prefix_uppercase_xml", '<XML:a/>'),
    ("ns_two_colons", '<a:b:c xmlns:a="u"/>'),
    ("ns_leading_colon", "<:a/>"),
    ("ns_trailing_colon", '<a: xmlns:a="u"/>'),
    ("ns_digit_local", '<a:1 xmlns:a="u"/>'),
    ("ns_attr_trailing_colon", '<a b:="1"/>'),
    ("ns_attr_leading_colon", '<a :b="1"/>'),
    ("ns_xmlns_colon_empty", '<a xmlns:="u"/>'),
    ("ns_end_tag_unprefixed", '<a:b xmlns:a="u"></b>'),
    ("ns_end_tag_prefixed", '<a:b xmlns:a="u"></a:b>'),
    ("ns_duplicate_raw_xmlns", '<a xmlns:p="u" xmlns:p="v"/>'),
    ("ns_default_twice", '<a xmlns="u" xmlns="v"/>'),
    ("ns_deep_inherit", '<a xmlns:p="u" xmlns="d"><b><p:c><e p:f="1"/></p:c></b></a>'),
]

TEXT_AND_TAIL: list[tuple[str, str]] = [
    ("text_none", "<a/>"),
    ("text_none_open_close", "<a></a>"),
    ("text_whitespace", "<a>  \n  </a>"),
    ("tail_whitespace", "<a>  <b/>  </a>"),
    ("tail_text", "<a><b>t</b>u<c/>v</a>"),
    ("text_and_tails", "<a>x<b>y</b>z<c>w</c><d/>q</a>"),
    ("comment_joins_text", "<a>x<!--c-->y<?pi z?>w<b/>t<!--c-->u</a>"),
    ("comment_only_content", "<a><!-- c --></a>"),
    ("pi_only_content", "<a><?p x?></a>"),
    ("comment_between_children", "<a><b/><!-- c --><c/></a>"),
    ("nested_tails", "<a><b><c/>1</b>2</a>"),
    ("cdata", "<a><![CDATA[<x>&amp;]]>y</a>"),
    ("cdata_empty", "<a><![CDATA[]]></a>"),
    ("cdata_empty_then_text", "<a><![CDATA[]]>x</a>"),
    ("cdata_crlf", "<a><![CDATA[x\r\ny\rz]]></a>"),
    ("cdata_brackets", "<a><![CDATA[]]]]></a>"),
    ("cdata_split", "<a>x<![CDATA[y]]>z<![CDATA[w]]></a>"),
    ("cdata_tail", "<a><b/><![CDATA[t]]></a>"),
    ("cdata_unclosed", "<a><![CDATA[x</a>"),
    ("text_crlf", "<a>\r\nx\ry\n</a>"),
    ("text_cr_cr_lf", "<a>\r\r\n\n\r</a>"),
    ("tail_crlf", "<a><b/>\r\n</a>"),
    ("text_charref_cr", "<a>x&#13;y&#13;&#10;z</a>"),
    ("text_nel_ls_kept", "<a>\x85x\N{LINE SEPARATOR}y\N{PARAGRAPH SEPARATOR}</a>"),
    ("text_tab", "<a>\tx\t</a>"),
    ("text_astral", "<a>\U0001f600\U00010000\U0010ffff</a>"),
    ("text_noncharacters", "<a>\N{EURO SIGN}\U0000fdd0\U0001fffe</a>"),
    ("text_del", "<a>\x7f\x80\x9f</a>"),
    ("deep", "".join(f"<n{i}>" for i in range(120)) + "x" + "".join(f"</n{i}>" for i in reversed(range(120)))),
    ("wide", "<a>" + "".join(f"<i n='{i}'>{i}</i>\n" for i in range(60)) + "</a>"),
]

ENTITIES: list[tuple[str, str]] = [
    ("predefined_text", "<a>&lt;&gt;&amp;&quot;&apos;</a>"),
    ("predefined_attr", "<a b='&lt;&gt;&amp;&quot;&apos;'/>"),
    ("charref_dec", "<a>&#65;&#228;&#8364;</a>"),
    ("charref_hex", "<a>&#x41;&#x0041;&#xe4;&#x20AC;&#x4a;</a>"),
    ("charref_uppercase_x", "<a>&#X41;</a>"),
    ("charref_astral", "<a>&#x1F600;&#128512;</a>"),
    ("charref_max", "<a>&#x10FFFF;</a>"),
    ("charref_zero", "<a>&#0;</a>"),
    ("charref_one", "<a>&#1;</a>"),
    ("charref_surrogate", "<a>&#xD800;</a>"),
    ("charref_too_big", "<a>&#x110000;</a>"),
    ("charref_fffe", "<a>&#xFFFE;</a>"),
    ("charref_empty", "<a>&#;</a>"),
    ("charref_hex_empty", "<a>&#x;</a>"),
    ("charref_tab_lf", "<a>&#9;&#10;</a>"),
    ("entity_undefined", "<a>&foo;</a>"),
    ("entity_undefined_attr", '<a b="&foo;"/>'),
    ("entity_unterminated", "<a>&amp</a>"),
    ("entity_empty", "<a>&;</a>"),
    ("entity_colon", "<a>&a:b;</a>"),
    ("entity_case", "<a>&AMP;</a>"),
    ("amp_bare", "<a>a & b</a>"),
    ("lt_in_attr", '<a b="<"/>'),
    ("gt_in_text", "<a>></a>"),
    ("gt_in_attr", '<a b=">"/>'),
    ("cdata_end_in_text", "<a>]]></a>"),
    ("cdata_end_after_bracket", "<a>]]]></a>"),
    ("cdata_end_escaped", "<a>]]&gt;</a>"),
    ("brackets_in_text", "<a>]]</a>"),
    ("bracket_gt", "<a>]></a>"),
    ("cdata_end_in_attr", '<a b="]]>"/>'),
]

ATTRIBUTES: list[tuple[str, str]] = [
    ("attr_order", '<a z="1" a="2" m="3" b="4"/>'),
    ("attr_duplicate", '<a b="1" b="2"/>'),
    ("attr_single_quotes", "<a b='1'/>"),
    ("attr_other_quote_inside", "<a b='say \"x\"' c=\"it's\"/>"),
    ("attr_no_space", '<a b="1"c="2"/>'),
    ("attr_unquoted", "<a b=1/>"),
    ("attr_no_value", "<a b/>"),
    ("attr_spaces_around_eq", '<a b = "1"\n c\t=\t"2"/>'),
    ("attr_newline_separated", '<a\nb="1"\r\nc="2"/>'),
    ("attr_empty_value", '<a b=""/>'),
    ("attr_normalised", '<a b="\t\n\r x\r\ny"/>'),
    ("attr_charrefs_kept", '<a b="&#9;&#10;&#13;&#32;"/>'),
    ("attr_astral", '<a b="\U0001f600"/>'),
    ("attr_nel_ls", '<a b="\x85\N{LINE SEPARATOR}"/>'),
    ("attr_many", "<a " + " ".join(f'k{i}="{i}"' for i in range(40)) + "/>"),
    ("attr_on_close_tag", '<a></a b="1">'),
]

CHARACTERS: list[tuple[str, str]] = [
    ("char_nul", "<a>\x00</a>"),
    ("char_01", "<a>\x01</a>"),
    ("char_08", "<a>\x08</a>"),
    ("char_formfeed", "<a>\x0c</a>"),
    ("char_1f", "<a>\x1f</a>"),
    ("char_fffe", "<a>\N{EURO SIGN}\U0000fffe</a>"),
    ("char_ffff", "<a>\U0000ffff</a>"),
    ("char_attr_01", '<a b="\x01"/>'),
    ("char_comment_01", "<a><!--\x01--></a>"),
    ("char_pi_01", "<a><?p \x01?></a>"),
    ("char_cdata_01", "<a><![CDATA[\x01]]></a>"),
    ("char_after_root_nul", "<a/>\x00"),
]

NAMES: list[tuple[str, str]] = [
    ("name_latin1", "<\xe4\xf6/>"),
    ("name_digits_inner", "<a1.b-c_d/>"),
    ("name_underscore", "<_a/>"),
    ("name_digit_start", "<1a/>"),
    ("name_hyphen_start", "<-a/>"),
    ("name_dot_start", "<.a/>"),
    ("name_middle_dot_start", "<\N{MIDDLE DOT}a/>"),
    ("name_middle_dot_inner", "<a\N{MIDDLE DOT}b/>"),
    ("name_ij_ligature", "<\N{LATIN CAPITAL LIGATURE IJ}/>"),
    ("name_ij_ligature_inner", "<a\N{LATIN SMALL LIGATURE IJ}/>"),
    ("name_cjk", "<\U00004e00\U00009fa5/>"),
    ("name_cjk_extension_a", "<\U00003400/>"),
    ("name_yijing", "<a\N{HEXAGRAM FOR THE CREATIVE HEAVEN}/>"),
    ("name_hangul", "<\U0000ac00\U0000d7a3/>"),
    ("name_hangul_end", "<\U0000d7a4/>"),
    ("name_astral", "<\U00010000/>"),
    ("name_astral_inner", "<a\U0001d400/>"),
    ("name_combining_inner", "<a\N{COMBINING GRAVE ACCENT}/>"),
    ("name_combining_start", "<\N{COMBINING GRAVE ACCENT}a/>"),
    ("name_fullwidth", "<\U0000ff21\U0000ff10/>"),
    ("name_greek_tonos", "<\N{GREEK CAPITAL LETTER ALPHA WITH TONOS}\N{GREEK ANO TELEIA}/>"),
    ("name_ideographic_comma", "<a\N{IDEOGRAPHIC COMMA}/>"),
    ("name_superscript_zero", "<\N{SUPERSCRIPT ZERO}/>"),
    ("name_zwnj_inner", "<a\N{ZERO WIDTH NON-JOINER}/>"),
    ("name_thai", "<\N{THAI CHARACTER KO KAI}\N{THAI CHARACTER MAIYAMOK}/>"),
    ("name_attr_astral", '<a \U00010000="1"/>'),
    ("name_attr_ij", '<a b\N{LATIN SMALL LIGATURE IJ}="1"/>'),
    ("name_prefix_nonascii", '<\xe4:b xmlns:\xe4="u" \xe4:c="1"/>'),
]

COMMENTS_AND_PIS: list[tuple[str, str]] = [
    ("comment_double_dash", "<a><!-- a -- b --></a>"),
    ("comment_dash_before_end", "<a><!-- a ---></a>"),
    ("comment_three_dashes", "<a><!---></a>"),
    ("comment_empty", "<a><!----></a>"),
    ("comment_single_dashes", "<a><!-- - a-b - --></a>"),
    ("comment_markup_inside", "<a><!-- <b/> &foo; <![CDATA[ --></a>"),
    ("comment_unclosed", "<a><!-- x</a>"),
    ("pi_target_colon", "<a><?p:q x?></a>"),
    ("pi_no_body", "<a><?p?></a>"),
    ("pi_question_in_body", "<a><?p x??></a>"),
    ("pi_question_after_target", "<a><?p?x?></a>"),
    ("pi_question_after_target_prolog", '<?xm?xml  version="1.0"\r\n encoding="x"?><?pi x?><b\n/><?pi?>'),
    ("pi_space_then_question", "<a><?p ?x?></a>"),
    ("pi_xml_mixed_case", "<a><?XmL x?></a>"),
    ("pi_xmlx_target", "<a><?xmlx?></a>"),
    ("pi_xml_stylesheet", '<?xml-stylesheet href="x"?><a/>'),
    ("pi_nonascii_target", "<a><?p\xe4 x?></a>"),
    ("pi_astral_target", "<a><?p\U00010000 x?></a>"),
    ("pi_ij_target", "<a><?\N{LATIN CAPITAL LIGATURE IJ} x?></a>"),
    ("pi_empty_target", "<a><? x?></a>"),
    ("pi_unclosed", "<a><?p x</a>"),
    ("pi_body_markup", "<a><?p <b/> &foo; ?></a>"),
]

XML_DOCS: list[tuple[str, str]] = (ABAPGIT_SHAPES + DECLARATIONS + BOMS + DOCUMENT_LEVEL + NAMESPACES
                                   + TEXT_AND_TAIL + ENTITIES + ATTRIBUTES + CHARACTERS + NAMES
                                   + COMMENTS_AND_PIS)


def fugr(functions: str, *, frame: bool = True) -> str:
    inner = "   <AREAT>Demo group</AREAT>\n   <FUNCTIONS>" + functions + "</FUNCTIONS>"
    return abapgit("LCL_OBJECT_FUGR", inner) if frame else "<FUNCTIONS>" + functions + "</FUNCTIONS>"


FUGR_DOCS: list[tuple[str, str]] = [
    ("demo_bom_crlf", abapgit("LCL_OBJECT_FUGR", FUGR_INNER, bom=True, newline="\r\n")),
    ("all_blocks", fugr("<item><FUNCNAME>z_all</FUNCNAME><IMPORT><RSIMP><PARAMETER>iv_a</PARAMETER><TYP>i"
                        "</TYP><DEFAULT>1</DEFAULT><OPTIONAL>X</OPTIONAL></RSIMP></IMPORT><CHANGING><RSCHA>"
                        "<PARAMETER>cv_b</PARAMETER><TYP>string</TYP></RSCHA></CHANGING><EXPORT><RSEXP>"
                        "<PARAMETER>ev_c</PARAMETER></RSEXP></EXPORT><TABLES><RSTBL><PARAMETER>t_d"
                        "</PARAMETER><TYP>ZTAB</TYP><OPTIONAL>X</OPTIONAL></RSTBL></TABLES><EXCEPTION><RSEXC>"
                        "<EXCEPTION>not_found</EXCEPTION></RSEXC><RSEXC><EXCEPTION>Failed</EXCEPTION></RSEXC>"
                        "</EXCEPTION></item>")),
    ("two_functions_duplicate", fugr("<item><FUNCNAME>Z_DUP</FUNCNAME><IMPORT><RSIMP><PARAMETER>A</PARAMETER>"
                                     "</RSIMP></IMPORT></item><item><FUNCNAME>Z_OTHER</FUNCNAME></item>"
                                     "<item><FUNCNAME>z_dup</FUNCNAME><EXPORT><RSEXP><PARAMETER>B</PARAMETER>"
                                     "</RSEXP></EXPORT></item>")),
    ("nested_items", fugr("<item><FUNCNAME>Z_OUTER</FUNCNAME><IMPORT><item><PARAMETER>p1</PARAMETER>"
                          "<FUNCNAME>Z_INNER</FUNCNAME></item></IMPORT></item>")),
    ("root_is_item", "<item><FUNCNAME>Z_ROOT</FUNCNAME><EXCEPTION><RSEXC/></EXCEPTION><item>"
                     "<FUNCNAME>Z_CHILD</FUNCNAME></item></item>"),
    ("missing_and_empty", fugr("<item><SHORT_TEXT>no name</SHORT_TEXT></item><item><FUNCNAME/></item>"
                               "<item><FUNCNAME></FUNCNAME></item><item><FUNCNAME> </FUNCNAME><IMPORT/>"
                               "<EXPORT></EXPORT><EXCEPTION/></item>")),
    ("empty_row_fields", fugr("<item><FUNCNAME>Z_EMPTY</FUNCNAME><IMPORT><RSIMP><PARAMETER/><TYP/><OPTIONAL/>"
                              "<DEFAULT/></RSIMP><RSIMP/></IMPORT><EXCEPTION><RSEXC><EXCEPTION/></RSEXC>"
                              "<RSEXC/></EXCEPTION></item>")),
    ("optional_variants", fugr("<item><FUNCNAME>Z_OPT</FUNCNAME><IMPORT><RSIMP><PARAMETER>A</PARAMETER>"
                               "<OPTIONAL>x</OPTIONAL></RSIMP><RSIMP><PARAMETER>B</PARAMETER><OPTIONAL> X"
                               "</OPTIONAL></RSIMP><RSIMP><PARAMETER>C</PARAMETER><OPTIONAL>X</OPTIONAL>"
                               "<OPTIONAL></OPTIONAL></RSIMP></IMPORT></item>")),
    ("mixed_row_tags", fugr("<item><FUNCNAME>Z_MIX</FUNCNAME><IMPORT>text<RSIMP><PARAMETER>A</PARAMETER>"
                            "</RSIMP><!-- c --><OTHER><PARAMETER>B</PARAMETER></OTHER><RSEXP/></IMPORT>"
                            "</item>")),
    ("whitespace_values", fugr("<item><FUNCNAME>\n Z_WS \n</FUNCNAME><IMPORT><RSIMP><PARAMETER> iv_x "
                               "</PARAMETER><TYP>\tTYPE\t</TYP><DEFAULT>' '</DEFAULT></RSIMP></IMPORT></item>")),
    ("unicode_names", fugr("<item><FUNCNAME>z_gr\xf6\xdfe</FUNCNAME><IMPORT><RSIMP><PARAMETER>iv_stra\xdfe"
                           "</PARAMETER><TYP>\N{LATIN SMALL LIGATURE FI}</TYP></RSIMP></IMPORT><EXCEPTION><RSEXC>"
                           "<EXCEPTION>\N{LATIN SMALL LETTER DOTLESS I}\N{LATIN SMALL LETTER LONG S}</EXCEPTION>"
                           "</RSEXC></EXCEPTION></item>")),
    ("namespaced_item", '<p:FUNCTIONS xmlns:p="u"><p:item><FUNCNAME>Z_NS</FUNCNAME></p:item>'
                        "<item><p:FUNCNAME>Z_NS2</p:FUNCNAME></item></p:FUNCTIONS>"),
    ("duplicate_blocks", fugr("<item><FUNCNAME>Z_TWICE</FUNCNAME><IMPORT><RSIMP><PARAMETER>FIRST</PARAMETER>"
                              "</RSIMP></IMPORT><IMPORT><RSIMP><PARAMETER>SECOND</PARAMETER></RSIMP></IMPORT>"
                              "<EXCEPTION><RSEXC><EXCEPTION>E1</EXCEPTION></RSEXC></EXCEPTION><EXCEPTION>"
                              "<RSEXC><EXCEPTION>E2</EXCEPTION></RSEXC></EXCEPTION></item>")),
    ("no_functions", abapgit("LCL_OBJECT_FUGR", "   <AREAT>Empty</AREAT>")),
    ("bare_functions", fugr("<item><FUNCNAME>Z_BARE</FUNCNAME></item>", frame=False)),
    ("malformed", fugr("<item><FUNCNAME>Z_BAD</FUNCNAME>")[:-30]),
    ("malformed_entity", fugr("<item><FUNCNAME>Z_&bad;</FUNCNAME></item>")),
    ("empty_document", ""),
]
