// OL1: refactor exprs/object-literal.ts (lowerObjectLiteralCore, one ~1240-line
// function) into its phases and per-member lowerers. Each extracted body is the base
// lines copied verbatim and de-indented only; the core keeps every guard in the
// original order and calls the extracted code under it.
// How control flow is kept:
//  - an arm of the property loop becomes a void lowerer; a `continue` of that loop
//    inside it becomes `return;` (the core's own `continue;` after the call stays);
//    a `continue` of a loop the lowerer itself contains is untouched;
//  - the index-signature merge path may fall through: it returns `IrExpr | undefined`
//    and the core returns its answer only when there is one;
//  - the type resolution reassigns `tsType` and `mapped`; it returns both and the core
//    reads them as consts (neither is assigned after it);
//  - the property loop's shared state (the build target `type`/`shape`, which the core
//    narrows only after the loop, the field map, the accumulators and the
//    shape-mismatch thrower) is one ObjectLiteralBuild record; each lowerer
//    destructures the members it reads under their original names;
//  - the spread arm's `disjointFromEarlier` IIFE becomes a function called in its place;
//  - the core's member syntax-fence loop (base lines 89-153) becomes the void
//    function fenceObjectLiteralMembers, called in its place; its `continue`s are of
//    its own loop and stay.
// Non-verbatim pieces (all named here):
//  - the merge path's guard `shape.indexValue &&` becomes the type predicate
//    `isIndexSignatureShape(shape) &&` (same truth value), so the merge lowering sees
//    `shape.indexValue` defined through its parameter type, as the inline code did;
//  - EDITS: eleven comments whose "above"/"below"/"the property loop" pointed at code
//    that is now in another function name that function;
//  - the file's header comment names the siblings.
// Run from the repo root: node tools/split/ol1-object-literal.mjs
// Input must be object-literal.ts as of the unit's base (blob BASE_BLOB); a second run
// is a no-op. Throws on any drift, and checks before writing that the old body is
// reconstructed exactly from the new files' text.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const BASE_BLOB = "ab37b314af8c6f850f329bb9c665c24115d2e65d";
const dir = "packages/compiler/src/frontend/lowering/exprs";
const blob = execFileSync("git", ["hash-object", `${dir}/object-literal.ts`], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1234-line function (lowerObjectLiteralCore); cut in a later refactor unit, not a pure move
  "frontend/lowering/exprs/object-literal.ts",
`;
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/object-literal-spread.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("ol1: already applied");
    process.exit(0);
  }
  throw new Error(`ol1: object-literal.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
// The SIZE_PENDING entry is checked before anything is computed or written.
const eslintText = fs.readFileSync(ESLINT, "utf8");
if (eslintText.split(PENDING).length !== 2) throw new Error("ol1: SIZE_PENDING entry not found exactly once");

const base = fs.readFileSync(`${dir}/object-literal.ts`, "utf8").split("\n");
if (base.length !== 1290 || base[1289] !== "") throw new Error(`ol1: base has ${base.length} lines`);
const expect = (n, text) => {
  if (base[n - 1] !== text) throw new Error(`ol1: anchor line ${n} is ${JSON.stringify(base[n - 1])}, expected ${JSON.stringify(text)}`);
};

// Declared edits to base lines (each checked against the base text): the comment
// repoints, and the merge path's guard.
const EDITS = [
  [98, "        // name, collision-fenced below). Everything else stays fenced.",
    "        // name, collision-fenced in lowerConditionalSpreadMember). Everything else stays fenced."],
  [107, "        // Spread ORDER is fenced in the field-by-field desugar below, not",
    "        // Spread ORDER is fenced in the field-by-field desugar (lowerSpreadMember), not"],
  [137, "      // symbol the same way), and FOLDABLE computed keys (above).",
    "      // symbol the same way), and FOLDABLE computed keys (the runtime-keyed check in lowerObjectLiteralCore)."],
  [216, "    // generic-callable members) belongs to the drop paths below, and",
    "    // generic-callable members) belongs to the drop paths of lowerPlainMember, and"],
  [405, "      shape.indexValue &&", "      isIndexSignatureShape(shape) &&"],
  [575, "    // member reads narrow away; see the catch in the property loop).",
    "    // member reads narrow away; see the catch in lowerPlainMember)."],
  [647, "        // index-signature merge path above takes any order).",
    "        // index-signature merge path, lowerIndexSignatureMergeLiteral, takes any order)."],
  [811, "            // spread below (GH #148).", "            // spread in lowerSpreadMember (GH #148)."],
  [968, "          // lacking the key builds the literal at its own type (above), so",
    "          // lacking the key builds the literal at its own type (resolveObjectLiteralTarget), so"],
  [1068, "        // JS accessor entries carry no storage (narrowed away above); TS",
    "        // JS accessor entries carry no storage (narrowed away in lowerObjectLiteralCore); TS"],
  [1082, "        const name = propNameText(L, prop.name); // key-form-checked above",
    "        const name = propNameText(L, prop.name); // key-form-checked in fenceObjectLiteralMembers"],
  [1108, "      const name = propNameText(L, prop.name!); // key-form-checked above",
    "      const name = propNameText(L, prop.name!); // key-form-checked in fenceObjectLiteralMembers"],
];
const src = [...base];
for (const [n, from, to] of EDITS) {
  expect(n, from);
  src[n - 1] = to;
}
const S = (n) => src[n - 1];
const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(S(i)); return o; };

// Anchors: the function head and close, every guard, block and comment cut at.
expect(1, "/* Object literals with a static shape (lowerObjectLiteral). */");
expect(44, "");
expect(45, "export function lowerObjectLiteral(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {");
expect(48, "");
expect(49, "function lowerObjectLiteralCore(L: Lowerer, expr: ts.ObjectLiteralExpression): IrExpr {");
expect(85, "    // Syntax fence FIRST: unsupported member forms get their specific");
expect(89, "    for (const prop of expr.properties) {");
expect(153, "    }");
expect(154, "");
expect(155, "    // A fresh literal passed through an identity call (`Object.freeze`)");
expect(313, "    }");
expect(314, "    // The CJS EXPORT-TABLE literal in VALUE position (JS): importers reach");
expect(325, "    ) {");
expect(326, "      const fields: { name: string; value: IrExpr }[] = [];");
expect(346, "      return { kind: \"recordLit\", fields, type: { kind: \"record\", shapeId }, loc };");
expect(347, "    }");
expect(404, "    if (");
expect(409, "    ) {");
expect(410, "      const contributors: IndexMergeContributor[] = [];");
expect(520, "      }");
expect(521, "    }");
expect(576, "    const droppedNames = new Set<string>();");
expect(577, "    for (const prop of expr.properties) {");
expect(578, "      if (ts.isSpreadAssignment(prop)) {");
expect(579, "        const cs = conditionalSpreadOf(prop.expression);");
expect(580, "        if (cs && cs !== \"unsupported\") {");
expect(634, "          continue;");
expect(635, "        }");
expect(653, "        const earlierExplicit = expr.properties.slice(0, expr.properties.indexOf(prop)).filter((p) => !ts.isSpreadAssignment(p));");
expect(654, "        const disjointFromEarlier = ((): boolean => {");
expect(721, "        })();");
expect(741, "        if (srcType?.kind === \"union\") {");
expect(889, "          continue;");
expect(890, "        }");
expect(1065, "        continue;");
expect(1066, "      }");
expect(1067, "      if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {");
expect(1102, "        continue;");
expect(1103, "      }");
expect(1104, "      if (isIteratorLiteralMember(L, prop)) {");
expect(1107, "      }");
expect(1247, "    }");
expect(1288, "    return { kind: \"recordLit\", fields, type, loc };");
expect(1289, "  }");

// The loop-continue lines each lowerer turns into `return;`, and the continues of
// loops the lowerer contains (kept).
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

// The member lowerers' shared record, in declaration order.
const CX = ["expr", "tsType", "type", "shape", "fieldTypes", "fields", "conditionalNames", "droppedNames", "shapeMismatch"];
const PL = "L: Lowerer";
const PX = "cx: ObjectLiteralBuild";

// Extracted functions. body: base lines [a, b]; indent: de-indent; ret: loop continues
// that become `return;`; keep: continues of the lowerer's own loops; calls: base line
// → [end, call lines at the base's absolute indentation].
const FN = {
  fence: {
    name: "fenceObjectLiteralMembers", file: "object-literal.ts", exported: false,
    body: [89, 153], indent: 2, ret: [], keep: [111],
    params: [PL, "expr: ts.ObjectLiteralExpression"], ret_t: "void",
    doc: [
      "// The literal's syntax fence (lowerObjectLiteralCore runs it before resolving",
      "// the literal's type): the member forms the lowering below does not model are",
      "// refused by name, and `this` in accessor and method bodies is rejected.",
    ],
  },
  target: {
    name: "resolveObjectLiteralTarget", file: "object-literal-target.ts",
    body: [155, 313], indent: 2, ret: [], keep: [],
    params: [PL, "expr: ts.ObjectLiteralExpression"], ret_t: "ObjectLiteralTarget",
    epilogue: ["  return { tsType, mapped };"],
    doc: [
      "/** The type an object literal builds at (lowerObjectLiteralCore's step after",
      " * the syntax fence): the checker type the literal is lowered against, and its",
      " * mapping — the contextual slot's, or the literal's own where the context",
      " * cannot hold it. `mapped` is null when neither maps. */",
    ],
  },
  cjs: {
    name: "lowerCjsExportTableLiteral", file: "object-literal-cjs.ts",
    body: [326, 346], indent: 4, ret: [], keep: [328, 330, 338, 339],
    params: [PL, "expr: ts.ObjectLiteralExpression", "loc: SrcLoc"], ret_t: "IrExpr",
    doc: [
      "// A JavaScript CJS export-table literal in value position (the core's guard",
      "// names the case): a record of exactly the plain fields whose values lower,",
      "// in canonical field order.",
    ],
  },
  merge: {
    name: "lowerIndexSignatureMergeLiteral", file: "object-literal-index-merge.ts",
    body: [410, 520], indent: 4, ret: [], keep: [451, 463, 477, 499],
    params: [PL, "expr: ts.ObjectLiteralExpression", "type: IrType & { kind: \"record\" }", "shape: IndexSignatureShape", "loc: SrcLoc"],
    ret_t: "IrExpr | undefined", epilogue: ["  return undefined;"],
    doc: [
      "// A pure index-signature target with spreads or runtime-keyed properties (the",
      "// core's guard names the case): ONE interned merge-helper call over the",
      "// literal's contributors in order. Undefined when a member is none of the",
      "// forms the merge takes (the core then keeps to the field-by-field desugar).",
    ],
  },
  spread: {
    name: "lowerSpreadMember", file: "object-literal-spread.ts", cx: true,
    body: [579, 1064], indent: 6, ret: [634, 889], keep: [927, 942, 965],
    params: [PL, PX, "prop: ts.SpreadAssignment"], ret_t: "void",
    doc: [
      "// A spread member of the field-by-field desugar: a conditional spread",
      "// (lowerConditionalSpreadMember), a spread of an optional record",
      "// (lowerUnionSourceSpread), or the field-by-field copy of a known record shape.",
    ],
  },
  cond: {
    name: "lowerConditionalSpreadMember", file: "object-literal-spread-arms.ts", cx: true,
    body: [581, 633], indent: 8, ret: [], keep: [],
    params: [PL, PX, "prop: ts.SpreadAssignment", "cs: ConditionalSpread"], ret_t: "void",
    doc: [
      "// `...(c ? { k: v } : {})` in the field-by-field desugar: one conditional",
      "// field at the spread's own position.",
    ],
  },
  disjoint: {
    name: "spreadDisjointFromEarlier", file: "object-literal-spread-arms.ts", cx: true,
    body: [655, 720], indent: 8, ret: [], keep: [707],
    params: [PL, PX, "prop: ts.SpreadAssignment", "earlierExplicit: Exclude<ts.ObjectLiteralElementLike, ts.SpreadAssignment>[]"], ret_t: "boolean",
    doc: [
      "// Whether a record spread after explicit properties builds exactly what JS",
      "// does (lowerSpreadMember's order fence): it overwrites none of them, and the",
      "// literal's JS key order is the target shape's.",
    ],
  },
  union: {
    name: "lowerUnionSourceSpread", file: "object-literal-spread-arms.ts", cx: true,
    body: [742, 888], indent: 8, ret: [], keep: [789, 794, 808],
    params: [PL, PX, "prop: ts.SpreadAssignment", "srcNode: ts.Expression", "srcLowered: IrExpr | null",
      "srcType: IrType & { kind: \"union\" }"], ret_t: "void",
    doc: [
      "// A spread of a record-or-unit union source (`...options.installConfig`, a",
      "// `Partial<X> | undefined`): each target field becomes `present ? extracted :",
      "// earlier` (lowerSpreadMember's comment above its call has the rule).",
    ],
  },
  accessor: {
    name: "lowerAccessorMember", file: "object-literal-build.ts", cx: true,
    body: [1068, 1101], indent: 6, ret: [1080], keep: [],
    params: [PL, PX, "prop: ts.GetAccessorDeclaration | ts.SetAccessorDeclaration"], ret_t: "void",
    doc: [
      "// A get/set accessor member of the field-by-field desugar: its closure fills",
      "// the shape's reserved %get:/%set: slot.",
    ],
  },
  plain: {
    name: "lowerPlainMember", file: "object-literal-build.ts", cx: true,
    body: [1108, 1246], indent: 4, ret: [1142, 1164, 1218, 1228], keep: [],
    params: [PL, PX, "prop: ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration"],
    ret_t: "void",
    doc: [
      "// A data member of the field-by-field desugar (`k: v`, shorthand `k`, or a",
      "// method): its value lowers into the target field, an overflow entry, or one",
      "// of the drop paths that store nothing.",
    ],
  },
  core: {
    name: "lowerObjectLiteralCore", file: "object-literal.ts", core: true,
    body: [50, 1288], indent: 0, ret: [], keep: [1065, 1102, 1106, 1269, 1282],
  },
};
// Call sites: in each function, base line → [last base line replaced, call lines
// (absolute indentation)].
const CALLS = {
  core: {
    89: [153, ["    fenceObjectLiteralMembers(L, expr);"]],
    155: [313, [
      "    // The type the literal builds at: its slot's or its own (object-literal-target.ts).",
      "    const { tsType, mapped } = resolveObjectLiteralTarget(L, expr);",
    ]],
    326: [346, ["      return lowerCjsExportTableLiteral(L, expr, loc);"]],
    410: [520, [
      "      const merged = lowerIndexSignatureMergeLiteral(L, expr, type, shape, loc);",
      "      if (merged !== undefined) return merged;",
    ]],
    579: [1064, ["        lowerSpreadMember(L, cx, prop);"]],
    1068: [1101, ["        lowerAccessorMember(L, cx, prop);"]],
    1108: [1246, ["      lowerPlainMember(L, cx, prop);"]],
  },
  spread: {
    581: [633, ["          lowerConditionalSpreadMember(L, cx, prop, cs);"]],
    // The IIFE's own first and last lines (654, 721) are replaced by the call too.
    654: [721, ["        const disjointFromEarlier = spreadDisjointFromEarlier(L, cx, prop, earlierExplicit);"], [654, 721]],
    742: [888, ["          lowerUnionSourceSpread(L, cx, prop, srcNode, srcLowered, srcType);"]],
  },
};
const CALLEE = {
  core: { 89: "fence", 155: "target", 326: "cjs", 410: "merge", 579: "spread", 1068: "accessor", 1108: "plain" },
  spread: { 581: "cond", 654: "disjoint", 742: "union" },
};
// Lines inserted before a base line (the core builds the shared record before its loop).
const INSERTS = {
  core: {
    577: [
      "    // The member lowerers' shared state (object-literal-build.ts): `type` and",
      "    // `shape` hold for the whole loop (narrowed only after it).",
      "    const cx: ObjectLiteralBuild = {",
      ...CX.map((n) => `      ${n},`),
      "    };",
    ],
  },
};

const ded = (by) => (s) => {
  if (s === "") return s;
  if (!s.startsWith(" ".repeat(by))) throw new Error(`ol1: indent ${by}: ${s}`);
  return s.slice(by);
};
const sig = (name, exported, params, ret) => {
  const kw = exported === false ? "function" : "export function";
  const one = `${kw} ${name}(${params.join(", ")}): ${ret} {`;
  if (one.length <= 110) return [one];
  return [`${kw} ${name}(`, ...params.map((p) => `  ${p},`), `): ${ret} {`];
};
const usesName = (text, n) => new RegExp(`(?<![.\\w$])${n}(?![\\w$])(?!\\s*:(?!:))`).test(code(text));

// Render each function's body (absolute indentation, then de-indented).
const covered = new Array(base.length + 1).fill(0);
const rendered = {};
for (const [id, f] of Object.entries(FN)) {
  const [a, b] = f.body;
  const calls = CALLS[id] ?? {};
  const inserts = INSERTS[id] ?? {};
  const lines = [];
  for (let n = a; n <= b; n++) {
    if (inserts[n]) lines.push(...inserts[n]);
    if (calls[n]) {
      const [end, callLines, wrap = []] = calls[n];
      const callee = FN[CALLEE[id][n]];
      if (callee.body[0] !== n + (wrap.includes(n) ? 1 : 0) || callee.body[1] !== end - (wrap.includes(end) ? 1 : 0)) {
        throw new Error(`ol1: call at ${n} does not span ${callee.name}'s body`);
      }
      for (const w of wrap) covered[w]++;
      lines.push(...callLines);
      n = end;
      continue;
    }
    let s = S(n);
    covered[n]++;
    const hits = (code(s).match(/\bcontinue\b/g) ?? []).length;
    if (f.ret.includes(n)) {
      if (hits !== 1 || s.split("continue;").length !== 2) throw new Error(`ol1: line ${n} is not one loop continue: ${s}`);
      s = s.replace("continue;", "return;");
    } else if (hits !== 0 && !f.keep.includes(n)) {
      throw new Error(`ol1: unaccounted continue at line ${n}: ${s}`);
    }
    lines.push(s);
  }
  for (const n of [...f.ret, ...f.keep]) if (n < a || n > b) throw new Error(`ol1: line ${n} outside ${f.name}`);
  const body = lines.map(ded(f.indent));
  if (f.core) {
    rendered[id] = [S(49), ...body, S(1289)].join("\n");
    continue;
  }
  const prelude = [];
  if (f.cx) {
    const used = CX.filter((n) => usesName(body.join("\n"), n));
    prelude.push(`  const { ${used.join(", ")} } = cx;`);
  }
  rendered[id] = [...f.doc, ...sig(f.name, f.exported, f.params, f.ret_t), ...prelude, ...body, ...(f.epilogue ?? []), "}"].join("\n");
}
for (let n = 50; n <= 1288; n++) if (covered[n] !== 1) throw new Error(`ol1: base line ${n} covered ${covered[n]} times`);

// Imports: the base file's import block, each name kept in a file whose code (comments
// and quoted strings stripped) uses it; EXTRA names join an existing import.
const importBlock = range(2, 43).join("\n");
const imports = [];
for (const m of importBlock.matchAll(/import\s+(type\s+)?(\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)";/g)) {
  const [, typeOnly, , star, names, from] = m;
  imports.push({ typeOnly: !!typeOnly, star, names: names ? names.split(",").map((s) => s.trim()).filter(Boolean) : null, from });
}
if (imports.length !== 24) throw new Error(`ol1: parsed ${imports.length} imports, expected 24`);
const EXTRA = { "../../../ir/nodes.js": ["IrRecordShape", "SrcLoc"] };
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
    const used = [...im.names, ...(EXTRA[im.from] ?? [])].filter((n) => new RegExp(`\\b${n}\\b`).test(t));
    if (!used.length) continue;
    out.push(fmtImport(im.typeOnly ? "import type" : "import", used, im.from));
  }
  return out;
};
// Sibling imports: [name, from, type-only], kept where used.
const SIBLING = [
  ["ObjectLiteralBuild", "./object-literal-build.js", true],
  ["lowerAccessorMember", "./object-literal-build.js"],
  ["lowerPlainMember", "./object-literal-build.js"],
  ["lowerCjsExportTableLiteral", "./object-literal-cjs.js"],
  ["isIndexSignatureShape", "./object-literal-index-merge.js"],
  ["lowerIndexSignatureMergeLiteral", "./object-literal-index-merge.js"],
  ["lowerSpreadMember", "./object-literal-spread.js"],
  ["lowerConditionalSpreadMember", "./object-literal-spread-arms.js"],
  ["lowerUnionSourceSpread", "./object-literal-spread-arms.js"],
  ["spreadDisjointFromEarlier", "./object-literal-spread-arms.js"],
  ["resolveObjectLiteralTarget", "./object-literal-target.js"],
];
const siblingImports = (file, text) => {
  const t = code(text);
  const self = `./${file.replace(/\.ts$/, ".js")}`;
  const by = new Map();
  for (const [n, from, typeOnly] of SIBLING) {
    if (from === self || !new RegExp(`\\b${n}\\b`).test(t)) continue;
    const key = `${typeOnly ? "t" : "v"}${from}`;
    if (!by.has(key)) by.set(key, { from, typeOnly, names: [] });
    by.get(key).names.push(n);
  }
  return [...by.values()].map((g) => fmtImport(g.typeOnly ? "import type" : "import", g.names, g.from));
};

// Module-level declarations some files carry besides their functions.
const DECLS = {
  "object-literal-build.ts": `/** The field-by-field desugar's shared state: lowerObjectLiteralCore builds it
 * once, before its property loop, and each member lowerer reads it. \`type\` and
 * \`shape\` are the literal's build target for the whole loop (the core narrows
 * them only after it); \`fields\`, \`conditionalNames\` and \`droppedNames\` are
 * the accumulators the members fill in source order. */
export interface ObjectLiteralBuild {
  readonly expr: ts.ObjectLiteralExpression;
  readonly tsType: ts.Type;
  readonly type: IrType & { kind: "record" };
  readonly shape: IrRecordShape;
  readonly fieldTypes: Map<string, IrType>;
  readonly fields: { name: string; value: IrExpr; overflow?: true; drop?: true }[];
  readonly conditionalNames: Set<string>;
  readonly droppedNames: Set<string>;
  readonly shapeMismatch: (node: ts.Node) => never;
}`,
  "object-literal-target.ts": `/** What resolveObjectLiteralTarget answers. */
export interface ObjectLiteralTarget {
  readonly tsType: ts.Type;
  readonly mapped: IrType | null;
}`,
  "object-literal-index-merge.ts": `/** A record shape with an index signature: the merge path's target. */
export type IndexSignatureShape = IrRecordShape & { readonly indexValue: IrType };

/** The core's merge-path guard \`shape.indexValue\` (truthy), as a predicate. */
export function isIndexSignatureShape(shape: IrRecordShape): shape is IndexSignatureShape {
  return !!shape.indexValue;
}`,
  "object-literal-spread-arms.ts": `/** A conditional spread inside the idiom (conditionalSpreadOf's parsed form). */
type ConditionalSpread = Exclude<ReturnType<typeof conditionalSpreadOf>, "unsupported" | null>;`,
};
const HEAD = {
  "object-literal.ts": `/* Object literals with a static shape (lowerObjectLiteral). lowerObjectLiteralCore
 * keeps every step's guard in order; the steps live in siblings:
 * object-literal-target.ts (the type the literal builds at),
 * object-literal-cjs.ts (a JS CJS export table's value),
 * object-literal-index-merge.ts (the pure index-signature merge),
 * object-literal-spread.ts and object-literal-spread-arms.ts (spread members) and
 * object-literal-build.ts (accessor and data members, and the loop's shared state). */`,
  "object-literal-target.ts": "/* The type an object literal builds at (exprs/object-literal.ts's\n * lowerObjectLiteralCore resolves it here). */",
  "object-literal-cjs.ts": "/* A JavaScript CJS export-table literal's record value (exprs/object-literal.ts's\n * lowerObjectLiteralCore lowers it here). */",
  "object-literal-index-merge.ts": "/* Object literals into a pure index-signature target, as one merge-helper call\n * (exprs/object-literal.ts's lowerObjectLiteralCore lowers them here). */",
  "object-literal-spread.ts": "/* Spread members of an object literal's field-by-field desugar\n * (exprs/object-literal.ts's lowerObjectLiteralCore dispatches here). */",
  "object-literal-spread-arms.ts": "/* The conditional-spread, union-source and key-order arms of an object\n * literal's spread members (object-literal-spread.ts's lowerSpreadMember). */",
  "object-literal-build.ts": "/* Accessor and data members of an object literal's field-by-field desugar, and\n * the state they share (exprs/object-literal.ts's lowerObjectLiteralCore\n * dispatches here). */",
};
const ORDER = {
  "object-literal.ts": ["fence", "core"],
  "object-literal-target.ts": ["target"],
  "object-literal-cjs.ts": ["cjs"],
  "object-literal-index-merge.ts": ["merge"],
  "object-literal-spread.ts": ["spread"],
  "object-literal-spread-arms.ts": ["cond", "disjoint", "union"],
  "object-literal-build.ts": ["accessor", "plain"],
};
const out = {};
for (const [file, ids] of Object.entries(ORDER)) {
  for (const id of ids) if (FN[id].file !== file) throw new Error(`ol1: ${id} placed in ${file}`);
  const fns = ids.map((id) => rendered[id]);
  if (file === "object-literal.ts") fns.unshift(range(45, 47).join("\n"));
  const parts = [...(DECLS[file] ? [DECLS[file]] : []), ...fns];
  const text = parts.join("\n\n");
  const imp = [...importsFor(text), ...siblingImports(file, text)];
  out[file] = `${HEAD[file]}\n${imp.join("\n")}\n\n${text}\n`;
}
if (Object.values(FN).some((f) => !Object.values(ORDER).flat().includes(Object.keys(FN).find((k) => FN[k] === f)))) {
  throw new Error("ol1: a function is placed in no file");
}

// Self-check, before writing: rebuild lowerObjectLiteralCore's old body from the new
// files' TEXT (each call replaced by its callee's body, `return;` back to `continue;`,
// the inserted record dropped) and require it to equal the base body with exactly the
// declared EDITS.
{
  const fnText = (id) => {
    const f = FN[id];
    const t = out[f.file];
    const head = f.core ? [S(49)] : sig(f.name, f.exported, f.params, f.ret_t);
    const at = t.split(head.join("\n") + "\n");
    if (at.length !== 2) throw new Error(`ol1: ${f.name} not found once in ${f.file}`);
    const rest = at[1].split("\n");
    const close = f.core ? S(1289) : "}";
    const end = rest.indexOf(close);
    let lines = rest.slice(0, end);
    if (f.cx) {
      if (!/^ {2}const \{ [\w, ]+ \} = cx;$/.test(lines[0])) throw new Error(`ol1: ${f.name} prelude: ${lines[0]}`);
      lines = lines.slice(1);
    }
    for (const e of [...(f.epilogue ?? [])].reverse()) {
      if (lines.at(-1) !== e) throw new Error(`ol1: ${f.name} epilogue`);
      lines = lines.slice(0, -1);
    }
    return lines;
  };
  const rebuild = (id) => {
    const f = FN[id];
    let text = fnText(id)
      .map((s) => (s === "" ? s : " ".repeat(f.indent) + s))
      .map((s) => (/^\s*return;$/.test(s) || /\) return;$/.test(s) ? s.replace(/return;$/, "continue;") : s))
      .join("\n");
    for (const lines of Object.values(INSERTS[id] ?? {})) {
      const blk = lines.join("\n") + "\n";
      if (text.split(blk).length !== 2) throw new Error(`ol1: insert not found once in ${f.name}`);
      text = text.replace(blk, "");
    }
    for (const [n, [end, callLines, wrap = []]] of Object.entries(CALLS[id] ?? {})) {
      const blk = callLines.join("\n");
      if (text.split(blk).length !== 2) throw new Error(`ol1: call at ${n} not found once in ${f.name}`);
      const pre = wrap.includes(Number(n)) ? [base[Number(n) - 1]] : [];
      const post = wrap.includes(end) ? [base[end - 1]] : [];
      text = text.replace(blk, () => [...pre, rebuild(CALLEE[id][n]), ...post].join("\n"));
    }
    return text;
  };
  const got = rebuild("core");
  const want = range(50, 1288).join("\n");
  if (got !== want) {
    const g = got.split("\n");
    const w = want.split("\n");
    const k = g.findIndex((s, i) => s !== w[i]);
    throw new Error(`ol1: reconstruction differs at base line ${50 + k}: ${JSON.stringify(g[k])} vs ${JSON.stringify(w[k])}`);
  }
  // `return;` appears in the new text only where a loop continue was.
  const rets = Object.values(out).join("\n").split("\n").filter((s) => /\breturn;/.test(s)).length;
  const want2 = Object.values(FN).reduce((n, f) => n + f.ret.length, 0);
  if (rets !== want2) throw new Error(`ol1: ${rets} bare returns, expected ${want2}`);
}

for (const [f, t] of Object.entries(out)) {
  const n = t.split("\n").length - 1;
  if (n > 700) throw new Error(`ol1: ${f} would have ${n} lines`);
}
for (const f of Object.keys(out)) if (f !== "object-literal.ts" && fs.existsSync(`${dir}/${f}`)) throw new Error(`ol1: ${f} exists`);
for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
fs.writeFileSync(ESLINT, eslintText.replace(PENDING, ""));
console.log(`ol1: wrote ${Object.keys(out).join(", ")}`);
