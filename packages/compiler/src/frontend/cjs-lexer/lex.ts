/* Node's CommonJS named-export DETECTABILITY test — the compile-time
 * answer to "which names can `import { x } from './cjs.js'` actually
 * link?". Node never executes a CJS module to build its ESM facade: it
 * lexes the source with its vendored CJS lexer (Node v24.15.0 vendors
 * deps/merve, the native `cjs_lexer` binding that replaced the
 * cjs-module-lexer wasm build; the detection patterns are FROZEN by
 * upstream policy) and only the names that lexer detects become named
 * exports. The checker sees the real export table, so it happily binds
 * names the lexer cannot see — `module.exports = { a: 7 }` type-checks a
 * named import of `a` that Node refuses at link time with a SyntaxError.
 * This module mirrors merve's detection so the compiler can answer
 * exactly what Node answers — for the program's own CJS files (program.ts
 * gates the ESM instantiate graph) AND for the --dynamic island's embedded
 * npm modules (npm.ts synthesizes each CJS facade from this lexer, so an
 * embedded named import fails exactly where Node's would).
 *
 * INPUT IS SOURCE TEXT. merve is a byte lexer; this port parses the text
 * with the 5.9.3 island parser and walks the AST, reading the raw source
 * wherever merve's byte quirks demand it. Only strings and name sets cross
 * this module's boundary — no AST object from either typescript world —
 * which is what lets both the 7.0.2-world program preflight and the
 * typescript5-world npm scan share the one implementation.
 *
 * The port is deliberately quirk-faithful — these all match probed Node
 * v24.15.0 behavior, not what a clean reimplementation would choose:
 *  - `module.exports = { ... }` props scan LEFT TO RIGHT and the scan
 *    STOPS at the first prop it cannot shape — names added before the
 *    stop are kept, everything after is invisible. `{ vis: v, lit: 7 }`
 *    exports `vis` only; `{ lit: 7, vis: v }` exports nothing.
 *  - A prop VALUE must start with an identifier-ish token (an identifier,
 *    keyword, `require(...)` call — anything whose first character is
 *    [A-Za-z_$] or non-ASCII). Literals (`7`, `"s"`, backticks, arrows'
 *    `(`) stop the scan WITHOUT adding the key.
 *  - After an accepted value the lexer consumes ONE identifier run and
 *    requires the very next CHARACTER to be `,` or `}` — `a: b, c: d`
 *    keeps both, `a: b , c: d` keeps only `a` (the space stops the scan),
 *    `a: o.x` / `a: f()` keep `a` and stop.
 *  - A `require('spec')` VALUE adds the key, records the spec as a
 *    REEXPORT, and stops the scan unconditionally — `{ a: require('x'),
 *    b: v }` exports `a` plus x's names, never `b`. Trailing tokens on the
 *    require (`.foo`, `()`, `|| y`) change nothing.
 *  - `get name() {...}` stops the scan cold (no add); `set name(v) {}`
 *    adds the literal name "set" and stops; `async name() {}` adds
 *    "async" and stops; a plain method `name() {}` adds `name` and stops.
 *  - `exports.NAME = ` / `module.exports.NAME = ` / the ['string'] forms
 *    match ANYWHERE in the file — nested functions, dead branches — with
 *    no scope analysis, and nothing ever removes a detected name.
 *  - `module.exports = require('./x')` records a REEXPORT whenever the
 *    require call is the LEADING token of the right-hand side — trailers
 *    (`.foo`, `()`, `|| {}`, `? a : b`) are ignored, but a leading `(`
 *    breaks the match (`(require('x'))` records nothing). Node resolves
 *    each reexport and unions the target's detected names when the target
 *    is itself CommonJS. Every `module.exports =` assignment CLEARS the
 *    pending reexport list first — including star-pattern reexports
 *    recorded earlier — so only reexports at or after the last assignment
 *    count, while detected export NAMES accumulate across everything.
 *  - `Object.defineProperty(exports, 'n', {...})` adds `n` for the exact
 *    descriptor shapes merve accepts: optional leading `enumerable: true`
 *    then `value:` (anything), or a getter whose whole body is `return
 *    IDENT` / `return IDENT.IDENT` / `return IDENT['str']` and which is
 *    the descriptor's last property. Unlike cjs-module-lexer 2.2.0, a
 *    NON-matching defineProperty of the same name elsewhere does NOT
 *    poison the valid one (probed: Node keeps the export).
 *  - The transpiler star-reexport patterns ARE detected (tsc/babel output
 *    all over npm depends on them):
 *      · `__export(require('x'))` / `__exportStar(require('x'), exports)`
 *        — callee is the bare identifier or any member chain ending in
 *        one of those two exact names, at TOP LEVEL (brace depth 0 — an
 *        unbraced `if (c) __exportStar(...)` still counts, a braced block
 *        does not), and the source bytes must read `NAME(require` with NO
 *        whitespace or comment between the name, the `(`, and `require`
 *        (probed: one space kills the match; spaces anywhere inside the
 *        require call are fine).
 *      · The Babel copy loop: a top-level `var/const/let ID =
 *        [_interopRequireWildcard(]require('x')[)]` (ID the FIRST
 *        declarator; `_interopRequireWildcard` bare and byte-adjacent to
 *        `(require` like the star form) linked by ID to a top-level
 *        `Object.keys(ID).forEach(function (KEY) {...})` whose body is
 *        byte-for-byte one of merve's copy shapes: the `if (KEY ===
 *        'default' || KEY === '__esModule') return;` filter (exact order,
 *        unbraced return) with optional hasOwnProperty / in-exports
 *        guards, or the single `if (KEY !== 'default' [&& !hasOwn]) copy`
 *        form; the copy either `EXPORTS[KEY] = ID[KEY]` or the
 *        enumerable-getter defineProperty. Named callbacks, arrow
 *        callbacks, braced returns, and reordered filters all miss.
 *        The reexport's clearing position is the LOOP's, not the var's.
 * NOT modeled: cjs-module-lexer 2.2.0's phantom "get" export for an
 * identifier-named getter in the table (`{ get a() {} }` exports nothing
 * in Node — but `get [k]() {}` / `get "a"() {}` DO export the word "get",
 * because the name token stops the lexer after it took `get` as a
 * shorthand key).
 *
 * This module holds the entry points (cjsLexedExportsOf,
 * cjsLexerVisibleNames) and the brace-depth walk. The byte and token
 * helpers live in tokens.ts, the `module.exports = { ... }` table and
 * defineProperty scans in named-exports.ts, and the transpiler
 * star-reexport patterns in star-reexports.ts. */
import ts from "typescript5";
import { scanTableLiteral, scanDefineProperty } from "./named-exports.js";
import { starExportSpecOf, starAssignOf, starLoopIdOf } from "./star-reexports.js";
import { isIdentTokenNode, leadingRequireOf, isExportsIdent, isModuleExports } from "./tokens.js";

export interface CjsLexedExports {
  /** Names Node's lexer detects in THIS file (no reexport resolution). */
  exports: Set<string>;
  /** Reexport specifiers surviving the last `module.exports =` clearing,
   * in source order: the assignment's own require forms plus every later
   * (or unclear-ed) star-pattern / Babel-loop match. */
  reexports: string[];
}

/* ── the walk ──────────────────────────────────────────────────────────── */

/** Node kinds whose CHILDREN sit behind a `{` (or `${`) — merve's
 * "top-level" for the star patterns is brace depth 0, so an unbraced
 * `if (c) __exportStar(...)` still counts while any block hides it. */
function opensBraces(n: ts.Node): boolean {
  switch (n.kind) {
    case ts.SyntaxKind.Block:
    case ts.SyntaxKind.ModuleBlock:
    case ts.SyntaxKind.CaseBlock:
    case ts.SyntaxKind.ObjectLiteralExpression:
    case ts.SyntaxKind.ObjectBindingPattern:
    case ts.SyntaxKind.ClassDeclaration:
    case ts.SyntaxKind.ClassExpression:
    case ts.SyntaxKind.EnumDeclaration:
    case ts.SyntaxKind.TemplateSpan:
      return true;
    default:
      return false;
  }
}

/** Preorder walk with an EXPLICIT stack (minified npm bundles nest deeply
 * enough to overflow recursive visits) carrying each node's brace depth. */
function walkWithBraceDepth(sf: ts.SourceFile, cb: (node: ts.Node, braceDepth: number) => void): void {
  const stack: [ts.Node, number][] = [[sf, 0]];
  const children: ts.Node[] = [];
  while (stack.length > 0) {
    const [n, depth] = stack.pop()!;
    cb(n, depth);
    const childDepth = depth + (opensBraces(n) ? 1 : 0);
    children.length = 0;
    ts.forEachChild(n, (c) => {
      children.push(c);
    });
    for (let i = children.length - 1; i >= 0; i--) stack.push([children[i]!, childDepth]);
  }
}

/** The single-file lex over SOURCE TEXT: every detection site, position-
 * blind like the real lexer for the assignment forms (nested functions and
 * dead branches count), brace-depth-0 for the star patterns. */
export function cjsLexedExportsOf(source: string, fileName = "module.cjs"): CjsLexedExports {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const exports = new Set<string>();
  /** Position-ordered reexport EVENTS: every `module.exports =` assignment
   * clears the pending list before contributing its own require forms;
   * star calls and Babel loops append at their own positions (a loop's
   * position is the LOOP's, not its var's — probed). */
  type ReexportEvent =
    | { pos: number; kind: "assign"; rhs: ts.Expression }
    | { pos: number; kind: "spec"; spec: string }
    | { pos: number; kind: "loop"; id1: string };
  const events: ReexportEvent[] = [];
  /** Star-assignment declarators by identifier — the Babel loop's linkage. */
  const starAssigns = new Map<string, string[]>();
  walkWithBraceDepth(sf, (n, braceDepth) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const lhs = n.left;
      if (
        ts.isPropertyAccessExpression(lhs) &&
        lhs.questionDotToken === undefined &&
        ts.isIdentifier(lhs.name) &&
        (isExportsIdent(lhs.expression) || isModuleExports(lhs.expression)) &&
        // the whole NAME must be one identifier run — a unicode escape
        // mid-name breaks merve's run before the `=`, so the pattern
        // never matches (probed: Node detects nothing)
        isIdentTokenNode(lhs.name, sf)
      ) {
        exports.add(lhs.name.text);
      } else if (
        ts.isElementAccessExpression(lhs) &&
        lhs.questionDotToken === undefined &&
        ts.isStringLiteral(lhs.argumentExpression) &&
        (isExportsIdent(lhs.expression) || isModuleExports(lhs.expression))
      ) {
        exports.add(lhs.argumentExpression.text);
      } else if (isModuleExports(lhs)) {
        events.push({ pos: n.getStart(sf), kind: "assign", rhs: n.right });
      }
    } else if (ts.isCallExpression(n)) {
      scanDefineProperty(n, sf, exports);
      if (braceDepth === 0) {
        const starSpec = starExportSpecOf(n, sf);
        if (starSpec !== null) events.push({ pos: n.getStart(sf), kind: "spec", spec: starSpec });
        const loopId = starLoopIdOf(n, sf);
        if (loopId !== null) events.push({ pos: n.getStart(sf), kind: "loop", id1: loopId });
      }
    } else if (ts.isVariableStatement(n) && braceDepth === 0) {
      const assign = starAssignOf(n, sf);
      if (assign !== null) {
        const specs = starAssigns.get(assign[0]);
        if (specs === undefined) starAssigns.set(assign[0], [assign[1]]);
        else specs.push(assign[1]);
      }
    }
  });
  events.sort((a, b) => a.pos - b.pos);
  let reexports: string[] = [];
  for (const ev of events) {
    if (ev.kind === "spec") {
      reexports.push(ev.spec);
    } else if (ev.kind === "loop") {
      for (const spec of starAssigns.get(ev.id1) ?? []) reexports.push(spec);
    } else {
      reexports = []; // every `module.exports =` clears — stars included (probed)
      const req = leadingRequireOf(ev.rhs, sf);
      if (req !== null) {
        reexports.push(req.spec);
      } else if (ts.isObjectLiteralExpression(ev.rhs)) {
        // A PARENTHESIZED literal never matches — merve needs the `{` right
        // after the `=` — so no unwrapping here (unlike the checker's view).
        scanTableLiteral(ev.rhs, sf, exports, reexports);
      }
    }
  }
  return { exports, reexports };
}

/** The full Node-visible named-export set of a CommonJS module: its own
 * lexed names plus, recursively, the names of every reexport target that
 * itself resolves to a CommonJS module (Node's cjsPreparseModuleExports —
 * ESM / JSON / builtin / unresolved targets contribute nothing). Generic
 * over the caller's module HANDLE so both typescript worlds can drive it
 * with their own file objects — only strings cross this boundary.
 * Cycle-safe. */
export function cjsLexerVisibleNames<H>(
  mod: H,
  sourceOf: (mod: H) => string,
  resolveCjsDep: (from: H, spec: string) => H | null,
  memo: Map<H, Set<string>> = new Map(),
): Set<string> {
  const hit = memo.get(mod);
  if (hit !== undefined) return hit;
  const { exports, reexports } = cjsLexedExportsOf(sourceOf(mod));
  memo.set(mod, exports); // set BEFORE recursing, like Node — cycles converge
  for (const spec of reexports) {
    const dep = resolveCjsDep(mod, spec);
    if (dep === null) continue;
    for (const name of cjsLexerVisibleNames(dep, sourceOf, resolveCjsDep, memo)) exports.add(name);
  }
  return exports;
}
