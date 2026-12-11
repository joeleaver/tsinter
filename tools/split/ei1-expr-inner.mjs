// EI1: refactor exprs/expr-inner.ts (lowerExprInner, one ~2487-line function) into
// per-family lowerers in sibling files (exprs/expr-*.ts). lowerExprInner was a flat
// sequence of guarded arms; each run of consecutive arms is copied verbatim (de-indented
// only) into one lowerer, and the dispatcher calls those lowerers in the original order.
// How control flow is kept:
//  - a lowerer whose arms may all fall through returns `IrExpr | undefined`, ends
//    `return undefined;`, and the dispatcher returns its answer only when there is one
//    (every `return` in the moved arms returns an IrExpr, as lowerExprInner's did);
//  - the two arms too large for one lowerer, `ts.isIdentifier(expr)` (base lines
//    1243-1646) and `ts.isPropertyAccessExpression(expr)` (base 1897-2592), keep their
//    guard in the dispatcher (the guards are type predicates over `expr` itself, so the
//    narrowing reaches the lowerers through their parameter types); their bodies are cut
//    in two and three runs. The last run of each ends in a refusal that never returns
//    (L.rejectUnresolved / L.unsupported, both typed `never`), so its lowerer returns
//    `IrExpr` (no `return undefined;` is appended) and the dispatcher returns its call;
//  - the island-literal arm (base 499-1029) moves whole, with two pieces of it lifted
//    into their own functions in the same file: the guard's immediately-invoked arrow
//    (base 501-615, `(() => { ... })()`) becomes islandLiteralClaims(L, expr), called at
//    the same place in the same `&&` (evaluated once, as before; its body verbatim, its
//    `return`s already the arrow's), and the object-literal branch's body (base 618-946,
//    which always ends in `return { ... };`) becomes lowerIslandObjectLiteralForm, whose
//    call is returned;
//  - no local crosses a cut: the dispatcher-level locals are `loc` (const, passed as a
//    parameter where a lowerer reads it), `chainRecv` and `entry` (both stay in the
//    dispatcher); the arm-level locals of the cut arms (`local`, `g`, `sig`, `handled`,
//    `recvLowered`) are each read only inside the run that declares them; no `let`
//    crosses a cut; there is no loop at the dispatcher level, so no `continue`/`break`
//    crosses a cut.
// Non-verbatim pieces (all named here):
//  - the two lifted pieces above (the IIFE wrapper `(() => {` / `})()` becomes the
//    islandLiteralClaims call; the object branch's body becomes a returned call);
//  - EDITS: eight comments in moved code whose "above"/"below" pointed at code now in
//    another lowerer or file name it (or say "earlier"/"that follows");
//  - the file header comment of expr-inner.ts names the siblings;
//  - REPOINTS: comments in other files that named exprs/expr-inner.ts for code now in a
//    sibling name that sibling; dispatch.ts's header names the siblings as callers.
// Run from the repo root: node tools/split/ei1-expr-inner.mjs
// Input must be expr-inner.ts as of the unit's base (blob BASE_BLOB); a second run is a
// no-op. Throws on any drift, and checks before writing that lowerExprInner's old body
// is reconstructed exactly from the new files' text.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "68cf6c8650b7de86efe8c15db7a6311ccd3d1212";
const dir = "packages/compiler/src/frontend/lowering/exprs";
const blob = execFileSync("git", ["hash-object", `${dir}/expr-inner.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 2480-line function (lowerExprInner); cut in a later refactor unit, not a pure move
  "frontend/lowering/exprs/expr-inner.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/expr-member.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("ei1: already applied");
    process.exit(0);
  }
  throw new Error(`ei1: expr-inner.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
// The SIZE_PENDING entry is checked before anything is computed or written.
const eslintText = fs.readFileSync(ESLINT, "utf8");
if (eslintText.split(PENDING).length !== 2) throw new Error("ei1: SIZE_PENDING entry not found exactly once");

const base = fs.readFileSync(`${dir}/expr-inner.ts`, "utf8").split("\n");
if (base.length !== 2615 || base[2614] !== "") throw new Error(`ei1: base has ${base.length} lines`);
const expect = (n, text) => {
  if (base[n - 1] !== text) throw new Error(`ei1: anchor line ${n} is ${JSON.stringify(base[n - 1])}, expected ${JSON.stringify(text)}`);
};

// Declared comment edits in moved code (each checked against the base line).
const EDITS = [
  [509, "        // the runtime-keyed dynamic literal below instead: the island",
    "        // the runtime-keyed dynamic literal (dyn-object-literal.ts) instead: the island"],
  [1398, "          // the same identity-token story as stdlib globals below (the",
    "          // the same identity-token story as stdlib globals (lowerIdentGlobalRead) (the"],
  [1443, "      // resolve as jsval globals above.)",
    "      // resolve as jsval globals in lowerIdentBindingRead.)"],
  [1499, "      // setInterval, URL, ...). Reaching one that no lowering above",
    "      // setInterval, URL, ...). Reaching one that no earlier lowering"],
  [1625, "        // fence above; this names the non-generic spelling.",
    "        // fence (lowerIdentBindingRead); this names the non-generic spelling."],
  [1963, "      // the plain property lowering below); the handled marker keeps this",
    "      // the plain property lowering that follows); the handled marker keeps this"],
  [2322, "      // `globalThis.<name>` that no lowering above claimed",
    "      // `globalThis.<name>` that no earlier lowering claimed"],
  [2472, "      // no lowering above claimed ([1,2].entries, Math.SQRT2, Promise.all,",
    "      // no earlier lowering claimed ([1,2].entries, Math.SQRT2, Promise.all,"],
];
const src = [...base];
for (const [n, from, to] of EDITS) {
  expect(n, from);
  src[n - 1] = to;
}
const S = (n) => src[n - 1];
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(S(i)); return o; };
const ded = (by) => (s) => {
  if (s === "") return s;
  if (!s.startsWith(" ".repeat(by))) throw new Error(`ei1: indent ${by}: ${s}`);
  return s.slice(by);
};

// Anchors: the header, the function head and close, and every line a cut falls on or
// next to.
expect(1, "/* lowerExprInner: the expression dispatch, one arm per expression kind. */");
expect(128, "export function lowerExprInner(L: Lowerer, expr: ts.Expression): IrExpr {");
expect(129, "    const loc = locOf(expr);");
expect(130, "    // GH #238 (review): an Error-family prototype read through the global");
expect(221, "    }");
expect(222, "");
expect(223, "    // An optional chain's guarded receiver: already evaluated by the");
expect(228, "    if (ts.isBigIntLiteral(expr)) return lowerBigIntLiteral(expr);");
expect(229, "    // SEMANTICS.md S132 and units U3 + U4 (objmodel/).");
expect(277, "    }");
expect(278, "");
expect(279, "    if (ts.isNumericLiteral(expr)) {");
expect(462, "    }");
expect(463, "    // Literals in an `any`-typed slot (the CONTEXTUAL type is what the");
expect(498, "    }");
expect(499, "    if (");
expect(500, "      (ts.isObjectLiteralExpression(expr) || ts.isArrayLiteralExpression(expr)) &&");
expect(501, "      (() => {");
expect(614, "        return true;");
expect(615, "      })()");
expect(616, "    ) {");
expect(617, "      if (ts.isObjectLiteralExpression(expr)) {");
expect(618, "        // Two engine literals when a CONDITIONAL spread participates");
expect(939, "        return {");
expect(946, "        };");
expect(947, "      }");
expect(1029, "    }");
expect(1030, "    if (ts.isTypeOfExpression(expr)) {");
expect(1242, "    }");
expect(1243, "    if (ts.isIdentifier(expr)) {");
expect(1244, "      if (L.isSelfReference(expr)) {");
expect(1419, "      }");
expect(1420, "      // A builtin namespace import used as a bare VALUE (`const f = fs`):");
expect(1645, "      L.rejectUnresolved(expr, `the reference to '${expr.text}' (a binding form with no lowering)`);");
expect(1646, "    }");
expect(1647, "    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {");
expect(1725, "    if (ts.isNewExpression(expr)) return L.lowerNew(expr);");
expect(1726, "    if (ts.isAwaitExpression(expr)) {");
expect(1875, "    }");
expect(1876, "    if (ts.isYieldExpression(expr)) return lowerYield(L, expr);");
expect(1897, "    if (ts.isPropertyAccessExpression(expr)) {");
expect(1898, "      // `import.meta.main` (Node 24): true exactly in the module Node was");
expect(2077, "      }");
expect(2078, "      // `arguments.length` in a TYPED function whose signature is");
expect(2321, "      if (handled) return L.maybeNarrow(handled, expr);");
expect(2591, "      );");
expect(2592, "    }");
expect(2613, "    L.unsupported(\"SC1090\", expr, `syntax '${ts.SyntaxKind[expr.kind]}'`);");
expect(2614, "  }");

const P = {
  expr: "expr: ts.Expression",
  ident: "expr: ts.Identifier",
  member: "expr: ts.PropertyAccessExpression",
  lit: "expr: ts.ObjectLiteralExpression | ts.ArrayLiteralExpression",
  obj: "expr: ts.ObjectLiteralExpression",
  loc: "loc: SrcLoc",
};
const sig = (f) => {
  if (f.id === "inner") return S(128);
  const ps = f.params.map((p) => P[p]);
  const one = `export function ${f.fnName}(L: Lowerer, ${ps.join(", ")}): ${f.ret} {`;
  if (one.length <= 110) return one;
  return [`export function ${f.fnName}(`, "  L: Lowerer,", ...ps.map((p) => `  ${p},`), `): ${f.ret} {`].join("\n");
};
const FALL = "IrExpr | undefined";
// Every lowerer: its base span [from, to] (lines it stands for), how far its lines are
// de-indented, and its segments in order: [a, b] = base lines a..b verbatim (de-indented),
// or { call: id, at: [a, b], lines } = the call text standing for base a..b, which holds
// the callee's span plus only the base lines named in `restore` (a lifted wrapper).
const FN = [
  { id: "errorFamily", fnName: "lowerErrorFamilyRead", file: "expr-early.ts", span: [130, 221], by: 2, params: ["expr"], ret: FALL,
    header: "/** The Error-family constructor reads stopped (or answered) before any other\n * form on the one-world lanes without the engine: the prototype read through\n * globalThis, run-time key and reflective reads of the constructors, and their\n * own `name` / `length` / `in` answers. Undefined for any other expression. */" },
  { id: "objModel", fnName: "lowerObjModelForm", file: "expr-early.ts", span: [229, 277], by: 2, params: ["expr", "loc"], ret: FALL,
    header: "/** The object-model forms (SEMANTICS.md S132, units U3 + U4): codegen sites,\n * builtin boxes, ES5 references, ambient globals off the global object, dynamic\n * classes, Object.prototype reads, `x.constructor.name`, and the object model's\n * delete, new and instanceof. Undefined for any other expression. */" },
  { id: "literal", fnName: "lowerLiteralOrWrapper", file: "expr-literals.ts", span: [279, 462], by: 2, params: ["expr", "loc"], ret: FALL,
    header: "/** Literals (numeric, boolean, null, string, regex, template, tagged template)\n * and the wrappers whose value is the inner expression's: parentheses, `!`,\n * `satisfies`, `as`, and `void`. Undefined for any other expression. */" },
  { id: "globalThisCopy", fnName: "lowerGlobalThisCopy", file: "expr-literals.ts", span: [463, 498], by: 2, params: ["expr"], ret: FALL,
    header: "/** The literal and Object-static forms that would copy or reflect over the\n * global object, stopped by name, and `Object.assign(globalThis, ...)`, which\n * installs globals. Undefined for any other expression. */" },
  { id: "islandLit", fnName: "lowerIslandLiteral", file: "expr-island-literal.ts", span: [499, 1029], by: 2, params: ["expr", "loc"], ret: FALL,
    segs: [[499, 500], { call: "islandClaims", at: [501, 615], restore: [501, 615], lines: ["    islandLiteralClaims(L, expr)"] }, [616, 617],
      { call: "islandObj", at: [618, 946], lines: ["      return lowerIslandObjectLiteralForm(L, expr, loc);"] }, [947, 1029]],
    header: "/** An object or array literal that builds as the island (engine) literal:\n * one spreading an island value, one the object model or the dynamic arm\n * reaches, or one in an `any`-typed slot. Undefined for any other expression. */" },
  { id: "islandClaims", fnName: "islandLiteralClaims", file: "expr-island-literal.ts", span: [502, 614], by: 6, params: ["lit"], ret: "boolean",
    header: "/** Whether the literal builds as the island literal (lowerIslandLiteral's\n * guard). */" },
  { id: "islandObj", fnName: "lowerIslandObjectLiteralForm", file: "expr-island-literal.ts", span: [618, 946], by: 6, params: ["obj", "loc"], ret: "IrExpr",
    header: "/** The island object literal: its members marshalled in, getters installed,\n * spreads and conditional spreads merged in JS order. */" },
  { id: "typeof", fnName: "lowerTypeofExpr", file: "expr-typeof.ts", span: [1030, 1242], by: 2, params: ["expr", "loc"], ret: FALL,
    header: "/** `typeof x`. Undefined for any other expression. */" },
  { id: "identBinding", fnName: "lowerIdentBindingRead", file: "expr-ident.ts", span: [1244, 1419], by: 4, params: ["ident", "loc"], ret: FALL,
    header: "/** An identifier read of a binding the program holds: locals, module globals,\n * `undefined`, the CommonJS module globals, top-level and generic function\n * values, CommonJS export-table accessors, baked constants and builtin-module\n * import bindings. Undefined for any other identifier. */" },
  { id: "identGlobal", fnName: "lowerIdentGlobalRead", file: "expr-ident.ts", span: [1420, 1645], by: 4, params: ["ident", "loc"], ret: "IrExpr",
    header: "/** The identifier reads left: builtin namespace and npm bindings as values,\n * unsupported builtin modules, `Infinity` / `NaN`, the primitive constructors,\n * the lib fence's identifier chokepoint, ambient declares, trap bindings, class\n * and namespace names. Never falls through: a binding nothing lowers is\n * refused by name. */" },
  { id: "fnValue", fnName: "lowerFunctionValueForm", file: "expr-function-forms.ts", span: [1647, 1725], by: 2, params: ["expr", "loc"], ret: FALL,
    header: "/** Function and class values and the receiver forms: arrows and function\n * expressions, class expressions, instantiation expressions, `this`, `super`\n * and `new`. Undefined for any other expression. */" },
  { id: "await", fnName: "lowerAwaitExpr", file: "expr-await.ts", span: [1726, 1875], by: 2, params: ["expr", "loc"], ret: FALL,
    header: "/** `await x`. Undefined for any other expression. */" },
  { id: "memberSpecial", fnName: "lowerMemberSpecialForm", file: "expr-member.ts", span: [1898, 2077], by: 4, params: ["member", "loc"], ret: FALL,
    header: "/** `recv.name` forms claimed first: `import.meta`, `super.x`, enum members,\n * `require.main.filename`, optional chains, island receivers and match-result\n * companions. Undefined for any other member read. */" },
  { id: "memberModule", fnName: "lowerMemberModuleOrField", file: "expr-member.ts", span: [2078, 2321], by: 4, params: ["member", "loc"], ret: FALL,
    header: "/** `arguments.length`, the CommonJS and namespace-qualified reads, and the\n * field-read chain (record fields, builtin and stdlib properties). Undefined\n * for any other member read. */" },
  { id: "memberLast", fnName: "lowerMemberLastResort", file: "expr-member-fallback.ts", span: [2322, 2591], by: 4, params: ["member", "loc"], ret: "IrExpr",
    header: "/** The member reads left once the field-read chain declines: `globalThis.x`,\n * unmapped JS receivers, function own properties, IteratorResult members,\n * ambient and nullish roots, the lib and npm fences, then the receiver lowered\n * to name what is missing. Never falls through: a member nothing lowers is\n * refused by name. */" },
];
const byId = Object.fromEntries(FN.map((f) => [f.id, f]));
const argsOf = (f) => ["L", "expr", ...f.params.filter((p) => p === "loc")].join(", ");
const callLines = (indent, varName, f) => f.ret === FALL
  ? [`${indent}const ${varName} = ${f.fnName}(${argsOf(f)});`, `${indent}if (${varName} !== undefined) return ${varName};`]
  : [`${indent}return ${f.fnName}(${argsOf(f)});`];
const C = (id, varName, indent, comment) => ({ call: id, at: byId[id].span, lines: [...comment.map((c) => `${indent}// ${c}`), ...callLines(indent, varName, byId[id])] });
FN.unshift({
  id: "inner", fnName: "lowerExprInner", file: "expr-inner.ts", span: [129, 2614], by: 0, ret: "IrExpr",
  segs: [
    [129, 129],
    C("errorFamily", "errorFamily", "    ", ["Error-family constructor reads (expr-early.ts)."]),
    [222, 228],
    C("objModel", "objModel", "    ", ["The object-model forms (expr-early.ts)."]),
    [278, 278],
    C("literal", "literal", "    ", ["Literals and the erasing wrappers (expr-literals.ts)."]),
    C("globalThisCopy", "globalThisCopy", "    ", ["Copies of and reflection over globalThis (expr-literals.ts)."]),
    C("islandLit", "islandLit", "    ", ["Island object and array literals (expr-island-literal.ts)."]),
    C("typeof", "typeofExpr", "    ", ["`typeof x` (expr-typeof.ts)."]),
    [1243, 1243],
    C("identBinding", "identBinding", "      ", ["Identifier reads: the program's bindings, then the globals and the", "fences, where a binding nothing lowers is refused (expr-ident.ts)."]),
    C("identGlobal", "", "      ", []),
    [1646, 1646],
    C("fnValue", "fnValue", "    ", ["Function and class values, `this`, `super`, `new` (expr-function-forms.ts)."]),
    C("await", "awaited", "    ", ["`await x` (expr-await.ts)."]),
    [1876, 1897],
    C("memberSpecial", "memberSpecial", "      ", ["Member reads: the special forms, the module and field reads", "(expr-member.ts), then the last resorts, where a member nothing lowers is", "refused (expr-member-fallback.ts)."]),
    C("memberModule", "memberModule", "      ", []),
    C("memberLast", "", "      ", []),
    [2592, 2614],
  ],
});
byId.inner = FN[0];
for (const f of FN) if (!f.segs) f.segs = [f.span];
// Each lowerer's segments cover its span exactly once, in order; a call covers its
// callee's span plus only its declared restored lines.
for (const f of FN) {
  let next = f.span[0];
  for (const s of f.segs) {
    const [a, b] = Array.isArray(s) ? s : s.at;
    if (a !== next) throw new Error(`ei1: ${f.id} segment starts at ${a}, expected ${next}`);
    next = b + 1;
    if (!Array.isArray(s)) {
      const c = byId[s.call];
      if (c.span[0] < a || c.span[1] > b) throw new Error(`ei1: ${c.id} outside its call in ${f.id}`);
      for (let j = a; j <= b; j++) {
        const inSpan = j >= c.span[0] && j <= c.span[1];
        if (inSpan === (s.restore ?? []).includes(j)) throw new Error(`ei1: ${f.id} call ${c.id}: base line ${j} restore mismatch`);
      }
    }
  }
  if (next !== f.span[1] + 1) throw new Error(`ei1: ${f.id} segments end at ${next - 1}, expected ${f.span[1]}`);
}
// Every lowerer but the dispatcher is called exactly once.
for (const f of FN) {
  const n = FN.flatMap((g) => g.segs).filter((s) => !Array.isArray(s) && s.call === f.id).length;
  if (n !== (f.id === "inner" ? 0 : 1)) throw new Error(`ei1: ${f.id} called ${n} times`);
}
const render = (f) => {
  const body = [];
  for (const s of f.segs) {
    if (Array.isArray(s)) body.push(...range(s[0], s[1]).map(ded(f.by)));
    else body.push(...s.lines);
  }
  if (f.id === "inner") return [sig(f), ...body].join("\n");
  return [...f.header.split("\n"), sig(f), ...body, ...(f.ret === FALL ? ["  return undefined;"] : []), "}"].join("\n");
};
const rendered = Object.fromEntries(FN.map((f) => [f.id, render(f)]));

// Imports: the base file's import block, each name kept in a file whose code (comments
// and quoted strings stripped) uses it.
const importBlock = range(2, 127).join("\n");
const imports = [];
for (const m of importBlock.matchAll(/import\s+(type\s+)?(\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)";/g)) {
  const [, typeOnly, , star, names, from] = m;
  imports.push({ typeOnly: !!typeOnly, star, names: names ? names.split(",").map((s) => s.trim()).filter(Boolean) : null, from });
}
const importCount = importBlock.split("\n").filter((s) => s.startsWith("import ")).length;
if (imports.length !== importCount) throw new Error(`ei1: parsed ${imports.length} imports, ${importCount} in the block`);
// Code with comments and string text blanked: quotes and template text go, a
// template's `${...}` expressions stay (they are code).
const code = (text) => {
  let out = "";
  const stack = []; // open template literals: brace depth inside each `${`
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (stack.length && stack.at(-1) === 0 && c === "}") { stack.pop(); k = templ(text, k + 1) - 1; out += '""'; continue; }
    if (c === "/" && text[k + 1] === "/") { while (k < text.length && text[k] !== "\n") k++; out += "\n"; continue; }
    if (c === "/" && text[k + 1] === "*") { k = text.indexOf("*/", k + 2) + 1; out += " "; continue; }
    if (c === '"' || c === "'") {
      k++;
      while (k < text.length && text[k] !== c) { if (text[k] === "\\") k++; k++; }
      out += '""';
      continue;
    }
    if (c === "`") { k = templ(text, k + 1) - 1; out += '""'; continue; }
    if (stack.length && c === "{") stack[stack.length - 1]++;
    if (stack.length && c === "}") stack[stack.length - 1]--;
    out += c;
  }
  return out;
  // Scans template text from i; returns the index after the closing backtick, or
  // after a `${` (pushing a new expression level).
  function templ(t, i) {
    for (; i < t.length; i++) {
      if (t[i] === "\\") { i++; continue; }
      if (t[i] === "`") return i + 1;
      if (t[i] === "$" && t[i + 1] === "{") { stack.push(0); return i + 2; }
    }
    throw new Error("ei1: unterminated template");
  }
};
const bare = (n) => n.replace(/^type\s+/, "");
const fmtImport = (kw, names, from) =>
  names.length > 4 ? `${kw} {\n${names.map((n) => `  ${n},`).join("\n")}\n} from "${from}";` : `${kw} { ${names.join(", ")} } from "${from}";`;
const importsFor = (text) => {
  const t = code(text);
  const out = [];
  for (const im of imports) {
    if (im.star) {
      if (new RegExp(`\\b${im.star}\\.`).test(t)) out.push(`import * as ${im.star} from "${im.from}";`);
      continue;
    }
    // A name is used where it is not a member (`L.lowerExpr` is not the import;
    // a spread `...name` is).
    const used = im.names.filter((n) => new RegExp(`(?<![\\w$])(?<!(?<!\\.\\.)\\.)${bare(n)}\\b`).test(t));
    if (!used.length) continue;
    out.push(fmtImport(im.typeOnly ? "import type" : "import", used, im.from));
  }
  return out;
};
const HEAD = {
  "expr-early.ts": "/* The expression forms lowerExprInner (exprs/expr-inner.ts) claims first: the\n * Error-family constructor reads, then the object-model forms. */",
  "expr-literals.ts": "/* Literals, the erasing wrappers, and the globalThis copy fences\n * (lowerExprInner, exprs/expr-inner.ts, dispatches here). */",
  "expr-island-literal.ts": "/* Object and array literals built as the island (engine) literal\n * (lowerExprInner, exprs/expr-inner.ts, dispatches here). */",
  "expr-typeof.ts": "/* `typeof x` (lowerExprInner, exprs/expr-inner.ts, dispatches here). */",
  "expr-ident.ts": "/* Identifier reads: the program's bindings, then the globals and the\n * identifier fences (lowerExprInner, exprs/expr-inner.ts, dispatches here). */",
  "expr-function-forms.ts": "/* Function and class values, `this`, `super` and `new` (lowerExprInner,\n * exprs/expr-inner.ts, dispatches here). */",
  "expr-await.ts": "/* `await x` (lowerExprInner, exprs/expr-inner.ts, dispatches here). */",
  "expr-member.ts": "/* Member reads `recv.name`: the special forms, then the CommonJS, namespace\n * and field reads (lowerExprInner, exprs/expr-inner.ts, dispatches here). */",
  "expr-member-fallback.ts": "/* The last member-read forms and the member refusal (lowerExprInner,\n * exprs/expr-inner.ts, dispatches here). */",
};
const ORDER = {
  "expr-early.ts": ["errorFamily", "objModel"],
  "expr-literals.ts": ["literal", "globalThisCopy"],
  "expr-island-literal.ts": ["islandLit", "islandClaims", "islandObj"],
  "expr-typeof.ts": ["typeof"],
  "expr-ident.ts": ["identBinding", "identGlobal"],
  "expr-function-forms.ts": ["fnValue"],
  "expr-await.ts": ["await"],
  "expr-member.ts": ["memberSpecial", "memberModule"],
  "expr-member-fallback.ts": ["memberLast"],
};
if (Object.values(ORDER).flat().sort().join() !== FN.filter((f) => f.id !== "inner").map((f) => f.id).sort().join()) {
  throw new Error("ei1: ORDER does not place every function once");
}
const out = {};
for (const [file, ids] of Object.entries(ORDER)) {
  for (const id of ids) if (byId[id].file !== file) throw new Error(`ei1: ${id} placed in ${file}`);
  const text = ids.map((id) => rendered[id]).join("\n\n");
  const imp = importsFor(text);
  out[file] = `${HEAD[file]}\n${imp.join("\n")}\n\n${text}\n`;
}
const sib = [
  `import { lowerAwaitExpr } from "./expr-await.js";`,
  `import { lowerErrorFamilyRead, lowerObjModelForm } from "./expr-early.js";`,
  `import { lowerFunctionValueForm } from "./expr-function-forms.js";`,
  `import { lowerIdentBindingRead, lowerIdentGlobalRead } from "./expr-ident.js";`,
  `import { lowerIslandLiteral } from "./expr-island-literal.js";`,
  `import { lowerGlobalThisCopy, lowerLiteralOrWrapper } from "./expr-literals.js";`,
  `import { lowerMemberLastResort } from "./expr-member-fallback.js";`,
  `import { lowerMemberModuleOrField, lowerMemberSpecialForm } from "./expr-member.js";`,
  `import { lowerTypeofExpr } from "./expr-typeof.js";`,
];
const DHEAD = `/* lowerExprInner: the expression dispatch, one lowerer per run of expression
 * forms, called in order. The forms live in siblings: expr-early.ts (the
 * Error-family reads and the object-model forms), expr-literals.ts (literals,
 * the erasing wrappers, the globalThis copy fences), expr-island-literal.ts
 * (island object and array literals), expr-typeof.ts, expr-ident.ts
 * (identifier reads), expr-function-forms.ts (function and class values,
 * \`this\`, \`super\`, \`new\`), expr-await.ts, expr-member.ts and
 * expr-member-fallback.ts (member reads). */`;
const dispText = rendered.inner;
const dImports = importsFor(dispText);
out["expr-inner.ts"] = `${DHEAD}\n${[...dImports, ...sib].join("\n")}\n\n${dispText}\n`;
// Every base import name is still imported somewhere.
{
  const all = Object.values(out).join("\n");
  for (const im of imports) {
    for (const n of im.names ?? [im.star]) {
      if (!new RegExp(`import[^;]*\\b${bare(n)}\\b[^;]*from "${im.from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(all)) {
        throw new Error(`ei1: base import ${n} from ${im.from} is used nowhere`);
      }
    }
  }
}

// Self-check, before writing: rebuild lowerExprInner's old body from the new files' TEXT
// (each call replaced by its callee's body re-indented, a lifted wrapper's lines back to
// their base text) and require it to equal the base body with exactly the declared EDITS.
const fnLines = (f) => {
  const t = out[f.file];
  const head = sig(f);
  const at = t.split(`\n${head}\n`);
  if (at.length !== 2) throw new Error(`ei1: ${f.fnName} not found once in ${f.file}`);
  const rest = at[1].split("\n");
  const close = f.id === "inner" ? "  }" : "}";
  let lines = rest.slice(0, rest.indexOf(close) + (f.id === "inner" ? 1 : 0));
  if (f.ret === FALL) {
    if (lines.at(-1) !== "  return undefined;") throw new Error(`ei1: ${f.fnName} epilogue`);
    lines = lines.slice(0, -1);
  }
  return lines;
};
const recon = (f) => {
  const lines = fnLines(f);
  const got = [];
  let k = 0;
  for (const s of f.segs) {
    if (Array.isArray(s)) {
      for (let j = s[0]; j <= s[1]; j++, k++) {
        if (k >= lines.length) throw new Error(`ei1: ${f.fnName} ends early`);
        got.push(lines[k] === "" ? "" : " ".repeat(f.by) + lines[k]);
      }
      continue;
    }
    for (const want of s.lines) {
      if (lines[k] !== want) throw new Error(`ei1: ${f.fnName} line ${k} is ${JSON.stringify(lines[k])}, expected ${JSON.stringify(want)}`);
      k++;
    }
    const c = byId[s.call];
    for (let j = s.at[0]; j <= s.at[1]; j++) {
      if (j === c.span[0]) { got.push(...recon(c)); j = c.span[1]; continue; }
      got.push(base[j - 1]);
    }
  }
  if (k !== lines.length) throw new Error(`ei1: ${f.fnName} has ${lines.length - k} lines past its segments`);
  return got;
};
{
  const g = recon(byId.inner);
  const w = range(129, 2614);
  if (g.join("\n") !== w.join("\n")) {
    const d = g.findIndex((s, i) => s !== w[i]);
    throw new Error(`ei1: reconstruction differs at base line ${129 + d}: ${JSON.stringify(g[d])} vs ${JSON.stringify(w[d])}`);
  }
  // The lifted wrapper: the arrow's open and its call, and nothing else, are restored.
  if (base[500] !== "      (() => {" || base[614] !== "      })()") throw new Error("ei1: island wrapper");
}

// Stale comments elsewhere that name exprs/expr-inner.ts for code now in a sibling
// (each exactly once).
const P_ = "packages/compiler/src";
const REPOINTS = [
  [`${P_}/backend/float-fold.ts`,
    "numLit with no other marker (lowering/exprs/expr-inner.ts)",
    "numLit with no other marker (lowering/exprs/expr-ident.ts)"],
  ["SEMANTICS.md",
    "(a bare `numLit`, `lowering/exprs/expr-inner.ts`)",
    "(a bare `numLit`, `lowering/exprs/expr-ident.ts`)"],
  ["SEMANTICS.md",
    "no further marker (`lowering/exprs/expr-inner.ts`)",
    "no further marker (`lowering/exprs/expr-ident.ts`)"],
  [`${P_}/backend/wasm/assembler/expr/jsop/values.ts`,
    "(SC1090, lowering/exprs/expr-inner.ts and lowering/island/fetch.ts",
    "(SC1090, lowering/exprs/expr-island-literal.ts and lowering/island/fetch.ts"],
  [`${P_}/backend/wasm/assembler/expr/libcall/errors-regex.ts`,
    "construct this libCall — lowering/exprs/expr-inner.ts, lower-",
    "construct this libCall — lowering/exprs/expr-ident.ts, lower-"],
  ["packages/compiler/test/wasm-undefread.test.ts",
    "frontend sites (lowering/exprs/expr-inner.ts,",
    "frontend sites (lowering/exprs/expr-ident.ts,"],
  [`${P_}/frontend/lowering/modules/globals.ts`,
    "Node's ReferenceError at the access (exprs/expr-inner.ts)",
    "Node's ReferenceError at the access (exprs/expr-ident.ts)"],
  [`${P_}/backend/wasm/smb/suspension.ts`,
    "three construction sites in lowering/exprs/expr-inner.ts (classifySuspension's",
    "three construction sites in lowering/exprs/expr-await.ts (classifySuspension's"],
  [`${P_}/backend/wasm/dynb/receiver-consts.ts`,
    "constant lowering/exprs/expr-inner.ts's `dyn.this` comment",
    "constant lowering/exprs/expr-function-forms.ts's `dyn.this` comment"],
  ["packages/compiler/test/wasm-emitter.test.ts",
    "AMBIENT receiver (lowering/exprs/expr-inner.ts's\n  // dyn.this libCall",
    "AMBIENT receiver (lowering/exprs/expr-function-forms.ts's\n  // dyn.this libCall"],
  [`${P_}/frontend/lowering/lower-test.ts`,
    "one entry in exprs/expr-inner.ts's property chain",
    "one entry in exprs/expr-member.ts's property chain"],
  [`${P_}/frontend/lowering/calls/spread-args.ts`,
    "getProp lowering in exprs/expr-inner.ts)",
    "getProp lowering in exprs/expr-member.ts)"],
  [`${P_}/frontend/lowering/lower-enums.ts`,
    "(exprs/expr-inner.ts's identifier chokepoint)",
    "(exprs/expr-ident.ts's identifier chokepoint)"],
  [`${P_}/ir/nodes/types.ts`,
    "lowering/exprs/expr-inner.ts, so no free-standing ArrayBuffer",
    "lowering/exprs/expr-ident.ts, so no free-standing ArrayBuffer"],
  [`${P_}/frontend/lowering/namespaces/ambient-reads.ts`,
    "ordinary chain walk\n * (exprs/expr-inner.ts)",
    "ordinary chain walk\n * (exprs/expr-member-fallback.ts)"],
  [`${P_}/frontend/lowering/modules/globals-storageless.ts`,
    "(exprs/expr-inner.ts and calls/call-early.ts claim them)",
    "(exprs/expr-member-fallback.ts and calls/call-early.ts claim them)"],
  [`${P_}/frontend/lowering/global-object-assign.ts`,
    "reflection refusal of expr-inner.ts. Values",
    "reflection refusal of expr-literals.ts. Values"],
  [`${P_}/frontend/lowering/global-object-assign.ts`,
    "reflection refusal of expr-inner.ts stands",
    "reflection refusal of expr-literals.ts stands"],
  [`${P_}/frontend/lowering/exprs/dispatch.ts`,
    " * dispatch (exprs/expr-inner.ts) calls. */",
    " * dispatch (exprs/expr-inner.ts and its expr-*.ts lowerers) calls. */"],
];
const pending = new Map();
for (const [file, from, to] of REPOINTS) {
  const t = pending.get(file) ?? fs.readFileSync(file, "utf8");
  if (t.split(from).length !== 2) throw new Error(`ei1: repoint anchor not found exactly once in ${file}: ${JSON.stringify(from)}`);
  pending.set(file, t.replace(from, () => to));
}
// Each repointed code location really is in the sibling it now names.
const NAMES = [
  ["expr-ident.ts", "return { kind: \"numLit\", value: expr.text === \"NaN\" ? NaN : Infinity, type: F64, loc };"],
  ["expr-island-literal.ts", "\"this property form in an 'any'-typed object literal"],
  ["expr-ident.ts", "return nsUndefRead(L, expr.text, expr, declared);"],
  ["expr-await.ts", "fn: \"async.hop\""],
  ["expr-function-forms.ts", "fn: \"dyn.this\""],
  ["expr-member.ts", "L.lowerTestCtxProperty(expr)"],
  ["expr-member.ts", "op: \"getProp\""],
  ["expr-ident.ts", "fenceEnumObjectValue(L, expr, sym)"],
  ["expr-ident.ts", "ArrayBuffer: \"no free-standing ArrayBuffer value exists"],
  ["expr-member-fallback.ts", "ambientUndefVarRootOf(L, expr)"],
  ["expr-member-fallback.ts", "nullishGenericBindingUnitOf(L, L.resolveValueSymbol(expr.expression))"],
  ["expr-literals.ts", "GLOBAL_REFLECT_STATICS.has(expr.expression.name.text)"],
];
for (const [f, needle] of NAMES) if (!out[f].includes(needle)) throw new Error(`ei1: ${needle} not in ${f}`);
// The moved code no longer names expr-inner.ts for itself, and no file outside the
// dispatcher's callers still points there for moved code (checked by the repoints).

for (const [f, t] of Object.entries(out)) {
  const n = t.split("\n").length - 1;
  if (n > 700) throw new Error(`ei1: ${f} would have ${n} lines`);
}
for (const f of Object.keys(out)) if (f !== "expr-inner.ts" && fs.existsSync(`${dir}/${f}`)) throw new Error(`ei1: ${f} exists`);
for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
for (const [file, t] of pending) fs.writeFileSync(file, t);
fs.writeFileSync(ESLINT, eslintText.replace(PENDING, ""));
console.log(`ei1: wrote ${Object.keys(out).join(", ")}`);
