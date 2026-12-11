// CI1: refactor calls/call-inner.ts (lowerCallInner, one ~1708-line function) into
// per-callee-form lowerers in sibling files. lowerCallInner was already a flat sequence
// of guarded arms; each run of consecutive arms is copied verbatim (de-indented only)
// into one lowerer, and the dispatcher calls those lowerers in the original order.
// How control flow is kept:
//  - a lowerer whose arms may all fall through returns `IrExpr | undefined`, ends
//    `return undefined;`, and the dispatcher returns its answer only when there is one
//    (every `return` in the moved arms returns an IrExpr, as lowerCallInner's did);
//  - the arms cut apart share no local: the dispatcher-level locals (`processOptional`,
//    `consoleMember`, `elemKeyNode`, `indexKey`, and the two blocks' `bi`, `islFn`,
//    `intrinsic`, `ancestor`, `onAncestor`) are each read only inside the arm run that
//    declares them; `loc` (const) is passed as a parameter; no `let` crosses a cut;
//    there is no loop at the dispatcher level, so no `continue`/`break` crosses a cut;
//  - the property-access arm ends in `L.unsupported(...)` (never returns), so its
//    lowerer returns `IrExpr` (no `return undefined;` is appended) and the dispatcher
//    returns its call; the callee-as-value tail ends in a return and is returned the
//    same way;
//  - the module-level `armCallScoped` set moves with the only code that reads it.
// Non-verbatim pieces (all named here):
//  - the two arm guards whose bodies moved without the guard, `ts.isIdentifier(expr.expression)`
//    (base line 864) and `ts.isPropertyAccessExpression(expr.expression)` (base line
//    1436), become the type predicates isCallOfIdentifier / isCallThroughMember over the
//    same expression (call-callee.ts), so the narrowing the bodies relied on reaches the
//    lowerers through their parameter types; each is evaluated once, as before;
//  - EDITS: two comments in moved code whose "below"/"above" pointed at code now in
//    another lowerer name that lowerer;
//  - the file header comment of call-inner.ts names the siblings;
//  - REPOINTS: comments in eleven other files that named calls/call-inner.ts (or "the
//    TOP of lowerCallInner") for code now in a sibling name that sibling.
// Run from the repo root: node tools/split/ci1-call-inner.mjs
// Input must be call-inner.ts as of the unit's base (blob BASE_BLOB); a second run is a
// no-op. Throws on any drift, and checks before writing that lowerCallInner's old body
// is reconstructed exactly from the new files' text.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "dffea7ffffa7bce637a66201e86021b58b01df62";
const dir = "packages/compiler/src/frontend/lowering/calls";
const blob = execFileSync("git", ["hash-object", `${dir}/call-inner.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1708-line function (lowerCallInner); cut in a later refactor unit, not a pure move
  "frontend/lowering/calls/call-inner.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/call-method.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("ci1: already applied");
    process.exit(0);
  }
  throw new Error(`ci1: call-inner.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
// The SIZE_PENDING entry is checked before anything is computed or written.
const eslintText = fs.readFileSync(ESLINT, "utf8");
if (eslintText.split(PENDING).length !== 2) throw new Error("ci1: SIZE_PENDING entry not found exactly once");

const base = fs.readFileSync(`${dir}/call-inner.ts`, "utf8").split("\n");
if (base.length !== 1808 || base[1807] !== "") throw new Error(`ci1: base has ${base.length} lines`);
const expect = (n, text) => {
  if (base[n - 1] !== text) throw new Error(`ci1: anchor line ${n} is ${JSON.stringify(base[n - 1])}, expected ${JSON.stringify(text)}`);
};

// Declared comment edits in moved code (each checked against the base line).
const EDITS = [
  [336, "      // — its own builtin-module lowering owns it below.",
    "      // — its own builtin-module lowering owns it (lowerBuiltinBindingCall)."],
  [1539, "        // machinery above, then re-enter here with a narrowed chainRecv.",
    "        // machinery (lowerEarlyCallForms), then re-enter here with a narrowed chainRecv."],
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
  if (!s.startsWith(" ".repeat(by))) throw new Error(`ci1: indent ${by}: ${s}`);
  return s.slice(by);
};

// Anchors: the header, the moved declaration, the function head and close, and every
// line a cut falls on or next to.
expect(1, "/* lowerCallInner: the call dispatch, one arm per callee form. */");
expect(96, "");
expect(97, "/** Calls whose dynamic-arm callback scope is open (lowerCall). */");
expect(98, "const armCallScoped = new WeakSet<ts.CallExpression>();");
expect(99, "");
expect(100, "export function lowerCallInner(L: Lowerer, expr: ts.CallExpression): IrExpr {");
expect(101, "    // A call through an ambient global, off the global object.");
expect(174, "    }");
expect(175, "    const loc = locOf(expr);");
expect(176, "");
expect(177, "    // A call whose chain ROOTS at an ambient-undefined name (`declare");
expect(320, "    }");
expect(321, "");
expect(322, "    const consoleMember = L.consoleCallMember(expr);");
expect(500, "    }");
expect(501, "");
expect(502, "    // `Array(...)` is `new Array(...)` (ArrayConstructor ignores");
expect(601, "    }");
expect(602, "");
expect(603, "    // Island calls. A property-access callee whose receiver is an 'any'");
expect(854, "    }");
expect(855, "");
expect(856, "    // Builtin-module functions (fs, path, os, ...): named imports whose");
expect(864, "    if (ts.isIdentifier(expr.expression)) {");
expect(865, "      // A call through a `const execFileAsync = promisify(execFile)`");
expect(1000, "      }");
expect(1001, "      // STATIC parseInt/parseFloat/isNaN/isFinite (num.parseInt /");
expect(1183, "      }");
expect(1184, "    }");
expect(1185, "");
expect(1186, "    // A TYPE-GUARD call on a catch binding (`isErrnoException(err)` —");
expect(1271, "    }");
expect(1272, "    // Expando member calls (`example.isFoo('test')` after `example.isFoo");
expect(1435, "    }");
expect(1436, "    if (ts.isPropertyAccessExpression(expr.expression)) {");
expect(1437, "      const intrinsic =");
expect(1667, "      L.unsupported(\"SC1090\", expr, `method calls like '${expr.expression.getText()}'`);");
expect(1668, "    }");
expect(1669, "");
expect(1670, "    // The ELEMENT spelling of a primitive method call — `x['toString']()`,");
expect(1806, "    return { kind: \"callValue\", callee: checked, args, type: callee.type.ret, loc };");
expect(1807, "  }");

const P = {
  call: "expr: ts.CallExpression",
  ident: "expr: CallOfIdentifier",
  member: "expr: CallThroughMember",
  loc: "loc: SrcLoc",
};
const sig = (fnName, params, ret) => {
  const ps = params.map((p) => P[p]);
  const one = `export function ${fnName}(L: Lowerer, ${ps.join(", ")}): ${ret} {`;
  if (one.length <= 110) return one;
  return [`export function ${fnName}(`, "  L: Lowerer,", ...ps.map((p) => `  ${p},`), `): ${ret} {`].join("\n");
};
// Extracted runs: base lines [from, to], de-indented by `by`. `fall` = the run may fall
// through (returns IrExpr | undefined, closed by `return undefined;`).
const FN = [
  { id: "prologue", fnName: "lowerCallPrologue", file: "call-early.ts", body: [101, 174], by: 2, params: ["call"], fall: true,
    header: "/** The forms claimed before the call's location is taken: a call through an\n * ambient global, `import.meta.resolve(...)`, `Error.captureStackTrace(...)`\n * over a typed error, and a method call on a dynamic-arm receiver (whose\n * callbacks re-lower under the arm's scope). Undefined for any other call. */" },
  { id: "early", fnName: "lowerEarlyCallForms", file: "call-early.ts", body: [177, 320], by: 2, params: ["call", "loc"], fall: true,
    header: "/** The forms claimed before any intrinsic: a call rooted at an\n * ambient-undefined name, a method call through a nullish binding,\n * `require` through createRequire, the always-present optional members, the\n * http2 request's h2-only stream calls, the optional-chain re-dispatch and the\n * `super` forms. Undefined for any other call. */" },
  { id: "globals", fnName: "lowerGlobalFnCall", file: "call-globals.ts", body: [322, 500], by: 2, params: ["call", "loc"], fall: true,
    header: "/** Calls of the console methods and the global functions: the timers,\n * queueMicrotask, structuredClone and comptime. Undefined for any other\n * call. */" },
  { id: "conversion", fnName: "lowerConversionCall", file: "call-globals.ts", body: [502, 601], by: 2, params: ["call", "loc"], fall: true,
    header: "/** `Array(...)`, the static conversions String(x) / Boolean(x) / Number(x),\n * and the `__island_eval` testing hook. Undefined for any other call. */" },
  { id: "island", fnName: "lowerIslandCall", file: "call-island.ts", body: [603, 854], by: 2, params: ["call", "loc"], fall: true,
    header: "/** Island and checked-dynamic calls: the composed Date forms, method calls on\n * an island or dynamic receiver (dot and literal-key element spellings), and\n * calls of an island callee. Undefined for any other call. */" },
  { id: "binding", fnName: "lowerBuiltinBindingCall", file: "call-ident-builtins.ts", body: [865, 1000], by: 4, params: ["ident", "loc"], fall: true,
    header: "/** `f(...)` through a builtin binding: the promisified execFile binding, a\n * named builtin-module import, the assert and node:test module bindings called\n * directly, and the Symbol and BigInt globals. Undefined for any other\n * callee. */" },
  { id: "staticGlobal", fnName: "lowerStaticGlobalFnCall", file: "call-ident-builtins.ts", body: [1001, 1183], by: 4, params: ["ident", "loc"], fall: true,
    header: "/** `f(...)` of a stdlib global function: parseInt / parseFloat / isNaN /\n * isFinite, the URI coders, atob / btoa, and the island-backed globals.\n * Undefined for any other callee. */" },
  { id: "declared", fnName: "lowerDeclaredFnCall", file: "call-declared.ts", body: [1186, 1271], by: 2, params: ["call", "loc"], fall: true,
    header: "/** Calls of a declared function by name: a type-guard call on a catch\n * binding, a mixin call in value position, and the direct call of a\n * top-level function (generic instances included). Undefined for any other\n * call. */" },
  { id: "memberFn", fnName: "lowerMemberFnCall", file: "call-declared.ts", body: [1272, 1435], by: 2, params: ["call", "loc"], fall: true,
    header: "/** Calls of a function reached through a member: an expando member, a\n * namespace-qualified function, a CommonJS namespace member, and a member a\n * module added to its computed whole export. Undefined for any other call. */" },
  { id: "method", fnName: "lowerMemberMethodCall", file: "call-method.ts", body: [1437, 1667], by: 4, params: ["member"], fall: false,
    header: "/** `recv.m(...)`: the intrinsic chain (builtin namespaces, the stdlib and\n * runtime receivers, class and object methods), then the ambient-root throw,\n * the dynamic union-of-arrays call, and the named fences. Never falls\n * through: a form nothing lowers is refused by name. */" },
  { id: "value", fnName: "lowerCallThroughValue", file: "call-value.ts", body: [1670, 1806], by: 2, params: ["call", "loc"], fall: false,
    header: "/** The last forms: the element spelling of a primitive method call, then the\n * callee evaluated as a value and called through it (func values, hybrids,\n * checked-dynamic callees, spread and island-rest calls). */" },
];
const byId = Object.fromEntries(FN.map((f) => [f.id, f]));
const rendered = {};
for (const f of FN) {
  const body = range(f.body[0], f.body[1]).map(ded(f.by));
  rendered[f.id] = [...f.header.split("\n"), sig(f.fnName, f.params, f.fall ? "IrExpr | undefined" : "IrExpr"), ...body,
    ...(f.fall ? ["  return undefined;"] : []), "}"].join("\n");
  f.args = ["L", "expr", ...f.params.filter((p) => p === "loc")].join(", ");
}

// Dispatcher: each entry replaces base lines [key, end].
const call = (indent, varName, f) => [
  `${indent}const ${varName} = ${f.fnName}(${f.args});`,
  `${indent}if (${varName} !== undefined) return ${varName};`,
];
const CALLS = {
  101: [174, [
    "    // An ambient-global call, `import.meta.resolve`, `Error.captureStackTrace`",
    "    // and the dynamic-arm callback scope (call-early.ts).",
    "    {",
    ...call("      ", "prologue", byId.prologue),
    "    }",
  ]],
  177: [320, [
    "    // The forms claimed before any intrinsic: ambient-undefined roots, nullish",
    "    // receivers, createRequire, optional chains, `super` (call-early.ts).",
    "    {",
    ...call("      ", "early", byId.early),
    "    }",
  ]],
  322: [500, [
    "    // console and the global functions (call-globals.ts).",
    "    {",
    ...call("      ", "globalFn", byId.globals),
    "    }",
  ]],
  502: [601, [
    "    // `Array(...)`, String/Boolean/Number(x), `__island_eval` (call-globals.ts).",
    "    {",
    ...call("      ", "conversion", byId.conversion),
    "    }",
  ]],
  603: [854, [
    "    // Island and checked-dynamic calls (call-island.ts).",
    "    {",
    ...call("      ", "island", byId.island),
    "    }",
  ]],
  864: [1184, [
    "    if (isCallOfIdentifier(expr)) {",
    "      // Builtin bindings and stdlib globals called by name (call-ident-builtins.ts).",
    ...call("      ", "viaBinding", byId.binding),
    ...call("      ", "staticGlobal", byId.staticGlobal),
    "    }",
  ]],
  1186: [1271, [
    "    // Declared functions called by name (call-declared.ts).",
    "    {",
    ...call("      ", "declared", byId.declared),
    "    }",
  ]],
  1272: [1435, [
    "    // Functions reached through a member: expandos, namespaces, CommonJS and",
    "    // computed-export members (call-declared.ts).",
    "    {",
    ...call("      ", "memberFn", byId.memberFn),
    "    }",
  ]],
  1436: [1668, [
    "    // Method calls (call-method.ts); a form nothing lowers is refused there.",
    "    if (isCallThroughMember(expr)) {",
    `      return ${byId.method.fnName}(${byId.method.args});`,
    "    }",
  ]],
  1670: [1806, [
    "    // Everything else: the callee as a value, called through (call-value.ts).",
    `    return ${byId.value.fnName}(${byId.value.args});`,
  ]],
};
// Which extracted runs each dispatcher entry holds, and the base guard line it rewrote.
const HOLDS = {
  101: ["prologue"], 177: ["early"], 322: ["globals"], 502: ["conversion"], 603: ["island"],
  864: ["binding", "staticGlobal"], 1186: ["declared"], 1272: ["memberFn"], 1436: ["method"], 1670: ["value"],
};
const disp = [S(100)];
const covered = new Array(1809).fill(0);
for (let i = 101; i <= 1807;) {
  if (CALLS[i]) {
    const [end, lines] = CALLS[i];
    disp.push(...lines);
    for (let k = i; k <= end; k++) covered[k]++;
    i = end + 1;
    continue;
  }
  disp.push(S(i));
  covered[i]++;
  i++;
}
for (let k = 101; k <= 1807; k++) if (covered[k] !== 1) throw new Error(`ci1: base line ${k} covered ${covered[k]} times`);
// Every extracted run is inside the dispatcher entry that calls it.
for (const [k, ids] of Object.entries(HOLDS)) {
  for (const id of ids) {
    const f = byId[id];
    if (f.body[0] < Number(k) || f.body[1] > CALLS[k][0]) throw new Error(`ci1: ${id} outside entry ${k}`);
  }
}
const dispText = disp.join("\n");

// Imports: the base file's import block, each name kept in a file whose code (comments
// and quoted strings stripped) uses it.
const importBlock = range(2, 95).join("\n");
const imports = [];
for (const m of importBlock.matchAll(/import\s+(type\s+)?(\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)";/g)) {
  const [, typeOnly, , star, names, from] = m;
  imports.push({ typeOnly: !!typeOnly, star, names: names ? names.split(",").map((s) => s.trim()).filter(Boolean) : null, from });
}
const importCount = importBlock.split("\n").filter((s) => s.startsWith("import ")).length;
if (imports.length !== importCount) throw new Error(`ci1: parsed ${imports.length} imports, ${importCount} in the block`);
const code = (text) => {
  let out = "";
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === "/" && text[k + 1] === "/") { while (k < text.length && text[k] !== "\n") k++; out += "\n"; continue; }
    if (c === "/" && text[k + 1] === "*") { k = text.indexOf("*/", k + 2) + 1; out += " "; continue; }
    if (c === '"' || c === "'") {
      k++;
      while (k < text.length && text[k] !== c) { if (text[k] === "\\") k++; k++; }
      out += '""';
      continue;
    }
    out += c;
  }
  return out;
};
const bare = (n) => n.replace(/^type\s+/, "");
const fmtImport = (kw, names, from) =>
  names.length > 4 ? `${kw} {\n${names.map((n) => `  ${n},`).join("\n")}\n} from "${from}";` : `${kw} { ${names.join(", ")} } from "${from}";`;
const importsFor = (text, extra = {}) => {
  const t = code(text);
  const out = [];
  for (const im of imports) {
    if (im.star) {
      if (new RegExp(`\\b${im.star}\\.`).test(t)) out.push(`import * as ${im.star} from "${im.from}";`);
      continue;
    }
    const used = im.names.filter((n) => new RegExp(`\\b${bare(n)}\\b`).test(t));
    for (const n of extra[im.from] ?? []) if (new RegExp(`\\b${n}\\b`).test(t) && !used.includes(n)) used.push(n);
    if (!used.length) continue;
    out.push(fmtImport(im.typeOnly ? "import type" : "import", used, im.from));
  }
  return out;
};
const calleeTypes = (text) => {
  const names = ["CallOfIdentifier", "CallThroughMember"].filter((n) => new RegExp(`\\b${n}\\b`).test(text));
  return names.length ? [`import type { ${names.join(", ")} } from "./call-callee.js";`] : [];
};
const HEAD = {
  "call-early.ts": "/* The call forms lowerCallInner (calls/call-inner.ts) claims first: the\n * prologue before the call's location is taken, then the forms ahead of every\n * intrinsic (ambient-undefined roots, nullish receivers, createRequire, the\n * optional-chain re-dispatch, `super`). */",
  "call-globals.ts": "/* Calls of console and the global functions (timers, queueMicrotask,\n * structuredClone, comptime), `Array(...)` and the static conversions\n * (lowerCallInner, calls/call-inner.ts, dispatches here). */",
  "call-island.ts": "/* Island and checked-dynamic calls (lowerCallInner, calls/call-inner.ts,\n * dispatches here). */",
  "call-ident-builtins.ts": "/* `f(...)` where f names a builtin: builtin-module bindings, the assert and\n * node:test modules, Symbol, BigInt and the stdlib global functions\n * (lowerCallInner, calls/call-inner.ts, dispatches here). */",
  "call-declared.ts": "/* Calls of declared functions, by name or through a member: type guards,\n * mixins, direct calls, expandos, namespaces and CommonJS members\n * (lowerCallInner, calls/call-inner.ts, dispatches here). */",
  "call-method.ts": "/* Method calls `recv.m(...)`: the intrinsic chain and the method fences\n * (lowerCallInner, calls/call-inner.ts, dispatches here). */",
  "call-value.ts": "/* The callee-as-value call, lowerCallInner's last form (calls/call-inner.ts\n * dispatches here). */",
};
const ORDER = {
  "call-early.ts": ["prologue", "early"],
  "call-globals.ts": ["globals", "conversion"],
  "call-island.ts": ["island"],
  "call-ident-builtins.ts": ["binding", "staticGlobal"],
  "call-declared.ts": ["declared", "memberFn"],
  "call-method.ts": ["method"],
  "call-value.ts": ["value"],
};
if (Object.values(ORDER).flat().sort().join() !== FN.map((f) => f.id).sort().join()) throw new Error("ci1: ORDER does not place every function once");
const out = {};
for (const [file, ids] of Object.entries(ORDER)) {
  for (const id of ids) if (byId[id].file !== file) throw new Error(`ci1: ${id} placed in ${file}`);
  const fns = ids.map((id) => rendered[id]);
  // armCallScoped moves with lowerCallPrologue, the only code that reads it.
  if (file === "call-early.ts") fns.unshift(range(97, 98).join("\n"));
  const text = fns.join("\n\n");
  // SrcLoc (the parameter type of `loc`) is new to these files; it joins the ir/nodes import.
  const imp = [...importsFor(text, { "../../../ir/nodes.js": ["SrcLoc"] }), ...calleeTypes(text)];
  out[file] = `${HEAD[file]}\n${imp.join("\n")}\n\n${text}\n`;
}
out["call-callee.ts"] = `/* The callee shapes lowerCallInner (calls/call-inner.ts) dispatches on: the
 * narrowed calls its per-form lowerers take. Each predicate is the
 * dispatcher's guard expression for that form. */
import * as ts from "../../ts7/adapter.js";

/** \`f(...)\`: the callee is a plain identifier. */
export type CallOfIdentifier = ts.CallExpression & { readonly expression: ts.Identifier };

/** \`recv.m(...)\`: the callee is a property access. */
export type CallThroughMember = ts.CallExpression & { readonly expression: ts.PropertyAccessExpression };

export function isCallOfIdentifier(expr: ts.CallExpression): expr is CallOfIdentifier {
  return ts.isIdentifier(expr.expression);
}

export function isCallThroughMember(expr: ts.CallExpression): expr is CallThroughMember {
  return ts.isPropertyAccessExpression(expr.expression);
}
`;
const sib = [
  `import { isCallOfIdentifier, isCallThroughMember } from "./call-callee.js";`,
  `import { lowerCallThroughValue } from "./call-value.js";`,
  `import { lowerDeclaredFnCall, lowerMemberFnCall } from "./call-declared.js";`,
  `import { lowerCallPrologue, lowerEarlyCallForms } from "./call-early.js";`,
  `import { lowerConversionCall, lowerGlobalFnCall } from "./call-globals.js";`,
  `import { lowerBuiltinBindingCall, lowerStaticGlobalFnCall } from "./call-ident-builtins.js";`,
  `import { lowerIslandCall } from "./call-island.js";`,
  `import { lowerMemberMethodCall } from "./call-method.js";`,
];
const DHEAD = `/* lowerCallInner: the call dispatch, one lowerer per run of callee forms,
 * called in order. The forms live in siblings: call-early.ts (the prologue and
 * the forms ahead of every intrinsic), call-globals.ts (console, the global
 * functions, the static conversions), call-island.ts (island and
 * checked-dynamic calls), call-ident-builtins.ts (builtin bindings and stdlib
 * globals called by name), call-declared.ts (declared functions by name or
 * through a member), call-method.ts (method calls) and call-value.ts (the
 * callee as a value); call-callee.ts names the callee shapes. */`;
out["call-inner.ts"] = `${DHEAD}\n${[...importsFor(dispText), ...sib].join("\n")}\n\n${dispText}\n`;

// Self-check, before writing: rebuild lowerCallInner's old body from the new files' TEXT
// (each call replaced by its callee's body re-indented, the predicate guards back to
// their base text) and require it to equal the base body with exactly the declared EDITS.
{
  const fnBody = (f) => {
    const t = out[f.file];
    const head = sig(f.fnName, f.params, f.fall ? "IrExpr | undefined" : "IrExpr");
    const at = t.split(`\n${head}\n`);
    if (at.length !== 2) throw new Error(`ci1: ${f.fnName} not found once in ${f.file}`);
    const rest = at[1].split("\n");
    let lines = rest.slice(0, rest.indexOf("}"));
    if (f.fall) {
      if (lines.at(-1) !== "  return undefined;") throw new Error(`ci1: ${f.fnName} epilogue`);
      lines = lines.slice(0, -1);
    }
    return lines.map((s) => (s === "" ? s : " ".repeat(f.by) + s));
  };
  const dt = out["call-inner.ts"].split("\n");
  const start = dt.indexOf(S(100));
  if (start < 0 || dt.indexOf(S(100), start + 1) >= 0) throw new Error("ci1: lowerCallInner head not found once");
  const got = [];
  let k = start + 1;
  const takeCall = (lines) => {
    for (const s of lines) {
      if (dt[k] !== s) throw new Error(`ci1: dispatcher line ${k + 1} is ${JSON.stringify(dt[k])}, expected ${JSON.stringify(s)}`);
      k++;
    }
  };
  for (let i = 101; i <= 1807;) {
    if (CALLS[i]) {
      const [end, lines] = CALLS[i];
      takeCall(lines);
      const ids = HOLDS[i];
      // Base lines of the entry not inside an extracted run (the guard and close of
      // the two predicate arms) come back from the base text itself.
      let j = i;
      for (const id of ids) {
        const f = byId[id];
        for (; j < f.body[0]; j++) got.push(base[j - 1]);
        got.push(...fnBody(f));
        j = f.body[1] + 1;
      }
      for (; j <= end; j++) got.push(base[j - 1]);
      i = end + 1;
      continue;
    }
    got.push(dt[k]);
    k++;
    i++;
  }
  // The only base lines restored from base above are the two predicate guards and closes.
  const restored = [864, 1184, 1436, 1668];
  for (const [n, [end]] of Object.entries(CALLS)) {
    for (let j = Number(n); j <= end; j++) {
      if (!HOLDS[n].some((id) => j >= byId[id].body[0] && j <= byId[id].body[1]) && !restored.includes(j)) {
        throw new Error(`ci1: base line ${j} is neither moved nor a declared guard`);
      }
    }
  }
  const want = range(101, 1807);
  const g = got.join("\n");
  const w = want.join("\n");
  if (g !== w) {
    const gs = g.split("\n");
    const ws = w.split("\n");
    const d = gs.findIndex((s, i) => s !== ws[i]);
    throw new Error(`ci1: reconstruction differs at base line ${101 + d}: ${JSON.stringify(gs[d])} vs ${JSON.stringify(ws[d])}`);
  }
  // The predicates evaluate exactly the guards they replace.
  const cc = out["call-callee.ts"];
  if (!cc.includes("  return ts.isIdentifier(expr.expression);") || base[863] !== "    if (ts.isIdentifier(expr.expression)) {") throw new Error("ci1: ident predicate");
  if (!cc.includes("  return ts.isPropertyAccessExpression(expr.expression);") || base[1435] !== "    if (ts.isPropertyAccessExpression(expr.expression)) {") throw new Error("ci1: member predicate");
}

// Stale comments elsewhere that name calls/call-inner.ts for code now in a sibling
// (each exactly once).
const P_ = "packages/compiler/src";
const REPOINTS = [
  [`${P_}/backend/wasm/assembler/promise/dyn-adopt.ts`,
    "   * (lowering/calls/call-inner.ts), which is what makes",
    "   * (lowering/calls/call-method.ts), which is what makes"],
  [`${P_}/backend/wasm/assembler/expr/libcall/errors-regex.ts`,
    "(`mystery(arg())`), lowering/calls/call-inner.ts\n          // ambientUndefVarRootOf's check at the TOP of lowerCallInner\n",
    "(`mystery(arg())`), lowering/calls/call-early.ts\n          // ambientUndefVarRootOf's check near the TOP of lowerCallInner\n"],
  [`${P_}/backend/wasm/assembler/expr/libcall/errors-regex.ts`,
    "ambientUndefinedFnSymbolOf shortcut in lowering/calls/call-inner.ts\n",
    "ambientUndefinedFnSymbolOf shortcut in lowering/calls/call-declared.ts\n"],
  [`${P_}/frontend/declared-dynamic.ts`,
    " * call lowering (lowering/calls/call-inner.ts) routes",
    " * call lowering (lowering/calls/call-island.ts) routes"],
  [`${P_}/frontend/lowering/lower-dgram.ts`,
    "one entry in calls/call-inner.ts's\n * intrinsic chain",
    "one entry in calls/call-method.ts's\n * intrinsic chain"],
  [`${P_}/frontend/lowering/lower-test.ts`,
    "one entry in calls/call-inner.ts's\n * intrinsic chain",
    "one entry in calls/call-method.ts's\n * intrinsic chain"],
  [`${P_}/frontend/lowering/server/net-server.ts`,
    " * entry in calls/call-inner.ts's intrinsic chain",
    " * entry in calls/call-method.ts's intrinsic chain"],
  [`${P_}/frontend/lowering/modules/globals-storageless.ts`,
    "(exprs/expr-inner.ts and calls/call-inner.ts claim them)",
    "(exprs/expr-inner.ts and calls/call-early.ts claim them)"],
  [`${P_}/frontend/lowering/server/property.ts`,
    "the CALL forms lower in calls/call-inner.ts (guarded",
    "the CALL forms lower in calls/call-early.ts (guarded"],
  [`${P_}/frontend/lowering/surfaces/island.ts`,
    "parseInt and isNaN are STATIC (calls/call-inner.ts →",
    "parseInt and isNaN are STATIC (calls/call-ident-builtins.ts →"],
  [`${P_}/ir/nodes/types.ts`,
    "   * first (lowering/calls/call-inner.ts). */",
    "   * first (lowering/calls/call-value.ts). */"],
  [`${P_}/frontend/lowering/server/http-req.ts`,
    "(the calls/call-inner.ts streamUndefCall precedent's",
    "(the calls/call-early.ts streamUndefCall precedent's"],
];
const pending = new Map();
for (const [file, from, to] of REPOINTS) {
  const t = pending.get(file) ?? fs.readFileSync(file, "utf8");
  if (t.split(from).length !== 2) throw new Error(`ci1: repoint anchor not found exactly once in ${file}: ${JSON.stringify(from)}`);
  pending.set(file, t.replace(from, () => to));
}
// Each repointed code location really is in the sibling it now names.
const NAMES = [
  ["call-method.ts", "lowerPromiseRejectCall(L, expr, expr.expression)"],
  ["call-early.ts", "ambientUndefVarRootOf(L, expr)"],
  ["call-declared.ts", "ambientUndefinedFnSymbolOf(L, expr.expression)"],
  ["call-island.ts", "declaredOverDynamic("],
  ["call-method.ts", "L.lowerDgramMethodCall(expr, expr.expression)"],
  ["call-method.ts", "L.lowerTestMethodCall(expr, expr.expression)"],
  ["call-method.ts", "L.lowerServerMethodCall(expr, expr.expression)"],
  ["call-early.ts", "nullishValueUnitOf(L, recvSym)"],
  ["call-early.ts", "http2.streamUndefCall"],
  ["call-ident-builtins.ts", "fn: \"num.parseInt\""],
  ["call-value.ts", "callee.type.rest === true"],
];
for (const [f, needle] of NAMES) if (!out[f].includes(needle)) throw new Error(`ci1: ${needle} not in ${f}`);

for (const [f, t] of Object.entries(out)) {
  const n = t.split("\n").length - 1;
  if (n > 700) throw new Error(`ci1: ${f} would have ${n} lines`);
}
for (const f of Object.keys(out)) if (f !== "call-inner.ts" && fs.existsSync(`${dir}/${f}`)) throw new Error(`ci1: ${f} exists`);
for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
for (const [file, t] of pending) fs.writeFileSync(file, t);
fs.writeFileSync(ESLINT, eslintText.replace(PENDING, ""));
console.log(`ci1: wrote ${Object.keys(out).join(", ")}`);
