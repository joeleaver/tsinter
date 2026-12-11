// NW1: refactor classes/new.ts (lowerNew, one ~1087-line function) into per-form
// lowerers. Each extracted arm's body is copied verbatim and de-indented only; the
// dispatcher keeps every guard in the original order and calls the lowerer under it.
// Arms may fall through: each lowerer ends `return undefined;` and the dispatcher
// returns its answer only when there is one, so control flow is unchanged.
// Non-verbatim pieces (all named here):
//  - the two callee guards become type predicates over the same expression
//    (new-callee.ts: isNewThroughMember, isNewOfIdentifier), so the narrowing the
//    arm bodies relied on reaches the lowerers through their parameter types;
//  - two comments in moved code that said "classBySymbol below" now say "in lowerNew";
//  - comments in four other files that named classes/new.ts name the sibling now
//    holding the code they mean (REPOINTS).
// Run from the repo root: node tools/split/nw1-new.mjs
// Input must be new.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "5c9f2fad56e66a205ef863156ffee3441a4cc546";
const dir = "packages/compiler/src/frontend/lowering/classes";
const blob = execFileSync("git", ["hash-object", `${dir}/new.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1089-line function (lowerNew); split in unit X1, not a pure move
  "frontend/lowering/classes/new.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/new-builtins.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("nw1: already applied");
    process.exit(0);
  }
  throw new Error(`nw1: new.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
// The SIZE_PENDING entry is checked before anything is computed or written.
const eslintText = fs.readFileSync(ESLINT, "utf8");
if (eslintText.split(PENDING).length !== 2) throw new Error("nw1: SIZE_PENDING entry not found exactly once");

const base = fs.readFileSync(`${dir}/new.ts`, "utf8").split("\n");
const expect = (n, text) => {
  if (base[n - 1] !== text) throw new Error(`nw1: anchor line ${n} is ${JSON.stringify(base[n - 1])}, expected ${JSON.stringify(text)}`);
};
// Comment edits inside lowerNew's body (each checked against the base line).
const EDITS = [
  [280, "      // a user's own `class URL` resolves through classBySymbol below).",
    "      // a user's own `class URL` resolves through classBySymbol in lowerNew)."],
  [445, "      // resolves through classBySymbol below).", "      // resolves through classBySymbol in lowerNew)."],
];
const src = [...base];
for (const [n, from, to] of EDITS) {
  expect(n, from);
  src[n - 1] = to;
}
const L = (n) => src[n - 1];
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(L(i)); return o; };
const ded = (by) => (s) => {
  if (s === "") return s;
  if (!s.startsWith(" ".repeat(by))) throw new Error(`nw1: indent ${by}: ${s}`);
  return s.slice(by);
};

// Anchors: the function head and close, every guard, block and comment cut at.
expect(1, "/* `new` expressions (lowerNew). */");
expect(32, "");
expect(33, "export function lowerNew(L: Lowerer, expr: ts.NewExpression): IrExpr {");
expect(65, "    // `new events.EventEmitter()` — the namespace-member (and CJS");
expect(68, "    if (ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name)) {");
expect(188, "    }");
expect(189, "    // `new http.Server([options][, handler])` — the constructor spelling");
expect(205, "    if (ts.isIdentifier(expr.expression)) {");
expect(209, "      const symbol = L.resolveValueSymbol(expr.expression);");
expect(210, "      // `new Error(msg?)` (and TypeError/RangeError/SyntaxError): the");
expect(447, "      if (bytesNew) return bytesNew;");
expect(448, "      const info =");
expect(460, "      }");
expect(461, "      // `new Map<K, V>()`: the lib Map constructor. The SEEDED forms: an");
expect(598, "      }");
expect(599, "      // `new Set<T>()`: Map's sibling. The SEEDED form lowers for any");
expect(803, "      }");
expect(804, "      // `new AsyncLocalStorage()` (node:async_hooks): a fresh store id —");
expect(877, "      }");
expect(878, "      // The lib fence's CONSTRUCTOR chokepoint: `new` of any other");
expect(932, "      }");
expect(933, "    }");
expect(934, "    // `new crypto.X509Certificate(data)` — the Dirent-style data record:");
expect(946, "    {");
expect(1019, "    }");
expect(1020, "    // `new X(...)` through a class VALUE (a classval-typed binding, array");
expect(1028, "    {");
expect(1095, "    }");
expect(1096, "    // Declared-but-unlowered stdlib classes (fallback surface: the");
expect(1118, `    L.unsupported("SC1090", expr, "constructing values other than classes declared in the program");`);
expect(1119, "  }");
expect(1120, "");
if (base.length !== 1120) throw new Error(`nw1: base has ${base.length} lines`);

const P = {
  member: "expr: NewThroughMember",
  ident: "expr: NewOfIdentifier",
  plain: "expr: ts.NewExpression",
  symbol: "symbol: ts.Symbol | null",
  loc: "loc: SrcLoc",
};
const sig = (fnName, params) => {
  const ps = params.map((p) => P[p]);
  const one = `export function ${fnName}(L: Lowerer, ${ps.join(", ")}): IrExpr | undefined {`;
  if (one.length <= 110) return one;
  return [`export function ${fnName}(`, "  L: Lowerer,", ...ps.map((p) => `  ${p},`), "): IrExpr | undefined {"].join("\n");
};
// Extracted arms: body lines [from, to] de-indented by 4, closed by `return undefined;`.
// doc: [start, end] of a base comment moved as the function's doc (de-indented by 4);
// otherwise a fresh header.
const arms = [
  { id: "member", fnName: "lowerNewThroughMember", file: "indirect", body: [69, 187],
    params: ["member", "loc"],
    header: "// `new a.B(...)` through a member: a builtin emitter or stream class reached\n// through its module namespace, a user namespace's class, an ambient\n// namespace's undefined read, or a CommonJS export member's class value.\n// Undefined when none of those applies." },
  { id: "builtin", fnName: "lowerBuiltinNew", file: "builtins", body: [210, 447],
    params: ["ident", "symbol", "loc"],
    header: "// `new X(...)` of a runtime-provided or stdlib value class: the builtin\n// errors, EventEmitter, the stream classes, RegExp, URL, URLSearchParams,\n// the Date / FormData / Blob stops, StringDecoder, WeakRef and\n// FinalizationRegistry, the text codecs and the typed arrays. Undefined\n// when the callee is none of them." },
  { id: "arrayMap", fnName: "lowerArrayOrMapNew", file: "collections", body: [461, 598],
    params: ["ident", "symbol", "loc"],
    header: "// `new Object()`, `new Array(...)` and `new Map(...)` of the stdlib classes.\n// Undefined when the callee is none of them." },
  { id: "setFamily", fnName: "lowerSetFamilyNew", file: "collections", body: [599, 803],
    params: ["ident", "symbol", "loc"],
    header: "// `new WeakMap(...)`, `new WeakSet(...)` and `new Set(...)` of the stdlib\n// classes. Undefined when the callee is none of them (or a TypeScript weak\n// table that does not map, which the stdlib fence names)." },
  { id: "async", fnName: "lowerAlsOrPromiseNew", file: "stdlib", body: [804, 877],
    params: ["ident", "symbol", "loc"],
    header: "// `new AsyncLocalStorage()` and `new Promise(executor)`. Undefined when the\n// callee is neither." },
  { id: "fence", fnName: "lowerStdlibCtorFence", file: "stdlib", body: [878, 932],
    params: ["ident", "symbol", "loc"],
    header: "// Any other stdlib constructor: the deprecated `new Buffer(x, encoding)`\n// throwing arm, then the named fence. Undefined when the callee is not a\n// stdlib symbol." },
  { id: "x509", fnName: "lowerX509CertificateNew", file: "stdlib", body: [947, 1018],
    params: ["plain", "loc"], doc: [934, 945] },
  { id: "classval", fnName: "lowerClassValueNew", file: "indirect", body: [1029, 1094],
    params: ["plain", "loc"], doc: [1020, 1027] },
];
const files = {};
const add = (f, s) => ((files[f] ??= []).push(s));
for (const a of arms) {
  const body = range(a.body[0], a.body[1]).map(ded(4));
  const doc = a.doc ? range(a.doc[0], a.doc[1]).map(ded(4)) : a.header.split("\n");
  add(a.file, [...doc, sig(a.fnName, a.params), ...body, "  return undefined;", "}"].join("\n"));
  a.args = ["L", "expr", ...a.params.filter((p) => p === "symbol" || p === "loc")].join(", ");
}
const byId = Object.fromEntries(arms.map((a) => [a.id, a]));

// Dispatcher: each call replaces base lines [key, ENDS[key]].
const call = (indent, varName, a) => [
  `${indent}const ${varName} = ${a.fnName}(${a.args});`,
  `${indent}if (${varName} !== undefined) return ${varName};`,
];
const CALLS = {
  68: [
    "    if (isNewThroughMember(expr)) {",
    ...call("      ", "viaMember", byId.member),
    "    }",
  ],
  210: [
    "      // Errors, emitters, streams and the stdlib value classes (RegExp, URL,",
    "      // Date, StringDecoder, WeakRef, the text codecs, typed arrays):",
    "      // new-builtins.ts.",
    ...call("      ", "builtin", byId.builtin),
  ],
  461: [
    "      // `new Object()`, `new Array(...)`, `new Map(...)` (new-collections.ts).",
    ...call("      ", "arrayOrMap", byId.arrayMap),
  ],
  599: [
    "      // `new WeakMap()`, `new WeakSet(...)`, `new Set(...)` (new-collections.ts).",
    ...call("      ", "setFamily", byId.setFamily),
  ],
  804: [
    "      // `new AsyncLocalStorage()`, `new Promise(executor)` (new-stdlib.ts).",
    ...call("      ", "asyncNew", byId.async),
  ],
  878: [
    "      // Any other stdlib constructor: the lib fence's constructor",
    "      // chokepoint (new-stdlib.ts).",
    ...call("      ", "fenced", byId.fence),
  ],
  934: [
    "    // `new crypto.X509Certificate(data)` (new-stdlib.ts).",
    "    {",
    ...call("      ", "x509", byId.x509),
    "    }",
  ],
  1020: [
    "    // `new X(...)` through a class value (new-indirect.ts).",
    "    {",
    ...call("      ", "viaClassValue", byId.classval),
    "    }",
  ],
};
const ENDS = { 68: 188, 210: 447, 461: 598, 599: 803, 804: 877, 878: 932, 934: 1019, 1020: 1095 };
const body = [L(33)];
const covered = new Array(1121).fill(0);
let i = 34;
while (i <= 1119) {
  if (CALLS[i]) {
    body.push(...CALLS[i]);
    for (let k = i; k <= ENDS[i]; k++) covered[k]++;
    i = ENDS[i] + 1;
    continue;
  }
  if (i === 205) body.push("    if (isNewOfIdentifier(expr)) {");
  else body.push(L(i));
  covered[i]++;
  i++;
}
for (let k = 34; k <= 1119; k++) if (covered[k] !== 1) throw new Error(`nw1: base line ${k} covered ${covered[k]} times`);
const dispText = body.join("\n");

// Imports: the base file's import block, each name kept in a file whose code (comments
// and quoted strings stripped) uses it.
const importBlock = range(2, 31).join("\n");
const imports = [];
for (const m of importBlock.matchAll(/import\s+(type\s+)?(\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)";/g)) {
  const [, typeOnly, , star, names, from] = m;
  imports.push({ typeOnly: !!typeOnly, star, names: names ? names.split(",").map((s) => s.trim()).filter(Boolean) : null, from });
}
if (imports.length !== 30) throw new Error(`nw1: parsed ${imports.length} imports, expected 30`);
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
    for (const n of extra[im.from] ?? []) if (!used.includes(n)) used.push(n);
    if (!used.length) continue;
    out.push(fmtImport(im.typeOnly ? "import type" : "import", used, im.from));
  }
  return out;
};
const calleeTypes = (text) => {
  const names = ["NewOfIdentifier", "NewThroughMember"].filter((n) => new RegExp(`\\b${n}\\b`).test(text));
  return names.length ? [`import type { ${names.join(", ")} } from "./new-callee.js";`] : [];
};
const HEAD = {
  indirect: "/* `new` through an indirect callee: a namespace or module member, or a\n * class value (classes/new.ts's lowerNew dispatches here). */",
  builtins: "/* `new` of the runtime-provided and stdlib value classes: errors,\n * emitters, streams, RegExp, URL, StringDecoder, the text codecs and the\n * typed arrays (classes/new.ts's lowerNew dispatches here). */",
  collections: "/* `new` of the stdlib collections: Object, Array, Map and the Set family\n * (classes/new.ts's lowerNew dispatches here). */",
  stdlib: "/* `new` of the remaining stdlib classes: AsyncLocalStorage, Promise,\n * crypto's X509Certificate, and the stdlib-constructor fence\n * (classes/new.ts's lowerNew dispatches here). */",
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  // SrcLoc (the parameter type of `loc`) is new to these files; it joins the ir/nodes import.
  const imp = [...importsFor(text, { "../../../ir/nodes.js": ["SrcLoc"] }), ...calleeTypes(text)];
  out[`new-${f}.ts`] = `${HEAD[f]}\n${imp.join("\n")}\n\n${text}\n`;
}
out["new-callee.ts"] = `/* The callee shapes lowerNew (classes/new.ts) dispatches on: the narrowed
 * \`new\` expressions its per-form lowerers take. Each predicate is the
 * dispatcher's guard expression for that form. */
import * as ts from "../../ts7/adapter.js";

/** \`new X(...)\`: the callee is a plain identifier. */
export type NewOfIdentifier = ts.NewExpression & { readonly expression: ts.Identifier };

/** \`new a.B(...)\`: the callee is a property access with an identifier name. */
export type NewThroughMember = ts.NewExpression & {
  readonly expression: ts.PropertyAccessExpression & { readonly name: ts.Identifier };
};

export function isNewOfIdentifier(expr: ts.NewExpression): expr is NewOfIdentifier {
  return ts.isIdentifier(expr.expression);
}

export function isNewThroughMember(expr: ts.NewExpression): expr is NewThroughMember {
  return ts.isPropertyAccessExpression(expr.expression) && ts.isIdentifier(expr.expression.name);
}
`;
const sib = [
  `import { isNewOfIdentifier, isNewThroughMember } from "./new-callee.js";`,
  `import { lowerBuiltinNew } from "./new-builtins.js";`,
  `import { lowerArrayOrMapNew, lowerSetFamilyNew } from "./new-collections.js";`,
  `import { lowerClassValueNew, lowerNewThroughMember } from "./new-indirect.js";`,
  `import { lowerAlsOrPromiseNew, lowerStdlibCtorFence, lowerX509CertificateNew } from "./new-stdlib.js";`,
];
const DHEAD = `/* \`new\` expressions (lowerNew). The dispatcher keeps each construction
 * form's guard in order; the lowerings live in siblings: new-indirect.ts
 * (through a namespace or module member, or through a class value),
 * new-builtins.ts (errors, emitters, streams and the stdlib value classes),
 * new-collections.ts (Object, Array, Map and the Set family) and
 * new-stdlib.ts (AsyncLocalStorage, Promise, X509Certificate and the
 * stdlib-constructor fence); new-callee.ts names the callee shapes. */`;
out["new.ts"] = `${DHEAD}\n${[...importsFor(dispText), ...sib].join("\n")}\n\n${dispText}\n`;

// Verify before writing: every extracted body (de-indent undone) and moved doc comment
// is exactly the base lines it replaced.
{
  const all = Object.values(files).flat().join("\n");
  for (const a of arms) {
    if (!all.includes(range(a.body[0], a.body[1]).map(ded(4)).join("\n"))) throw new Error(`nw1: body of ${a.id} not found verbatim`);
    if (a.doc && !all.includes(range(a.doc[0], a.doc[1]).map(ded(4)).join("\n"))) throw new Error(`nw1: doc of ${a.id} lost`);
  }
}

// Stale comments elsewhere that name classes/new.ts for code now in a sibling (each exactly once).
const REPOINTS = [
  ["packages/compiler/src/backend/wasm/fs-ladders.ts",
    " * is UNREACHABLE BY CONSTRUCTION here (classes/new.ts refuses\n",
    " * is UNREACHABLE BY CONSTRUCTION here (classes/new-builtins.ts refuses\n"],
  ["packages/compiler/src/frontend/lowering/modules/global-initializers.ts",
    " * object classes/new.ts builds. */",
    " * object classes/new-collections.ts builds. */"],
  ["packages/compiler/src/frontend/types/map-type.ts",
    "    // opaque stand-in (classes/new.ts), not a typed table.",
    "    // opaque stand-in (classes/new-collections.ts), not a typed table."],
  ["packages/compiler/src/frontend/lowering/containers/map-seed.ts",
    "   * just the pair-literal form classes/new.ts handles inline. Desugars to a\n",
    "   * just the pair-literal form classes/new-collections.ts handles inline.\n   * Desugars to a\n"],
];
const repointed = REPOINTS.map(([file, from, to]) => {
  const t = fs.readFileSync(file, "utf8");
  if (t.split(from).length !== 2) throw new Error(`nw1: repoint anchor not found exactly once in ${file}`);
  return [file, t.replace(from, to)];
});
for (const [f, t] of Object.entries(out)) {
  const n = t.split("\n").length - 1;
  if (n > 700) throw new Error(`nw1: ${f} would have ${n} lines`);
}

for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
for (const [file, t] of repointed) fs.writeFileSync(file, t);
fs.writeFileSync(ESLINT, eslintText.replace(PENDING, ""));
console.log(`nw1: wrote ${Object.keys(out).join(", ")}`);
