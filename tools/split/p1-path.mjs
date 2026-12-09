#!/usr/bin/env node
/* Unit P1: backend/wasm/path.ts (6,083 lines, almost all of it class
 * PathBuilder, the port of scr_path.c's posix and win32 path functions
 * over WasmGC strings) is split into parts under backend/wasm/pathb/, the
 * partial-class pattern of the Assembler, DynBuilder and InspectBuilder
 * splits (assembler/install-part.ts). One step (lib/method-move-unit.mjs
 * with PathBuilder's host and `init`, its first unit):
 *   - the ASCII code-point consts the methods compare against move
 *     verbatim to pathb/chars.ts (`init.shared`: a part cannot import a
 *     value from path.ts, which imports the parts);
 *   - the methods move into parts; `private` comes off what stays; the
 *     parts are installed after the class and listed in
 *     wasm-install-part.test.ts, with the check that a real PathBuilder has
 *     no field hiding a part method.
 * Then path.ts leaves eslint.config.mjs's SIZE_PENDING, and AGENTS.md and
 * wasm-install-part.test.ts's header list PathBuilder with the other split
 * classes.
 *
 * What stays in path.ts: its header (the design of the port), PathDeps,
 * the fields, the constructor, the string-type accessors (strRef, strType,
 * str), the build cache (cached), the cwd snapshot (its global, the
 * snapshot and its invalidation), the host-OS dispatch (hostHelper) and
 * PathHostMember, and the installPart calls.
 *
 * Two methods are each one build over shared locals, which a pure move
 * cannot cut: w32NormalizeRaw (win32 normalize's core;
 * pathb/win32-normalize-raw.ts) and win32Resolve (pathb/win32-resolve.ts).
 * A file over eslint.config.mjs's ceiling goes on SIZE_PENDING with that
 * reason.
 *
 * Run from the repo root, on a fresh checkout of the base:
 *   node tools/split/p1-path.mjs
 * On a tree where it has already run it does nothing. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WASM } from "./lib/assembler-parts.mjs";
import { replacedOnce, runMethodMoveUnit } from "./lib/method-move-unit.mjs";
import { PARTS, REPOINTS } from "./p1-path-parts.mjs";

const TAG = "p1";
const HOST = {
  src: join(WASM, "path.ts"),
  out: join(WASM, "pathb"),
  className: "PathBuilder",
  listStart: "  const pathParts: [string, object][] = [\n",
};

const TEST_BLOCK = `describe("the PathBuilder's parts", () => {
  const pathParts: [string, object][] = [
  ];

  test("the parts listed here are exactly the parts path.ts installs", () => {
    const listed = pathParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(PathBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on PathBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of pathParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(PathBuilder.prototype, key);
        expect(d?.value, \`\${name}.\${key}\`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, \`\${name}.\${key}\`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a PathBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof PathBuilder>[0];
    const deps = {} as ConstructorParameters<typeof PathBuilder>[1];
    const pb = new PathBuilder(mb, deps);
    const names = installedPartMethods(PathBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(pb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(pb, "fns")).toBe(true);
    expect(Object.hasOwn(pb, "cwdGlobal")).toBe(true);
  });
});
`;

const INIT = {
  installComment: "/* PathBuilder's methods that live in part files (pathb/, assembler/install-part.ts). */",
  testImports: ['import { PathBuilder } from "../src/backend/wasm/path.js";'],
  testBlock: TEST_BLOCK,
  shared: {
    module: "chars",
    header: "The ASCII code points PathBuilder's parts (pathb/) compare against.",
    names: [
      "CH_SLASH", "CH_BACKSLASH", "CH_DOT", "CH_COLON", "CH_QUESTION", "CH_A_UPPER", "CH_Z_UPPER", "CH_A_LOWER",
      "CH_Z_LOWER", "CH_CASE_DELTA",
    ],
  },
};

const OVERSIZE = {
  "win32-normalize-raw":
    "one 841-line method (w32NormalizeRaw: win32 normalize's core) whose body is one build over shared locals; not cut\n" +
    "  // by a pure move",
  "win32-resolve": "one 722-line method (win32Resolve) whose body is one build over shared locals; not cut by a pure move",
};

runMethodMoveUnit({ tag: TAG, host: HOST, init: INIT, parts: PARTS, repoints: REPOINTS, oversize: OVERSIZE });

// The bookkeeping that follows the move: each edit applies once, and a
// re-run (already applied) finds it done.
const edits = [
  ["eslint.config.mjs", '  "backend/wasm/path.ts",\n', "", '  "backend/wasm/pathb/win32-resolve.ts",\n'],
  [
    "AGENTS.md",
    "`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`) and\n" +
      "`NetBuilder` (`backend/wasm/net.ts`, parts under `backend/wasm/netb/`)\n",
    "`InspectBuilder` (`backend/wasm/inspect.ts`, parts under `backend/wasm/inspb/`),\n" +
      "`NetBuilder` (`backend/wasm/net.ts`, parts under `backend/wasm/netb/`) and\n" +
      "`PathBuilder` (`backend/wasm/path.ts`, parts under `backend/wasm/pathb/`)\n",
  ],
  [
    "packages/compiler/test/wasm-install-part.test.ts",
    " * InspectBuilder (inspect.ts, parts under inspb/) and NetBuilder\n * (net.ts, parts under netb/). */",
    " * InspectBuilder (inspect.ts, parts under inspb/), NetBuilder\n * (net.ts, parts under netb/) and PathBuilder (path.ts, parts under\n * pathb/). */",
  ],
];
// Each edit keys on its own anchor: while the anchor is there the edit is
// pending, and is applied and checked to have landed. With the anchor gone
// the edit counts as done only if its result is there (for a deletion, the
// given marker that the move ran), so a base whose text moved fails loudly
// instead of skipping the edit. (A deletion's marker is never enough by
// itself: runMethodMoveUnit lists the oversize parts in SIZE_PENDING before
// these edits run, so the marker is present on a first run too.)
for (const [file, from, to, doneMarker] of edits) {
  const text = readFileSync(file, "utf8");
  if (text.includes(from)) {
    const next = replacedOnce(text, file, from, to, TAG);
    if (next.includes(from) || (to !== "" && !next.includes(to))) {
      throw new Error(`${TAG}: ${file}: edit did not land`);
    }
    writeFileSync(file, next);
    continue;
  }
  if (text.includes(to === "" ? doneMarker : to)) continue; // done
  throw new Error(`${TAG}: ${file}: anchor not found and edit not applied (has the base moved?)`);
}
