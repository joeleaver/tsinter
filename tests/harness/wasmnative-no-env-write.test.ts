/* The wasm-native runner never writes the process environment (GH #570;
 * SEMANTICS.md S113): fetch's lookup thread reads it inside getaddrinfo,
 * and a write from the main thread at the same moment is a data race that
 * no test run catches reliably (the read is inside libc, which TSan does
 * not see; tz-concurrent only shows it under Helgrind). So this reads the
 * runner's C source instead: no call that writes the environment or steers
 * the C library's zone state through it, and no assignment to `environ`. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

const dir = join(import.meta.dirname, "../../packages/runtime/src/wasmnative");

/** The source with comments, string literals and character literals
 * blanked (newlines kept, so line numbers hold). */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, " "));
}

const CALL = /\b(setenv|putenv|unsetenv|clearenv|tzset)\s*\(/g;
/* environ = ..., environ[i] = ..., *environ = ... (not ==) */
const ASSIGN = /(\*\s*)?\b(__)?environ\b\s*(\[[^\]]*\]\s*)?(=(?!=)|\+=|-=)/g;

/** Every environment write in a C source, as "line: text". */
function writes(src: string): string[] {
  const c = code(src);
  const out: string[] = [];
  for (const re of [CALL, ASSIGN]) {
    for (const m of c.matchAll(re)) {
      const line = c.slice(0, m.index).split("\n").length;
      out.push(`${line}: ${m[0].replace(/\s+/g, " ").trim()}`);
    }
  }
  return out;
}

describe("the wasm-native runner never writes the environment (GH #570)", () => {
  test("the scanner finds a planted write, and not one in a comment or a string", () => {
    expect(writes('int f(void) { return setenv("TZ", v, 1); }')).toEqual(["1: setenv("]);
    expect(writes("void g(void) {\n  tzset ();\n  putenv(s);\n}")).toEqual(["2: tzset (", "3: putenv("]);
    expect(writes("extern char **environ;\nvoid h(char **e) { environ = e; }")).toEqual(["2: environ ="]);
    expect(writes("void h(void) { environ[0] = 0; *environ = 0; __environ = 0; }")).toEqual(["1: environ[0] =", "1: *environ =", "1: __environ ="]);
    expect(writes("int k(void) { unsetenv(\"TZ\"); return clearenv(); }")).toEqual(["1: unsetenv(", "1: clearenv("]);
    expect(writes('/* setenv("TZ", v, 1); environ = e; */\n// tzset();\nconst char *s = "putenv(x)";\nchar c = \'=\';')).toEqual([]);
    expect(writes("int n(void) { return environ[0] == 0 || getenv(\"TZ\") != 0 || my_tzset_like(1); }")).toEqual([]);
  });

  const files = readdirSync(dir).filter((f) => f.endsWith(".c") || f.endsWith(".h")).sort();
  test("no runner source writes it", () => {
    expect(files).toContain("wn_tz.c");
    const found = files.flatMap((f) => writes(readFileSync(join(dir, f), "utf8")).map((w) => `${f}:${w}`));
    expect(found).toEqual([]);
  });
});
