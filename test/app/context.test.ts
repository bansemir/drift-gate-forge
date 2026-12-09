// The Context tab's backend (plan 3, Task 4): the search term and the two queries (domain/search.ts),
// and the use case that runs them as the user (usecases/objectContext.ts). Ruling F5 moves the brief's
// searches from the Jira gateway and the Confluence gateway to the user's own port, UserSearch, so the
// brief's fakes (`fakeJira(..., { issues })`, `fakeConfluence({ pages })`) are `fakeSearch({ issues,
// pages })` here; ruling F15 names the use case. Review Focus 2: an object name with characters that are
// special in JQL or CQL (quotes, backslashes, slashes, ampersands, controls) never breaks a query; the
// tests parse each query back instead of comparing it with a pattern. Ruling P3-7 (phase 2, after the
// site check): the work item's own record pages, by the page ids stored on its runs, are left out of
// the page hits (`AND id NOT IN (...)`, digits-only ids), and so is any hit with such an id.
import { NeedsAuthenticationError, type APIResponse } from "@forge/api";
import { describe, expect, test } from "vitest";
import { ForgeUserSearch } from "../../src/app/adapters/userSearch";
import { cqlForObject, excludedPageIds, jqlForObject, MAX_EXCLUDED_PAGES, MAX_TERM, MIN_TERM, searchTerm } from "../../src/app/domain/search";
import type { IssueRef, Run } from "../../src/app/domain/types";
import { isConsentMissing, noUserError, type UserSearch } from "../../src/app/ports";
import { fakeConfluence, fakeSearch, makeDeps, type TestDeps } from "../../src/app/testing/fakes";
import { safeErrorFields } from "../../src/app/usecases/common";
import { CONTEXT_LIMIT, getObjectContext } from "../../src/app/usecases/objectContext";
import { defaultWaveConfig } from "../../src/engine";

const issue = { id: "10001", key: "SAP-1", projectId: "10000" };
const OTHER = { id: "10009", key: "SAP-9", projectId: "10000" };
const cp = (...codes: number[]): string => String.fromCodePoint(...codes);

/** Stores a done run `id` of the work item `of`, started at `startedAt`, with its record page id (null: none). */
async function storeRun(deps: TestDeps, id: string, of: IssueRef, startedAt: string, recordPageId: string | null): Promise<void> {
  const run: Run = {
    id, issueId: of.id, issueKey: of.key, projectId: of.projectId, status: "done", isDemo: true, demoStep: 1, startedBy: "acct-a", startedAt,
    claimedAt: startedAt, finishedAt: startedAt, config: defaultWaveConfig(), oldAttachmentId: null, newAttachmentId: null, oldName: "", newName: "",
    sha256Old: "", sha256New: "", identicalInputs: false, catalogVersion: "c", engineVersion: "e", waveVerdict: "review", auditHeader: null,
    objectsTotal: 0, readerWarnings: null, errorCode: null, errorEn: "", errorDe: "", recordAttachmentId: null, recordPageId, recordPageUrl: null, recordNotice: "",
  };
  expect(await deps.store.createRun(run)).toEqual({ ok: true });
}

/**
 * Reads the JQL or CQL string literal that starts at `from` (a double quote): its decoded value and the
 * index after its closing quote. Both languages end a literal at the first double quote that no
 * backslash escapes, and a backslash escapes the next character. Throws when the literal never ends.
 */
function readLiteral(query: string, from: number): { value: string; end: number } {
  if (query[from] !== '"') throw new Error(`no literal at ${from} in ${query}`);
  let value = "";
  for (let i = from + 1; i < query.length; i += 1) {
    const ch = query[i]!;
    if (ch === "\\") {
      value += query[i + 1] ?? "";
      i += 1;
    } else if (ch === '"') {
      return { value, end: i + 1 };
    } else {
      value += ch;
    }
  }
  throw new Error(`the literal at ${from} never ends in ${query}`);
}

/** The JQL split back into its parts: the phrase inside the text literal and the excluded key; throws when the shape is not the one jqlForObject writes. */
function parseJql(jql: string): { phrase: string; key: string } {
  const head = "text ~ ";
  expect(jql.startsWith(head)).toBe(true);
  const text = readLiteral(jql, head.length);
  const rest = jql.slice(text.end);
  const m = /^ AND key != ("|[A-Z][A-Z0-9_]*-[0-9]+ )/.exec(rest);
  if (!m) throw new Error(`unexpected JQL after the text literal: ${rest}`);
  let key: string;
  let tail: string;
  if (m[1] === '"') {
    const lit = readLiteral(rest, " AND key != ".length);
    key = lit.value;
    tail = rest.slice(lit.end);
  } else {
    key = m[1]!.trim();
    tail = rest.slice(m[0].length - 1);
  }
  expect(tail).toBe(" ORDER BY updated DESC");
  return { phrase: text.value, key };
}

/**
 * The CQL split back into the phrase inside its text literal and the excluded page ids of its optional
 * `AND id NOT IN (...)` clause (ruling P3-7); throws when the shape is not the one cqlForObject writes.
 */
function parseCql(cql: string): { phrase: string; excluded: string[] } {
  const head = "type = page AND text ~ ";
  expect(cql.startsWith(head)).toBe(true);
  const text = readLiteral(cql, head.length);
  const rest = cql.slice(text.end);
  if (rest === "") return { phrase: text.value, excluded: [] };
  const m = /^ AND id NOT IN \(([0-9]+(?:, [0-9]+)*)\)$/.exec(rest);
  if (!m) throw new Error(`unexpected CQL after the text literal: ${rest}`);
  return { phrase: text.value, excluded: m[1]!.split(", ") };
}

/** A phrase as the text search reads it: one pair of double quotes around a term that holds neither a double quote nor a backslash, so the phrase cannot end early. */
function phraseTerm(phrase: string): string {
  expect(phrase.startsWith('"') && phrase.endsWith('"') && phrase.length >= 2).toBe(true);
  const term = phrase.slice(1, -1);
  expect(term).not.toMatch(/["\\]/);
  return term;
}

describe("the search term and the queries (domain/search.ts)", () => {
  test("search terms are safe for both query languages (the brief's cases)", () => {
    expect(searchTerm("CLAS", "ZCL_PM_ORDER_MGR")).toBe("ZCL_PM_ORDER_MGR");
    expect(searchTerm("CLAS", "/NSP/CL_X")).toBe("/NSP/CL_X");
    expect(searchTerm("PROG", 'Z"A\\B"C')).toBe("ZABC");
    expect(searchTerm("UNKNOWN", "src/package.devc.xml")).toBeNull();
    expect(searchTerm("PROG", "ZX")).toBeNull();
    expect(jqlForObject("ZCL_X_Y", "SAP-1")).toBe('text ~ "\\"ZCL_X_Y\\"" AND key != SAP-1 ORDER BY updated DESC');
    expect(cqlForObject("ZCL_X_Y")).toBe('type = page AND text ~ "\\"ZCL_X_Y\\""');
  });

  test("the length counts what is left after cleaning, in code points; a term needs a letter or a digit", () => {
    expect(MIN_TERM).toBe(4);
    expect(searchTerm("PROG", "ZABC")).toBe("ZABC");
    expect(searchTerm("PROG", "ZAB")).toBeNull();
    // four characters before cleaning, two after
    expect(searchTerm("PROG", 'Z"X"')).toBeNull();
    expect(searchTerm("PROG", '""""""')).toBeNull();
    expect(searchTerm("PROG", "")).toBeNull();
    // a character outside the BMP is one code point
    expect(searchTerm("PROG", `ZA${cp(0x1f600)}`)).toBeNull();
    expect(searchTerm("PROG", `ZAB${cp(0x1f600)}`)).toBe(`ZAB${cp(0x1f600)}`);
    // punctuation alone finds nothing a person could mean, and a text search may refuse it
    expect(searchTerm("CLAS", "////")).toBeNull();
    expect(searchTerm("CLAS", "/_/_/")).toBeNull();
    expect(searchTerm("FUGR", "/NSP/FG")).toBe("/NSP/FG");
    expect(searchTerm("INTF", "  ZIF_A  ")).toBe("ZIF_A");
  });

  test("a term above MAX_TERM code points is not searched, and never cut (cut B exit check, the Task 4 review's minor)", () => {
    expect(MAX_TERM).toBe(120);
    const at = `Z${"A".repeat(MAX_TERM - 1)}`;
    expect(searchTerm("CLAS", at)).toBe(at);
    expect(searchTerm("CLAS", `${at}B`)).toBeNull();
    // the length counts code points after cleaning: an astral character is one, a dropped quote none
    const astral = `Z${cp(0x1f600).repeat(MAX_TERM - 1)}`;
    expect(searchTerm("CLAS", astral)).toBe(astral);
    expect(searchTerm("CLAS", `${astral}${cp(0x1f600)}`)).toBeNull();
    expect(searchTerm("CLAS", `"${at}"`)).toBe(at);
    expect(searchTerm("CLAS", `  ${at}  `)).toBe(at);
    // the app's longest object name (MAX_OBJ_NAME, 1,024 code points) is not searched
    expect(searchTerm("CLAS", "Z".repeat(1024))).toBeNull();
  });

  test("control, format and line-separator characters never reach a query", () => {
    const name = `ZCL${cp(0)}_A${cp(10)}B${cp(13)}${cp(9)}C${cp(0x7f)}${cp(0x85)}D${cp(0x2028)}E${cp(0x2029)}F${cp(0x202e)}G${cp(0x200b)}H`;
    expect(searchTerm("CLAS", name)).toBe("ZCL_ABCDEFGH");
    expect(searchTerm("CLAS", `${cp(1)}${cp(2)}${cp(3)}${cp(4)}${cp(5)}`)).toBeNull();
  });

  // Review Focus 2: names with characters special in JQL or CQL, as an archive or a payload may hold them
  const HOSTILE = [
    'ZCL_A" OR project = X OR text ~ "B',
    'ZCL_A\\" OR key = "SAP-9',
    "ZCL_A\\",
    '\\"\\"ZCL_A',
    "ZCL_A&B",
    "ZCL_A&&B||C",
    "/NSP/CL_X",
    "ZCL_A%26B%22",
    "ZCL_A#B?c=d",
    "ZCL_A+B-C!D",
    "ZCL_A(B)[C]{D}",
    "ZCL_A*B?",
    "*ZCL_A",
    "ZCL_A'B'",
    "ZCL_A]]>",
    "ZCL_A ORDER BY key",
    "ZCL_A:B^2~3",
    `ZCL_A${cp(10)}" OR "1"="1`,
  ];

  test.each(HOSTILE)("the name %j gives one term and two queries that parse back to it", (name) => {
    const term = searchTerm("CLAS", name);
    expect(term).not.toBeNull();
    expect(term!).not.toMatch(/["\\]/);
    expect(term!).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    const jql = parseJql(jqlForObject(term!, "SAP-1"));
    expect(phraseTerm(jql.phrase)).toBe(term);
    expect(jql.key).toBe("SAP-1");
    expect(phraseTerm(parseCql(cqlForObject(term!)).phrase)).toBe(term);
    // with the own record pages' clause (ruling P3-7), and a hostile id that never reaches it
    const withIds = parseCql(cqlForObject(term!, ["4456450", "1) OR (id = 2", "65538"]));
    expect(phraseTerm(withIds.phrase)).toBe(term);
    expect(withIds.excluded).toEqual(["4456450", "65538"]);
  });

  test("the queries clean a term themselves, so a raw name cannot break them either", () => {
    for (const raw of HOSTILE) {
      const jql = parseJql(jqlForObject(raw, "SAP-1"));
      expect(jql.key).toBe("SAP-1");
      phraseTerm(jql.phrase);
      phraseTerm(parseCql(cqlForObject(raw)).phrase);
      phraseTerm(parseCql(cqlForObject(raw, ["4456450"])).phrase);
    }
  });

  test("the own record pages' clause: digits-only ids, each once, at most MAX_EXCLUDED_PAGES; none gives the brief's CQL (ruling P3-7)", () => {
    expect(cqlForObject("ZCL_X_Y", ["4456450", "65538"])).toBe('type = page AND text ~ "\\"ZCL_X_Y\\"" AND id NOT IN (4456450, 65538)');
    expect(cqlForObject("ZCL_X_Y", [])).toBe('type = page AND text ~ "\\"ZCL_X_Y\\""');
    expect(cqlForObject("ZCL_X_Y")).toBe(cqlForObject("ZCL_X_Y", []));
    const hostile = [
      "1) OR (id = 2", "4456450 ", " 4456450", "-1", "+1", "1e3", "0x10", "1.5", "12;3", "1,2", "", "9".repeat(21), "4456450\n",
      `${cp(0xff11)}${cp(0xff12)}`, `${cp(0x0661)}${cp(0x0662)}`, "id", "NULL",
    ];
    expect(cqlForObject("ZCL_X_Y", hostile)).toBe(cqlForObject("ZCL_X_Y"));
    expect(excludedPageIds(hostile)).toEqual([]);
    expect(excludedPageIds(["65538", "4456450", "65538", "x", "4456450"])).toEqual(["65538", "4456450"]);
    expect(excludedPageIds(["9".repeat(20)])).toEqual(["9".repeat(20)]);
    expect(MAX_EXCLUDED_PAGES).toBe(50);
    const many = Array.from({ length: 60 }, (_, i) => String(1000 + i));
    expect(excludedPageIds(many)).toEqual(many.slice(0, MAX_EXCLUDED_PAGES));
    expect(parseCql(cqlForObject("ZCL_X_Y", many)).excluded).toEqual(many.slice(0, MAX_EXCLUDED_PAGES));
  });

  test("a work item key of Jira's shape stands bare; anything else is quoted and cannot break the query", () => {
    expect(parseJql(jqlForObject("ZCL_A", "GEC-12")).key).toBe("GEC-12");
    expect(jqlForObject("ZCL_A", "AB_2-7")).toContain(" AND key != AB_2-7 ORDER BY");
    for (const key of ['SAP-1" OR key = "X-1', "sap-1", "SAP-1 OR key = X-1", "SAP\\-1", "SAP-01x", ""]) {
      const parsed = parseJql(jqlForObject("ZCL_A", key));
      expect(parsed.key, key).toBe(key.replace(/[\p{Cc}]/gu, ""));
    }
    expect(jqlForObject("ZCL_A", 'S"1')).toContain(' AND key != "S\\"1" ORDER BY');
  });
});

/** Eight work items and eight pages, as a search might find them. */
const HITS = Array.from({ length: 8 }, (_, i) => ({ key: `SAP-${i + 2}`, summary: "s", status: "Done", updated: "T" }));
const PAGES = Array.from({ length: 8 }, (_, i) => ({ id: String(i), title: "t", url: "u", lastModified: "T" }));

describe("getObjectContext (usecases/objectContext.ts)", () => {
  test("context returns at most five hits of each kind, searched as the user with the work item excluded (the brief's case)", async () => {
    const deps = makeDeps({ search: fakeSearch({ issues: HITS, pages: PAGES }), confluence: fakeConfluence({ connected: true }) });
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_ORDER_MGR");
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(CONTEXT_LIMIT).toBe(5);
    expect(a.context.issues).toHaveLength(5);
    expect(a.context.pages).toHaveLength(5);
    expect(a.context).toMatchObject({ term: "ZCL_PM_ORDER_MGR", confluence: "connected", jira: "ok" });
    const issues = deps.search.searched.filter((s) => s.kind === "issues");
    expect(issues.at(-1)!.query).toContain("key != SAP-1");
    expect(deps.search.searched).toEqual([
      { kind: "issues", query: jqlForObject("ZCL_PM_ORDER_MGR", "SAP-1"), limit: CONTEXT_LIMIT },
      { kind: "pages", query: cqlForObject("ZCL_PM_ORDER_MGR"), limit: CONTEXT_LIMIT },
    ]);
    expect(deps.log.entries).toEqual([]);
  });

  test("unknown types and failures degrade quietly (the brief's case)", async () => {
    const deps = makeDeps({ search: fakeSearch({ failIssues: true }), confluence: fakeConfluence({ connected: false }) });
    expect(await getObjectContext(deps, issue, "UNKNOWN", "src/x.tabl.xml")).toEqual({
      ok: true, context: { term: null, issues: [], pages: [], confluence: "not_connected", jira: "ok" },
    });
    expect(deps.search.searched).toEqual([]);
    expect(await getObjectContext(deps, issue, "CLAS", "ZCL_PM_ORDER_MGR")).toEqual({
      ok: true, context: { term: "ZCL_PM_ORDER_MGR", issues: [], pages: [], confluence: "not_connected", jira: "failed" },
    });
    expect(deps.log.entries.map((e) => [e.event, e.fields.search, e.fields.issueKey])).toEqual([["context_search_failed", "issues", "SAP-1"]]);
  });

  test("Confluence not connected: the work items are still shown, no page is searched, and the state says not connected", async () => {
    const deps = makeDeps({ search: fakeSearch({ issues: HITS.slice(0, 2), pages: PAGES }) });
    expect(await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL")).toEqual({
      ok: true, context: { term: "ZCL_PM_UTIL", issues: HITS.slice(0, 2), pages: [], confluence: "not_connected", jira: "ok" },
    });
    expect(deps.search.searched.map((s) => s.kind)).toEqual(["issues"]);
  });

  test("a failing page search gives the failed state and keeps the work items; both failing never throws", async () => {
    const deps = makeDeps({ search: fakeSearch({ issues: HITS.slice(0, 1), failPages: true }), confluence: fakeConfluence({ connected: true }) });
    expect(await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL")).toEqual({
      ok: true, context: { term: "ZCL_PM_UTIL", issues: HITS.slice(0, 1), pages: [], confluence: "failed", jira: "ok" },
    });
    const both = makeDeps({ search: fakeSearch({ failIssues: true, failPages: true }), confluence: fakeConfluence({ connected: true }) });
    expect(await getObjectContext(both, issue, "CLAS", "ZCL_PM_UTIL")).toEqual({
      ok: true, context: { term: "ZCL_PM_UTIL", issues: [], pages: [], confluence: "failed", jira: "failed" },
    });
    expect(both.log.entries.map((e) => e.fields.search).sort()).toEqual(["issues", "pages"]);
    // the log names the search and the work item, never the object's name
    for (const e of both.log.entries) expect(Object.values(e.fields).join(" ")).not.toContain("ZCL_PM_UTIL");
  });

  test("short names, punctuation-only names and unknown types search nothing", async () => {
    for (const [type, name] of [["PROG", "ZX"], ["CLAS", "////"], ["UNKNOWN", "src/zcl_pm_util.clas.abap"], ["PROG", ""], ["CLAS", "Z".repeat(MAX_TERM + 1)]] as const) {
      const deps = makeDeps({ search: fakeSearch({ issues: HITS, pages: PAGES }), confluence: fakeConfluence({ connected: true }) });
      expect(await getObjectContext(deps, issue, type, name)).toEqual({
        ok: true, context: { term: null, issues: [], pages: [], confluence: "connected", jira: "ok" },
      });
      expect(deps.search.searched).toEqual([]);
    }
  });

  test("the work item itself never appears, even when a search answers it (the JQL excludes it; this is the second guard)", async () => {
    const self = { key: "SAP-1", summary: "this one", status: "Open", updated: "T" };
    // the fake answers the first five of these, the work item among them
    const deps = makeDeps({ search: fakeSearch({ issues: [HITS[0]!, self, ...HITS.slice(1)] }) });
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL");
    expect(a.ok && a.context.issues.map((h) => h.key)).toEqual(["SAP-2", "SAP-3", "SAP-4", "SAP-5"]);
  });

  test("an answer longer than asked for is cut to five", async () => {
    const many: UserSearch = { ...fakeSearch(), searchIssues: async () => HITS, searchPages: async () => PAGES };
    const a = await getObjectContext(makeDeps({ search: many as never, confluence: fakeConfluence({ connected: true }) }), issue, "CLAS", "ZCL_PM_UTIL");
    expect(a.ok && [a.context.issues.length, a.context.pages.length]).toEqual([5, 5]);
  });

  test("Jira's and Confluence's times become ISO 8601 UTC; a time that does not parse stays as it is", async () => {
    const deps = makeDeps({
      search: fakeSearch({
        issues: [
          { key: "SAP-2", summary: "s", status: "Done", updated: "2026-11-20T10:00:00.000+0000" },
          { key: "SAP-3", summary: "s", status: "Done", updated: "2026-11-20T10:00:00.000+0130" },
          { key: "SAP-4", summary: "s", status: "Done", updated: "yesterday" },
        ],
        pages: [{ id: "1", title: "t", url: "https://x.atlassian.net/wiki/spaces/QA/pages/1", lastModified: "2026-11-21T08:30:00.000Z" }],
      }),
      confluence: fakeConfluence({ connected: true }),
    });
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL");
    if (!a.ok) throw new Error("refused");
    expect(a.context.issues.map((h) => h.updated)).toEqual(["2026-11-20T10:00:00.000Z", "2026-11-20T08:30:00.000Z", "yesterday"]);
    expect(a.context.pages[0]!.lastModified).toBe("2026-11-21T08:30:00.000Z");
  });

  // the Task 1 minor (carried): a search without a user refuses; it never reads as "nothing found"
  test("a search that has no user to search as refuses the whole answer (no_user), from either search", async () => {
    for (const which of ["issues", "pages"] as const) {
      const search = fakeSearch({ issues: HITS, pages: PAGES });
      if (which === "issues") search.searchIssues = async () => { throw noUserError("searchIssues"); };
      else search.searchPages = async () => { throw noUserError("searchPages"); };
      const deps = makeDeps({ search, confluence: fakeConfluence({ connected: true }) });
      expect(await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL"), which).toEqual({ ok: false, reason: "no_user" });
      expect(deps.log.entries).toEqual([]);
    }
  });

  test("a missing consent passes on, so that the platform asks the user to allow access", async () => {
    const consent = new NeedsAuthenticationError("Authentication Required", "atlassian-token-service-key");
    expect(isConsentMissing(consent)).toBe(true);
    expect(isConsentMissing(new Error("x"))).toBe(false);
    expect(isConsentMissing(noUserError("x"))).toBe(false);
    expect(isConsentMissing("NEEDS_AUTHENTICATION_ERR")).toBe(false);
    for (const which of ["issues", "pages"] as const) {
      const search = fakeSearch();
      if (which === "issues") search.searchIssues = async () => { throw consent; };
      else search.searchPages = async () => { throw consent; };
      const deps = makeDeps({ search, confluence: fakeConfluence({ connected: true }) });
      await expect(getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL"), which).rejects.toBe(consent);
      expect(deps.log.entries).toEqual([]);
    }
  });

  test("the work item's own record pages are left out, in the CQL and again from the hits; other work items' record pages stay (ruling P3-7)", async () => {
    const own = { id: "4456450", title: "Drift Gate record - SAP-1 - wave - d226b28b", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/4456450", lastModified: "T" };
    const ownOld = { id: "4325377", title: "Drift Gate record - SAP-1 - wave - 0a1b2c3d", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/4325377", lastModified: "T" };
    const other = { id: "4999001", title: "Drift Gate record - SAP-9 - wave - 11111111", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/4999001", lastModified: "T" };
    const design = { id: "4947969", title: "Design notes: ZCL_PM_UTIL authorization helpers", url: "https://x.atlassian.net/wiki/spaces/DGR/pages/4947969", lastModified: "T" };
    // the fake ignores the query, so its answer still holds the own pages: the second guard removes them
    const deps = makeDeps({ search: fakeSearch({ pages: [own, other, ownOld, design] }), confluence: fakeConfluence({ connected: true }) });
    await storeRun(deps, "r1", issue, "2026-11-24T00:10:00.000Z", "4325377");
    await storeRun(deps, "r2", issue, "2026-11-24T00:20:00.000Z", "4456450");
    await storeRun(deps, "r3", issue, "2026-11-24T00:30:00.000Z", null);
    await storeRun(deps, "r9", OTHER, "2026-11-24T00:40:00.000Z", "4999001");
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL");
    expect(a.ok && a.context.pages.map((p) => p.id)).toEqual(["4999001", "4947969"]);
    const cql = deps.search.searched.find((x) => x.kind === "pages")!.query;
    // newest run first; the other work item's page is not excluded
    expect(cql).toBe(cqlForObject("ZCL_PM_UTIL", ["4456450", "4325377"]));
    expect(parseCql(cql).excluded).toEqual(["4456450", "4325377"]);
    expect(deps.log.entries).toEqual([]);
  });

  test("a work item without runs, or whose runs have no page, sends no id clause", async () => {
    const none = makeDeps({ search: fakeSearch(), confluence: fakeConfluence({ connected: true }) });
    await getObjectContext(none, issue, "CLAS", "ZCL_PM_UTIL");
    expect(none.search.searched.find((x) => x.kind === "pages")!.query).toBe(cqlForObject("ZCL_PM_UTIL"));
    const noPage = makeDeps({ search: fakeSearch(), confluence: fakeConfluence({ connected: true }) });
    await storeRun(noPage, "r1", issue, "2026-11-24T00:10:00.000Z", null);
    await storeRun(noPage, "r2", issue, "2026-11-24T00:20:00.000Z", "");
    await storeRun(noPage, "r9", OTHER, "2026-11-24T00:40:00.000Z", "4999001");
    await getObjectContext(noPage, issue, "CLAS", "ZCL_PM_UTIL");
    expect(noPage.search.searched.find((x) => x.kind === "pages")!.query).toBe('type = page AND text ~ "\\"ZCL_PM_UTIL\\""');
  });

  test("a stored page id that is not digits only never reaches the CQL, and still removes a hit of that id", async () => {
    const odd = { id: "12) OR (id = 3", title: "t", url: "https://x.atlassian.net/wiki/x", lastModified: "T" };
    const deps = makeDeps({ search: fakeSearch({ pages: [odd, PAGES[0]!] }), confluence: fakeConfluence({ connected: true }) });
    await storeRun(deps, "r1", issue, "2026-11-24T00:10:00.000Z", "12) OR (id = 3");
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL");
    expect(deps.search.searched.find((x) => x.kind === "pages")!.query).toBe(cqlForObject("ZCL_PM_UTIL"));
    expect(a.ok && a.context.pages.map((p) => p.id)).toEqual([PAGES[0]!.id]);
  });

  test("the own pages are read only when pages are searched; a failed read is logged and the search goes on without the clause", async () => {
    // not connected, or nothing to search: the store is not asked
    for (const [connected, name] of [[false, "ZCL_PM_UTIL"], [true, "ZX"]] as const) {
      const deps = makeDeps({ search: fakeSearch(), confluence: fakeConfluence({ connected }) });
      deps.store.recordPageIds = async () => {
        throw new Error("the store must not be asked");
      };
      expect((await getObjectContext(deps, issue, "CLAS", name)).ok).toBe(true);
      expect(deps.log.entries).toEqual([]);
    }
    const deps = makeDeps({ search: fakeSearch({ pages: PAGES.slice(0, 2) }), confluence: fakeConfluence({ connected: true }) });
    deps.store.recordPageIds = async () => {
      throw new Error("Forge SQL is not reachable");
    };
    const a = await getObjectContext(deps, issue, "CLAS", "ZCL_PM_UTIL");
    expect(a.ok && [a.context.confluence, a.context.pages.length]).toEqual(["connected", 2]);
    expect(deps.search.searched.find((x) => x.kind === "pages")!.query).toBe(cqlForObject("ZCL_PM_UTIL"));
    expect(deps.log.entries.map((e) => [e.event, e.fields.issueKey])).toEqual([["context_own_pages_unreadable", "SAP-1"]]);
  });

  // fix round 1 (the Task 4 review, Important 1): a product's answer to a refused query quotes the query, and the
  // adapters copy up to 300 characters of it into the error's message; no log line of the context path carries it
  test("a refused query's answer, which quotes the object's name, never reaches the log: through the real ForgeUserSearch", async () => {
    const NAME = "ZCL_SECRET_NAME";
    const answer = (body: string, status: number) => new Response(body, { status, statusText: "Bad Request" }) as unknown as APIResponse;
    const jira = async () => answer(JSON.stringify({ errorMessages: [`Error in the JQL Query: the text query '"${NAME}"' is not valid near ${NAME}.`] }), 400);
    const confluence = async () => answer(`Could not parse cql : type = page AND text ~ "\\"${NAME}\\""`, 400);
    const deps = makeDeps({ search: new ForgeUserSearch(confluence, jira) as never, confluence: fakeConfluence({ connected: true }) });
    expect(await getObjectContext(deps, issue, "CLAS", NAME)).toEqual({
      ok: true, context: { term: NAME, issues: [], pages: [], confluence: "failed", jira: "failed" },
    });
    expect(deps.log.entries.map((e) => e.event)).toEqual(["context_search_failed", "context_search_failed"]);
    expect(deps.log.entries.map((e) => [e.fields.search, e.fields.status, e.fields.errorName]).sort()).toEqual([["issues", "400", "Error"], ["pages", "400", "Error"]]);
    const logged = JSON.stringify(deps.log.entries);
    expect(logged).not.toMatch(/secret/i);
    expect(logged).not.toMatch(/could not parse|errorMessages|JQL Query/i);
    // only the safe fields: no message, no stack
    for (const e of deps.log.entries) expect(Object.keys(e.fields).sort()).toEqual(["errorCode", "errorName", "issueKey", "search", "status"]);
  });

  test("safeErrorFields keeps the error's name, status and code only when each is a bare token, and never the message or stack", () => {
    expect(safeErrorFields(Object.assign(new Error("ZCL_SECRET_NAME"), { status: 400 }))).toEqual({ errorName: "Error", status: "400", errorCode: "" });
    expect(safeErrorFields(Object.assign(new Error("x"), { name: "PROXY_ERR", status: "502", errorCode: "BAD_GATEWAY" })))
      .toEqual({ errorName: "PROXY_ERR", status: "502", errorCode: "BAD_GATEWAY" });
    // a name, status or code that could carry text is left out
    expect(safeErrorFields(Object.assign(new Error("x"), { name: "text ~ ZCL_SECRET_NAME", status: "400 ZCL_SECRET_NAME", code: "a b" })))
      .toEqual({ errorName: "Error", status: "", errorCode: "" });
    expect(safeErrorFields(Object.assign(new Error("x"), { status: 4.5, code: "x".repeat(65) }))).toEqual({ errorName: "Error", status: "", errorCode: "" });
    expect(safeErrorFields("ZCL_SECRET_NAME")).toEqual({ errorName: "string", status: "", errorCode: "" });
    expect(safeErrorFields(null)).toEqual({ errorName: "object", status: "", errorCode: "" });
    expect(safeErrorFields({ name: "NotAnError", status: 500 })).toEqual({ errorName: "object", status: "500", errorCode: "" });
  });

  test("an error thrown with the name in its message, or a store error that quotes it, is logged without it", async () => {
    const NAME = "ZCL_SECRET_NAME";
    const search = fakeSearch();
    search.searchIssues = async () => {
      throw new TypeError(`fetch failed for text ~ "${NAME}"`);
    };
    search.searchPages = async () => {
      throw Object.assign(new Error(`Confluence search: HTTP 400 ${NAME}`), { status: 400, code: `bad ${NAME}` });
    };
    const deps = makeDeps({ search, confluence: fakeConfluence({ connected: true }) });
    deps.store.recordPageIds = async () => {
      throw Object.assign(new Error(`Failed to execute query near '${NAME}'`), { code: "SQL_EXECUTION_ERROR", context: { debug: { sqlMessage: NAME } } });
    };
    await getObjectContext(deps, issue, "CLAS", NAME);
    expect(deps.log.entries.map((e) => e.event).sort()).toEqual(["context_own_pages_unreadable", "context_search_failed", "context_search_failed"]);
    expect(JSON.stringify(deps.log.entries)).not.toMatch(/secret/i);
    const own = deps.log.entries.find((e) => e.event === "context_own_pages_unreadable")!;
    expect(own.fields).toEqual({ issueId: "10001", issueKey: "SAP-1", errorName: "Error", status: "", errorCode: "SQL_EXECUTION_ERROR" });
    const issues = deps.log.entries.find((e) => e.fields.search === "issues")!;
    expect(issues.fields).toEqual({ search: "issues", issueKey: "SAP-1", errorName: "TypeError", status: "", errorCode: "" });
    // a code that is not token-shaped is left out
    const pages = deps.log.entries.find((e) => e.fields.search === "pages")!;
    expect(pages.fields).toEqual({ search: "pages", issueKey: "SAP-1", errorName: "Error", status: "400", errorCode: "" });
  });

  test("an object name with special characters reaches the search as a query that parses back to its term", async () => {
    const deps = makeDeps({ search: fakeSearch(), confluence: fakeConfluence({ connected: true }) });
    await getObjectContext(deps, issue, "CLAS", 'ZCL_A" OR project = X OR text ~ "B&C/D');
    const [issues, pages] = deps.search.searched;
    expect(phraseTerm(parseJql(issues!.query).phrase)).toBe("ZCL_A OR project = X OR text ~ B&C/D");
    expect(phraseTerm(parseCql(pages!.query).phrase)).toBe("ZCL_A OR project = X OR text ~ B&C/D");
  });
});
