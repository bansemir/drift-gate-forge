import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { unzipSync } from "fflate";

const text = (file: string) => readFileSync(file, "utf8");
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const thirdParty = text("THIRD_PARTY_LICENSES.md");

describe("licence", () => {
  test("LICENSE is the Apache License 2.0 as apache.org publishes it", () => {
    expect(sha256("LICENSE")).toBe("cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30");
  });

  test("the package file and its lock file name the same licence and keep the package unpublished", () => {
    const manifest = JSON.parse(text("package.json"));
    expect(manifest.license).toBe("Apache-2.0");
    expect(manifest.private).toBe(true);
    expect(JSON.parse(text("package-lock.json")).packages[""].license).toBe("Apache-2.0");
  });

  test("README and NOTICE name the same copyright holder", () => {
    const holder = text("NOTICE").match(/^Copyright 2026 .+$/m)?.[0];
    expect(holder).toBeDefined();
    expect(text("README.md")).toContain(`\n${holder}. This repository is licensed under the [Apache License, Version 2.0](LICENSE)`);
  });

  test.each([
    ["abapgit.txt", "00006635c99be9c8b21ac770bd1aedf3e171eb6fa9b6199097d092e71babab07"],
    ["cpython-3.12.13.txt", "3b2f81fe21d181c499c59a256c8e1968455d6689d269aa85373bfb6af41da3bf"],
    ["expat-2.7.4.txt", "31b15de82aa19a845156169a17a5488bf597e561b2c318d159ed583139b25e87"],
    ["zlib-1.2.12.txt", "418c900203e29c55c4586544a457c99eda75ac82da26e4def9cf756e4afed015"],
  ])("licenses/%s is unchanged and listed", (file, digest) => {
    expect(sha256(`licenses/${file}`)).toBe(digest);
    expect(thirdParty).toContain(`| [\`licenses/${file}\`](licenses/${file}) |`);
  });

  test("every text in licenses is one of the four, and every file named beside them exists", () => {
    expect(readdirSync("licenses").filter((name) => !name.startsWith(".")).sort()).toEqual([
      "abapgit.txt", "cpython-3.12.13.txt", "expat-2.7.4.txt", "zlib-1.2.12.txt",
    ]);
    const files = [...thirdParty.matchAll(/`((?:src|docs)\/[\w./-]+\.\w+)`/g)].map((match) => match[1]!);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(statSync(file, { throwIfNoEntry: false }), file).toBeDefined();
  });

  test.each(["old", "new"])("the %s real-code archive carries the abapGit licence kept here", (side) => {
    const members = unzipSync(new Uint8Array(readFileSync(`docs/samples/real-code-${side}.zip`)));
    const name = Object.keys(members).find((member) => /(^|\/)LICENSE$/.test(member));
    expect(name).toBeDefined();
    expect(Buffer.from(members[name!]!).toString()).toBe(text("licenses/abapgit.txt"));
  });
});
