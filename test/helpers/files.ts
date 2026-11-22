import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Every file below `dir`, recursively, as paths joined onto `dir`. A directory whose joined path is
 * in `skip` is not entered. A missing `dir` (or a missing directory in `skip`) gives no files and no
 * error, so a walk may name directories that a later task creates; a test that must not pass on an
 * empty walk asserts what it expects to find.
 */
export function listFiles(dir: string, skip: readonly string[] = []): string[] {
  if (!existsSync(dir) || skip.includes(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? listFiles(p, skip) : [p];
  });
}
