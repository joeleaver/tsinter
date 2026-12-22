/* Refuses every vitest run on a machine that is marked as not for tests.
 *
 * The mark is a file, ~/.config/tsinter/no-local-tests. It exists on a shared
 * workstation whose owner wants the tests run on other hosts; CI, the test
 * hosts and other people's machines don't have it, so nothing changes there.
 * It covers filtered runs too: `vitest run -u <file>` reads <file> as -u's
 * value and runs the whole suite, and several agents running "just one file"
 * add up to the same load. The file's text is the refusal's advice.
 *
 * First in vitest.config.ts's globalSetup, so a refused run neither waits for
 * the suite lock nor builds OpenSSL. */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function markPath(home = homedir()) {
  return join(home, ".config", "tsinter", "no-local-tests");
}

/** The refusal's text when the machine is marked, else null. */
export function localTestRefusal(path = markPath()) {
  let advice;
  try {
    advice = readFileSync(path, "utf8").trim();
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
    throw e;
  }
  return `tsinter tests do not run on this machine (${path} exists).${advice === "" ? "" : `\n${advice}`}`;
}

/** vitest passes its project; the tests pass their own mark. */
export default function setup(_project, path = markPath()) {
  const refusal = localTestRefusal(path);
  if (refusal !== null) throw new Error(refusal);
}
