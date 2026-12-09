#!/usr/bin/env node
/* Unit UW1: backend/wasm/url-whatwg.ts (2,917 lines, almost all of it
 * class UrlEngine, the WHATWG URL and URLSearchParams over WasmGC: Node's
 * ada parser and lib/internal/url.js) is split into parts under
 * backend/wasm/urlw/, the partial-class pattern of the Assembler and the
 * other builders (assembler/install-part.ts). Two steps, each refusing
 * before it writes:
 *
 *   1. url-whatwg.ts's top-level declarations other than the class move
 *      verbatim (lib/decls-to-modules.mjs): UrlEngineDeps to urlw/deps.ts,
 *      the scheme types, percent-encode sets and struct field indices to
 *      urlw/layout.ts, and the parser's states to urlw/states.ts. A part
 *      cannot import a value from url-whatwg.ts (url-whatwg.ts imports the
 *      parts: a cycle), so the consts the methods read must live elsewhere
 *      first.
 *   2. The methods, and the get-only accessors, move into parts
 *      (lib/method-move-unit.mjs with UrlEngine's host and `init`, its
 *      first unit): `private` comes off what stays, the parts are
 *      installed after the class and listed in wasm-install-part.test.ts,
 *      with the check that a real UrlEngine has no field hiding a part
 *      method.
 *
 * What stays in url-whatwg.ts: its header (the design of the URL port),
 * the fields (with their comments, the UTF-16 buffer's type cache under
 * its section header), the constructor, and the installPart calls.
 *
 * Comments elsewhere that name url-whatwg.ts for a moved method are
 * repointed to its new file (REPOINTS).
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/uw1-url-whatwg.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { declsToModules } from "./lib/decls-to-modules.mjs";
import { runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS } from "./uw1-url-whatwg-parts.mjs";

const TAG = "uw1";
const HOST = {
  src: join(WASM, "url-whatwg.ts"),
  out: join(WASM, "urlw"),
  className: "UrlEngine",
  listStart: "  const urlwParts: [string, object][] = [\n",
};

const DECLS = {
  deps: {
    header: "What url-whatwg.ts's UrlEngine needs from the module it builds into:\n * UrlEngineDeps.",
    names: ["UrlEngineDeps"],
  },
  layout: {
    header:
      "The WHATWG URL's layout: the eq heap type, ada's scheme types and\n" +
      " * default ports, the percent-encode sets (URL_PCT_SETS order), and the\n" +
      " * field indices of $url, $sp (URLSearchParams) and $ob (the byte\n" +
      " * buffer).",
    names: [
      "EQ_HEAP", "EQ_REF", "T_HTTP", "T_NOT_SPECIAL", "T_HTTPS", "T_WS", "T_FTP", "T_WSS", "T_FILE", "SCHEMES",
      "DEFAULT_PORTS", "SET_C0", "SET_SPECIAL_QUERY", "SET_QUERY", "SET_FRAGMENT", "SET_USERINFO", "SET_PATH",
      "U_SCHEME", "U_TYPE", "U_USER", "U_PASS", "U_HOST", "U_PORT", "U_PATH", "U_OPAQUE", "U_QUERY", "U_FRAG", "U_SP",
      "SP_LIST", "SP_N", "SP_URL", "OB_A", "OB_N",
    ],
  },
  states: {
    header: "The URL parser's states (ada::state).",
    names: [
      "ST_FILE", "ST_FILE_SLASH", "ST_FILE_HOST", "ST_SAS", "ST_SAIS", "ST_POA", "ST_AUTHORITY", "ST_HOST", "ST_PORT",
      "ST_PATH_START", "ST_PATH", "ST_OPAQUE", "ST_QUERY", "ST_NO_SCHEME", "ST_SROA", "ST_REL", "ST_REL_SLASH",
    ],
  },
};

const TEST_BLOCK = `describe("the UrlEngine's parts", () => {
  const urlwParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts url-whatwg.ts installs", () => {
    const listed = urlwParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(UrlEngine)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on UrlEngine.prototype, as installed, not enumerable", () => {
    for (const [name, part] of urlwParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as \`this\` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(UrlEngine.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, \`\${name}.\${key}\`).toBe(own.get);
          expect(d?.set, \`\${name}.\${key}\`).toBeUndefined();
        } else expect(d?.value, \`\${name}.\${key}\`).toBe(own?.value);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a UrlEngine instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof UrlEngine>[0];
    const deps = {} as ConstructorParameters<typeof UrlEngine>[1];
    const ue = new UrlEngine(mb, deps);
    const names = installedPartMethods(UrlEngine);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ue, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ue, "fns")).toBe(true);
    expect(Object.hasOwn(ue, "obT16_")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* UrlEngine's methods that live in part files (urlw/, assembler/install-part.ts). */",
  testImports: ['import { UrlEngine } from "../src/backend/wasm/url-whatwg.js";'],
  testBlock: TEST_BLOCK,
};

// The two steps; if the second refuses, the files the first wrote get
// their text back and the modules it created are removed.
const backup = new Map();
const created = [];
try {
  created.push(...declsToModules({ tag: TAG, host: HOST, modules: DECLS, backup }));
  runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, detachedDocs: [], repoints: REPOINTS });
} catch (err) {
  for (const [file, text] of backup) if (readFileSync(file, "utf8") !== text) writeFileSync(file, text);
  for (const file of created) rmSync(file);
  if (backup.size || created.length) console.error(`${TAG}: refused; the earlier steps' writes are undone`);
  throw err;
}

// Each bookkeeping edit has landed: its new text is in its file (or, for a
// removal, the old text is gone). Checked on every run, a no-op included,
// against each entry's own text, so a tree where some edit is missing fails
// here rather than passing as "already applied".
for (const [file, from, to] of REPOINTS) {
  const text = readFileSync(file, "utf8");
  const landed = to === "" ? !text.includes(from) : text.includes(to) && (to.includes(from) || !text.includes(from));
  if (!landed) throw new Error(`${TAG}: ${file}: the edit ${JSON.stringify((to || from).slice(0, 80))} has not landed`);
}
