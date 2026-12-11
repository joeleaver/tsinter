// BN1: refactor exprs/binary.ts (lowerBinary, one ~942-line function) into per-operator-family
// lowerers. Each extracted arm's body is copied verbatim, de-indented only; the dispatcher keeps
// every guard in the original order and returns the lowerer's answer under it. Every extracted
// arm ends the dispatch on its own (a return, or a never-returning refusal), so no arm falls
// through and every lowerer returns IrExpr.
// Run from the repo root: node tools/split/bn1-binary.mjs
// Input must be binary.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "5da50e41fdaf200586457cd93282894c8138cf56";
const dir = "packages/compiler/src/frontend/lowering/exprs";
const blob = execFileSync("git", ["hash-object", `${dir}/binary.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 942-line function (lowerBinary); cut in a later refactor unit, not a pure move
  "frontend/lowering/exprs/binary.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/binary-assign.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("bn1: already applied");
    process.exit(0);
  }
  throw new Error(`bn1: binary.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
const src = fs.readFileSync(`${dir}/binary.ts`, "utf8").split("\n");
const L = (n) => src[n - 1];
const expect = (n, text) => {
  if (L(n) !== text) throw new Error(`bn1: anchor line ${n} is ${JSON.stringify(L(n))}, expected ${JSON.stringify(text)}`);
};
const dedent = (by) => (s) => {
  const pad = " ".repeat(by);
  if (s === "") return s;
  if (!s.startsWith(pad)) throw new Error(`bn1: indent ${by}: ${s}`);
  return s.slice(by);
};
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(L(i)); return o; };

// Anchors: the function head, every guard and close this codemod cuts at.
expect(39, "export function lowerBinary(L: Lowerer, expr: ts.BinaryExpression): IrExpr {");
expect(40, "    const loc = locOf(expr);");
expect(41, "    const op = expr.operatorToken.kind;");
expect(43, "    if (op === ts.SyntaxKind.EqualsToken || (op >= ts.SyntaxKind.FirstCompoundAssignment && op <= ts.SyntaxKind.LastCompoundAssignment)) {");
expect(243, "    if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) {");
expect(272, "    if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {");
expect(505, "    if (op === ts.SyntaxKind.QuestionQuestionToken) {");
expect(551, "    let left = L.lowerExpr(expr.left);");
expect(567, `    if (left.type.kind === "dyn" || right.type.kind === "dyn") {`);
expect(746, "    // Operators over 'any' execute in the island with JS-exact semantics");
expect(750, `    if (left.type.kind === "jsval" || right.type.kind === "jsval") {`);
expect(781, `    if (left.type.kind === "bigint" || right.type.kind === "bigint") {`);
expect(785, `    const bothNum = left.type.kind === "f64" && right.type.kind === "f64";`);
expect(788, "    switch (op) {");
expect(979, "    L.unsupported(\"SC1090\", expr, `operator '${ts.tokenToString(op) ?? ts.SyntaxKind[op]}'`);");
expect(980, "  }");
expect(981, "");
for (const n of [242, 271, 504, 745, 780]) expect(n, "    }");

const P = {
  expr: "expr: ts.BinaryExpression",
  op: "op: ts.SyntaxKind",
  loc: "loc: SrcLoc",
  left: "left: IrExpr",
  right: "right: IrExpr",
};
// arm: [id, fnName, file, commentStart|null, guard, close, params, header (when commentStart is null)]
// Each arm's guard is one line; its body is guard+1 .. close-1, de-indented by 4.
const arms = [
  ["as", "lowerAssignmentExpr", "assign", null, 43, 242, ["expr", "op", "loc"],
    "// `x = e` and the compound assignments in VALUE position: the variable,\n// module-property, member and destructuring targets that yield a value;\n// everything else refuses."],
  ["le", "lowerLooseEquality", "static", null, 243, 271, ["expr", "op", "loc"],
    "// `==` / `!=`: the loose null compare, then same-kind loose equality\n// (which IS strict equality); mixed kinds refuse."],
  ["lg", "lowerLogicalAndOr", "logical", null, 272, 504, ["expr", "op", "loc"],
    "// `&&` / `||` in VALUE position: JS value semantics, the result an\n// operand value."],
  ["dy", "lowerDynBinary", "dynamic", null, 567, 745, ["expr", "op", "loc", "left", "right"],
    "// Operators with a checked-dynamic (dyn) operand, both operands already\n// lowered."],
  ["js", "lowerJsvalBinary", "dynamic", 746, 750, 780, ["expr", "op", "loc", "left", "right"]],
];
const tail = {
  fnName: "lowerStaticBinary", file: "static", start: 785, end: 979, params: ["expr", "op", "loc", "left", "right"],
  header: "// Operators over two typed (static) operands: arithmetic, the bitwise\n// six, strict equality and ordering; anything else refuses.",
};
const sig = (fnName, params) => {
  const ps = params.map((p) => P[p]);
  const one = `export function ${fnName}(L: Lowerer, ${ps.join(", ")}): IrExpr {`;
  if (one.length <= 110) return one;
  return [`export function ${fnName}(`, "  L: Lowerer,", ...ps.map((p) => `  ${p},`), "): IrExpr {"].join("\n");
};
const files = {};
const add = (f, s) => ((files[f] ??= []).push(s));
const calls = {};
for (const [id, fnName, file, c, g, close, params, header] of arms) {
  const body = range(g + 1, close - 1).map(dedent(4));
  const comment = c !== null ? range(c, g - 1).map(dedent(4)) : header.split("\n");
  add(file, [...comment, sig(fnName, params), ...body, "}"].join("\n"));
  calls[g] = { id, fnName, c, g, close, args: ["L", ...params].join(", ") };
}
{
  const body = range(tail.start, tail.end).map(dedent(2));
  add(tail.file, [...tail.header.split("\n"), sig(tail.fnName, tail.params), ...body, "}"].join("\n"));
  tail.args = ["L", ...tail.params].join(", ");
}

// Imports: the base file's import block, each name kept in a file whose code (line comments
// stripped) uses it.
const importBlock = range(2, 37).join("\n");
const imports = [];
for (const m of importBlock.matchAll(/import\s+(type\s+)?(\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)";/g)) {
  const [, typeOnly, , star, names, from] = m;
  imports.push({ typeOnly: !!typeOnly, star, names: names ? names.split(",").map((s) => s.trim()).filter(Boolean) : null, from });
}
if (imports.length !== 20) throw new Error(`bn1: parsed ${imports.length} imports, expected 20`);
const code = (text) => text.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
const fmtImport = (kw, names, from) =>
  names.length > 4 ? `${kw} {\n${names.map((n) => `  ${n},`).join("\n")}\n} from "${from}";` : `${kw} { ${names.join(", ")} } from "${from}";`;
// extra: names a file needs that the base import block did not list (from -> names)
const importsFor = (text, extra = {}) => {
  const t = code(text);
  const out = [];
  for (const im of imports) {
    if (im.star) {
      if (new RegExp(`\\b${im.star}\\.`).test(t)) out.push(`import * as ${im.star} from "${im.from}";`);
      continue;
    }
    const used = im.names.filter((n) => new RegExp(`\\b${n}\\b`).test(t));
    for (const n of extra[im.from] ?? []) if (!used.includes(n)) used.push(n);
    if (!used.length) continue;
    // the base list's order (ASCII-sorted in ir/nodes' case); an added name takes its ASCII place
    if ((extra[im.from] ?? []).length) used.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    else used.sort((a, b) => im.names.indexOf(a) - im.names.indexOf(b));
    out.push(fmtImport(im.typeOnly ? "import type" : "import", used, im.from));
  }
  return out;
};
const HEAD = {
  assign: "/* Assignment operators in VALUE position (exprs/binary.ts's lowerBinary\n * dispatches here). */",
  logical: "/* The logical operators `&&` / `||` in VALUE position (exprs/binary.ts's\n * lowerBinary dispatches here). */",
  dynamic: "/* Binary operators over the dynamic worlds: a checked-dynamic (dyn) operand,\n * or an island ('any', jsval) operand (exprs/binary.ts's lowerBinary\n * dispatches here). */",
  static: "/* Binary operators over typed operands: loose equality, and the arithmetic,\n * bitwise, strict-equality and ordering operators over two lowered static\n * operands (exprs/binary.ts's lowerBinary dispatches here). */",
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  // SrcLoc (the parameter type of `loc`) is new to these files; it joins the ir/nodes import.
  const imp = importsFor(text, { "../../../ir/nodes.js": ["SrcLoc"] });
  out[`binary-${f}.ts`] = `${HEAD[f]}\n${imp.join("\n")}\n\n${text}\n`;
}

// Dispatcher.
const POINT = {
  as: "    // `x = e` / `x op= e` in value position (binary-assign.ts).",
  le: "    // `==` / `!=` (binary-static.ts).",
  lg: "    // `&&` / `||` in value position (binary-logical.ts).",
  dy: "    // A checked-dynamic operand (binary-dynamic.ts).",
  js: "    // An island ('any') operand: the engine computes (binary-dynamic.ts).",
};
const body = [];
let i = 40;
while (i <= 980) {
  if (i === tail.start) {
    body.push("    // Two typed operands (binary-static.ts).");
    body.push(`    return ${tail.fnName}(${tail.args});`);
    i = tail.end + 1;
    continue;
  }
  const c = Object.values(calls).find((k) => (k.c ?? k.g) === i);
  if (c) {
    body.push(POINT[c.id]);
    body.push(L(c.g));
    body.push(`      return ${c.fnName}(${c.args});`);
    body.push(L(c.close));
    i = c.close + 1;
    continue;
  }
  body.push(L(i));
  i++;
}
// The one stale pointer left in the dispatcher: the dyn arms no longer sit below it.
const STALE = "    // is the same \\$dyn value — the dyn arms below answer the pair.";
const FRESH = "    // is the same \\$dyn value — the dyn arms (binary-dynamic.ts) answer the pair.";
{
  const hits = body.filter((l) => l === STALE).length;
  if (hits !== 1) throw new Error(`bn1: stale dyn-arms pointer found ${hits} times`);
  body[body.indexOf(STALE)] = FRESH;
}
const dispText = [L(39), ...body].join("\n");
const sib = [
  `import { lowerAssignmentExpr } from "./binary-assign.js";`,
  `import { lowerDynBinary, lowerJsvalBinary } from "./binary-dynamic.js";`,
  `import { lowerLogicalAndOr } from "./binary-logical.js";`,
  `import { lowerLooseEquality, lowerStaticBinary } from "./binary-static.js";`,
];
const DHEAD = `/* Binary operators (lowerBinary). The dispatcher keeps each operator
 * family's guard in order; the lowerings live in siblings:
 * binary-assign.ts (assignment in value position), binary-logical.ts
 * (\`&&\` / \`||\`), binary-dynamic.ts (dyn and island operands) and
 * binary-static.ts (loose equality and the typed-operand operators). */`;
out["binary.ts"] = `${DHEAD}\n${[...importsFor(dispText), ...sib].join("\n")}\n\n${dispText}\n`;

// Verify before writing: the extracted bodies, de-indent undone and taken in call order, are
// exactly the base lines they replaced.
{
  const fileText = Object.values(files).flat().join("\n");
  for (const [, , , c, g, close] of arms) {
    const want = range(g + 1, close - 1).map(dedent(4)).join("\n");
    if (!fileText.includes(want)) throw new Error(`bn1: body of arm at ${g} not found verbatim`);
    if (c !== null && !fileText.includes(range(c, g - 1).map(dedent(4)).join("\n"))) throw new Error(`bn1: comment at ${c} lost`);
  }
  if (!files[tail.file].join("\n").includes(range(tail.start, tail.end).map(dedent(2)).join("\n"))) throw new Error("bn1: tail lost");
}
for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
{
  const e = fs.readFileSync(ESLINT, "utf8");
  if (e.split(PENDING).length !== 2) throw new Error("bn1: SIZE_PENDING entry not found exactly once");
  fs.writeFileSync(ESLINT, e.replace(PENDING, ""));
}
for (const f of Object.keys(out)) {
  const n = fs.readFileSync(`${dir}/${f}`, "utf8").split("\n").length - 1;
  if (n > 700) throw new Error(`bn1: ${f} has ${n} lines`);
}
console.log(`bn1: wrote ${Object.keys(out).join(", ")}`);
