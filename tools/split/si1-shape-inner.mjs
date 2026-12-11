// SI1: refactor classes/shape-inner.ts (collectClassShapeInner, one ~1719-line
// function) into its phases and per-member-kind collectors. Each extracted body is
// the base lines copied verbatim and de-indented only; collectClassShapeInner keeps
// every guard in the original order and calls the extracted code under it.
// How control flow and state are kept:
//  - the decorator block (base lines 65-165, a bare `{ }` scope) becomes
//    collectClassDecorators; its one early `return;` of collectClassShapeInner (the
//    guaranteed-throw shell, base line 121) becomes `return true;`, the function ends
//    `return false;`, and the core calls it as `if (collectClassDecorators(...)) return;`;
//  - the base resolution (base lines 188-409: `let base`, the family fence and the
//    heritage loop, whose `continue`s are of its own loops and stay) becomes
//    resolveClassBase, which returns `base`; the core reads it as a const (`base` is
//    assigned nowhere after the loop);
//  - the member loop's body (base lines 487-1258) becomes collectClassMember; a
//    `continue` of the member loop becomes `return;` (the loop body ends right after
//    every one of them); continues of loops the body itself contains are untouched;
//  - inside it each member-kind arm (static block, static member, property,
//    constructor, method, accessor) becomes a void collector called under its
//    original guard; a member-loop `continue` inside an arm becomes `return;` too
//    (every arm is followed in collectClassMember by a `return;` or by the end of
//    the body);
//  - the loop's shared state is one ClassShapeBuild record (shape-build.ts), built
//    right before the loop; maps and arrays are shared by reference and each
//    collector destructures the members it reads under their original names. The
//    two `let`s the loop assigns (`emitOverride`, `ctor`) are never destructured by
//    a loop collector: they are read and written as `cx.emitOverride` / `cx.ctor`,
//    and the core reads both back into its own `let`s right after the loop;
//  - after the loop: the deferred definite-assignment check (deferUnguardedFields,
//    which returns `deferredInitFields`), the partial accessor override analysis
//    (synthesizeThrowingSetters, which returns `throwingSetters`), the JavaScript
//    constructor-assigned field scan (collectJsAssignedFields, under its original
//    guard) and the registration after the ClassInfo literal (registerClassInfo)
//    are functions over the same record (read only; `ctor`/`emitOverride` are final
//    by then).
// Non-verbatim pieces (all named here):
//  - RETURN_TRUE: base line 121 `return;` → `return true;` (see above);
//  - CX_EDITS: base line 662 `emitOverride = …` → `cx.emitOverride = …`, base line
//    888 `if (ctor)` → `if (cx.ctor)`, base line 940 `ctor = member;` →
//    `cx.ctor = member;`; and base line 425 `let emitOverride: … | undefined;` gains
//    ` = undefined` (the read-back after the loop is then a reassignment rather than
//    the variable's only assignment, which prefer-const would refuse);
//  - EDITS: seven comments whose "above"/"below"/"the loop below" pointed at code that
//    is now in another function name that function, and one comment in
//    backend/wasm/streamb/transform.ts naming the file of the underscore-method fence;
//  - inserted lines: the ClassShapeBuild record before the loop, the two read-backs
//    after it, each extracted function's doc comment, signature, destructuring
//    prelude and (where it returns) epilogue; the files' header comments, imports and
//    the type declarations of shape-build.ts.
// Run from the repo root: node tools/split/si1-shape-inner.mjs
// Input must be shape-inner.ts as of the unit's base (blob BASE_BLOB); a second run is
// a no-op. Throws on any drift, checks every continue/return target against the
// TypeScript AST, and checks before writing that the old body is reconstructed
// exactly from the new files' text.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";

const BASE_BLOB = "d5cac81562f76263d4ee086c6f959cc5bf5736d5";
const dir = "packages/compiler/src/frontend/lowering/classes";
const FILE = `${dir}/shape-inner.ts`;
const blob = execFileSync("git", ["hash-object", FILE], { encoding: "utf8" }).trim();
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1721-line function (collectClassShapeInner); split in unit X2, not a pure move
  "frontend/lowering/classes/shape-inner.ts",
`;
const TRANSFORM = "packages/compiler/src/backend/wasm/streamb/transform.ts";
const TRANSFORM_EDIT = [
  "   * (classes/shape-inner.ts's own underscore-method fence hard-refuses any\n",
  "   * (classes/shape-member.ts's own underscore-method fence hard-refuses any\n",
];
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${dir}/shape-member.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("si1: already applied");
    process.exit(0);
  }
  throw new Error(`si1: shape-inner.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
// The SIZE_PENDING entry and the transform.ts comment are checked before anything
// is computed or written.
const eslintText = fs.readFileSync(ESLINT, "utf8");
if (eslintText.split(PENDING).length !== 2) throw new Error("si1: SIZE_PENDING entry not found exactly once");
const transformText = fs.readFileSync(TRANSFORM, "utf8");
if (transformText.split(TRANSFORM_EDIT[0]).length !== 2) throw new Error("si1: transform.ts comment not found exactly once");

const baseText = fs.readFileSync(FILE, "utf8");
const base = baseText.split("\n");
if (base.length !== 1751 || base[1750] !== "") throw new Error(`si1: base has ${base.length} lines`);
const expect = (n, text) => {
  if (base[n - 1] !== text) throw new Error(`si1: anchor line ${n} is ${JSON.stringify(base[n - 1])}, expected ${JSON.stringify(text)}`);
};

// Declared edits to base lines (each checked against the base text).
const EDITS = [
  [37, "     * resolved here, never through the loop below), `name` the",
    "     * resolved here, never through resolveClassBase's heritage loop), `name` the"],
  [169, "      // is recorded (abstract MEMBERS are per-member, below).",
    "      // is recorded (abstract MEMBERS are per-member, in the member collectors)."],
  [416, "      // partial-override analysis below (diagnostics need the node).",
    "      // partial-override analysis (synthesizeThrowingSetters; diagnostics need the node)."],
  [425, "      let emitOverride: EmitOverrideRec | undefined;",
    "      let emitOverride: EmitOverrideRec | undefined = undefined;"],
  [662, "                emitOverride = { decl: member, eventSym, restSym };",
    "                cx.emitOverride = { decl: member, eventSym, restSym };"],
  [888, "          if (ctor) L.unsupported(\"SC1090\", member, \"constructor overloads\");",
    "          if (cx.ctor) L.unsupported(\"SC1090\", member, \"constructor overloads\");"],
  [940, "          ctor = member;", "          cx.ctor = member;"],
  [1047, "          // async-static precedent above), so a class whose driven",
    "          // async-static precedent in collectStaticMember), so a class whose driven"],
  [1108, "          // slots refine in the post-scan pass below — the constructor hasn't",
    "          // slots refine in collectClassShapeInner's post-scan pass — the constructor hasn't"],
  [1252, "          // below reasons about accessors that EXIST on the instance.",
    "          // (synthesizeThrowingSetters) reasons about accessors that EXIST on the instance."],
  [1275, "      // below applies to constructor-declared fields. Anything less",
    "      // (collectJsAssignedFields) applies to constructor-declared fields. Anything less"],
];
const CX_EDIT_LINES = [662, 888, 940];
const src = [...base];
for (const [n, from, to] of EDITS) {
  expect(n, from);
  src[n - 1] = to;
}
const S = (n) => src[n - 1];

// Anchors: the function head and close, every guard, block and line cut at.
expect(1, "/* The class shape walk itself (collectClassShapeInner): fields,");
expect(3, " * declaration or expression, registered as its ClassInfo. */");
expect(32, "export function collectClassShapeInner(L: Lowerer, decl: ts.ClassLikeDeclaration, jsNameOverride?: string,");
expect(40, "    {");
expect(64, "      const classDecoratorNodes: ts.Decorator[] = [];");
expect(65, "      {");
expect(121, "              return;");
expect(165, "      }");
expect(187, "      // clause resolved when the family collected.");
expect(188, "      let base: ClassInfo | null = inst ? inst.family : mixin ? mixin.base : null;");
expect(221, "      for (const clause of inst || mixin ? [] : (decl.heritageClauses ?? [])) {");
expect(409, "      }");
expect(410, "");
expect(426, "      let ctor: ts.ConstructorDeclaration | null = null;");
expect(485, "      };");
expect(486, "      for (const member of decl.members) {");
expect(487, "        if (ts.isClassStaticBlockDeclaration(member)) {");
expect(515, "          staticBlocks.push(member);");
expect(516, "          continue;");
expect(518, "        const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) : undefined;");
expect(519, "        if (modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {");
expect(591, "          // static fences at its own site.");
expect(592, "          continue;");
expect(593, "        }");
expect(719, "        if (ts.isPropertyDeclaration(member)) {");
expect(881, "        } else if (ts.isConstructorDeclaration(member)) {");
expect(941, "        } else if (ts.isMethodDeclaration(member)) {");
expect(1185, "        } else if (ts.isGetAccessor(member) || ts.isSetAccessor(member)) {");
expect(1254, "        } else if (ts.isIndexSignatureDeclaration(member)) {");
expect(1258, "        }");
expect(1259, "      }");
expect(1260, "");
expect(1279, "      const deferredInitFields = new Set<string>(base?.deferredInitFields ?? []);");
expect(1320, "      }");
expect(1333, "      const throwingSetters: string[] = [];");
expect(1364, "      }");
expect(1378, "      if (isJsSourceFile(decl.getSourceFile())) {");
expect(1593, "      }");
expect(1614, "      const mixinForwarding = mixin !== undefined && ctor !== null && mixinForwardingCtor(L, ctor);");
expect(1629, "      const info: ClassInfo = {");
expect(1684, "      };");
expect(1685, "      // GENERIC members get their declaring-class backlink now that the");
expect(1748, "      }");
expect(1749, "    }");
expect(1750, "  }");

// The collectors' shared record, in declaration order; MUT are the two `let`s the
// member loop assigns (never destructured by a loop collector).
const CX = [
  "decl", "inst", "mixin", "familyMode", "className", "base", "fields", "symbolFields", "fieldOrder", "methods",
  "accessorNodes", "dynRetMethods", "emitOverride", "ctor", "unguardedFields", "paramProps", "staticFields",
  "staticMethods", "staticBlocks", "genericMethods", "genericStatics", "collectGenericMember",
];
const MUT = ["emitOverride", "ctor"];
const PL = "L: Lowerer";
const PX = "cx: ClassShapeBuild";

// Extracted functions. body: base lines [a, b]; indent: de-indent; ret: member-loop
// continues that become `return;`; loop: a collector called inside the member loop
// (reads `ctor`/`emitOverride` only through `cx`).
const FN = {
  deco: {
    name: "collectClassDecorators", file: "shape-decorations.ts",
    body: [66, 164], indent: 6, ret: [],
    params: [PL, "decl: ts.ClassLikeDeclaration", "jsNameOverride: string | undefined", "inst: ShapeInstArg",
      "mixin: ShapeMixinArg", "classDecoratorNodes: ts.Decorator[]"],
    ret_t: "boolean", epilogue: ["  return false;"],
    doc: [
      "/** The class's decorators (collectClassShapeInner's first step): class decorators",
      " * fill `classDecoratorNodes`, member decorators and the forms with no static",
      " * lowering fence by name. True when the declaration provably throws at its",
      " * decoration and was registered as that throw's shell: the caller stops then. */",
    ],
  },
  base: {
    name: "resolveClassBase", file: "shape-base.ts",
    body: [188, 409], indent: 4, ret: [],
    params: [PL, "decl: ts.ClassLikeDeclaration", "familyMode: boolean", "inst: ShapeInstArg", "mixin: ShapeMixinArg"],
    ret_t: "ClassInfo | null", epilogue: ["  return base;"],
    doc: [
      "/** The class's base (collectClassShapeInner's comment above its call has the",
      " * rule): an instantiation's family, a mixin's argument class, or what the",
      " * `extends` clause names; null for a root class. */",
    ],
  },
  member: {
    name: "collectClassMember", file: "shape-member.ts", cx: true, loop: true,
    body: [487, 1258], indent: 6, ret: [516, 592, 597, 663],
    params: [PL, PX, "member: ts.ClassElement"], ret_t: "void",
    doc: [
      "/** One member of the class body (collectClassShapeInner's member loop): the",
      " * static forms, the per-name fences every instance member meets, then the",
      " * collector for its kind. */",
    ],
  },
  sblock: {
    name: "collectStaticBlock", file: "shape-member.ts", exported: false, cx: true, loop: true,
    body: [488, 515], indent: 8, ret: [491],
    params: [PL, PX, "member: ts.ClassStaticBlockDeclaration"], ret_t: "void",
    doc: ["// A `static { … }` block: collected for %init lowering, `this` fenced."],
  },
  static: {
    name: "collectStaticMember", file: "shape-member.ts", exported: false, cx: true, loop: true,
    body: [520, 591], indent: 8, ret: [523],
    params: [PL, PX, "member: ts.ClassElement", "modifiers: readonly ts.Modifier[]"], ret_t: "void",
    doc: ["// A `static` member: a module global, a module function, or a generic static."],
  },
  prop: {
    name: "collectPropertyMember", file: "shape-fields.ts", cx: true, loop: true,
    body: [720, 880], indent: 8, ret: [730, 772, 831],
    params: [PL, PX, "member: ts.PropertyDeclaration", "modifiers: readonly ts.Modifier[] | undefined"],
    ret_t: "void",
    doc: ["/** An instance property declaration: one field of the layout (or a generic field method). */"],
  },
  ctor: {
    name: "collectConstructorMember", file: "shape-fields.ts", cx: true, loop: true,
    body: [882, 940], indent: 8, ret: [887],
    params: [PL, PX, "member: ts.ConstructorDeclaration"], ret_t: "void",
    doc: ["/** The constructor implementation (`cx.ctor`), and its parameter properties. */"],
  },
  method: {
    name: "collectMethodMember", file: "shape-methods.ts", cx: true, loop: true,
    body: [942, 1184], indent: 8, ret: [1020, 1024, 1043, 1063, 1092],
    params: [PL, PX, "member: ts.MethodDeclaration"], ret_t: "void",
    doc: ["/** An instance method: its signature in `methods`, or a generic method aside. */"],
  },
  acc: {
    name: "collectAccessorMember", file: "shape-methods.ts", cx: true, loop: true,
    body: [1186, 1253], indent: 8, ret: [],
    params: [PL, PX, "member: ts.AccessorDeclaration"], ret_t: "void",
    doc: ["/** An instance get/set accessor: its `get:`/`set:` slot in `methods`. */"],
  },
  unguarded: {
    name: "deferUnguardedFields", file: "shape-finish.ts", cx: true,
    body: [1279, 1320], indent: 4, ret: [],
    params: [PL, PX], ret_t: "Set<string>", epilogue: ["  return deferredInitFields;"],
    doc: [
      "/** The deferred definite-assignment check (collectClassShapeInner's comment",
      " * above its call has the rule): the fields whose slots become undefined-armed. */",
    ],
  },
  setters: {
    name: "synthesizeThrowingSetters", file: "shape-finish.ts", cx: true,
    body: [1333, 1364], indent: 4, ret: [],
    params: [PL, PX], ret_t: "string[]", epilogue: ["  return throwingSetters;"],
    doc: [
      "/** Partial overrides of an inherited accessor pair (collectClassShapeInner's",
      " * comment above its call has the rule): the properties given a throwing setter. */",
    ],
  },
  register: {
    name: "registerClassInfo", file: "shape-finish.ts", cx: true,
    body: [1685, 1748], indent: 4, ret: [],
    params: [PL, PX, "info: ClassInfo", "mixinForwarding: boolean"], ret_t: "void",
    doc: [
      "/** The assembled ClassInfo's backlinks and registrations (collectClassShapeInner's",
      " * last step): generic members, instantiation and family records, the base's",
      " * subclass list, the class tables, and the static fields' globals. */",
    ],
  },
  js: {
    name: "collectJsAssignedFields", file: "shape-js-fields.ts", cx: true,
    body: [1379, 1592], indent: 6, ret: [],
    params: [PL, PX], ret_t: "void",
    doc: [
      "/** A JavaScript class's fields declared by assignment (collectClassShapeInner's",
      " * comment above its call has the rule). */",
    ],
  },
  core: {
    name: "collectClassShapeInner", file: "shape-inner.ts", core: true,
    body: [41, 1749], indent: 0, ret: [],
  },
};
// Call sites: in each function, base line → [last base line replaced, call lines
// (absolute indentation), wrap lines (base lines dropped around the callee body)].
const CALLS = {
  core: {
    65: [165, ["      if (collectClassDecorators(L, decl, jsNameOverride, inst, mixin, classDecoratorNodes)) return;"], [65, 165]],
    188: [409, ["      const base = resolveClassBase(L, decl, familyMode, inst, mixin);"]],
    487: [1258, ["        collectClassMember(L, cx, member);"]],
    1279: [1320, ["      const deferredInitFields = deferUnguardedFields(L, cx);"]],
    1333: [1364, ["      const throwingSetters = synthesizeThrowingSetters(L, cx);"]],
    1379: [1592, ["        collectJsAssignedFields(L, cx);"]],
    1685: [1748, ["      registerClassInfo(L, cx, info, mixinForwarding);"]],
  },
  member: {
    488: [515, ["          collectStaticBlock(L, cx, member);"]],
    520: [591, ["          collectStaticMember(L, cx, member, modifiers);"]],
    720: [880, ["          collectPropertyMember(L, cx, member, modifiers);"]],
    882: [940, ["          collectConstructorMember(L, cx, member);"]],
    942: [1184, ["          collectMethodMember(L, cx, member);"]],
    1186: [1253, ["          collectAccessorMember(L, cx, member);"]],
  },
};
const CALLEE = {
  core: { 65: "deco", 188: "base", 487: "member", 1279: "unguarded", 1333: "setters", 1379: "js", 1685: "register" },
  member: { 488: "sblock", 520: "static", 720: "prop", 882: "ctor", 942: "method", 1186: "acc" },
};
// Lines inserted before a base line.
const INSERTS = {
  core: {
    486: [
      "      // The member collectors' shared state (shape-build.ts): the maps and lists",
      "      // fill in member order; the loop writes `emitOverride` and `ctor` through",
      "      // the record, and they are read back right after it.",
      "      const cx: ClassShapeBuild = {",
      ...CX.map((n) => `        ${n},`),
      "      };",
    ],
    1260: [
      "      emitOverride = cx.emitOverride;",
      "      ctor = cx.ctor;",
    ],
  },
};
// The one early return of collectClassShapeInner inside an extracted body.
const RETURN_TRUE = { deco: [121] };

// Every continue/return in the base function, by its target (TypeScript AST): a
// continue in an extracted range targeting the member loop must be in that
// function's `ret`; any other continue/break must target a loop inside the same
// extracted function; a return of collectClassShapeInner itself must be declared.
{
  const sf = ts.createSourceFile(FILE, baseText, ts.ScriptTarget.Latest, true);
  const ln = (node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const isLoop = (n) => ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) ||
    ts.isWhileStatement(n) || ts.isDoStatement(n);
  const owner = (n) => {
    // The innermost extracted function whose body range holds line n.
    let best = "core";
    for (const [id, f] of Object.entries(FN)) {
      if (n >= f.body[0] && n <= f.body[1] && f.body[1] - f.body[0] < FN[best].body[1] - FN[best].body[0]) best = id;
    }
    return best;
  };
  let memberLoop = null;
  const seen = new Set();
  const visit = (n) => {
    if (ts.isForOfStatement(n) && ln(n) === 486) memberLoop = n;
    if (ts.isContinueStatement(n) || ts.isBreakStatement(n) || ts.isReturnStatement(n)) {
      if (n.label) throw new Error(`si1: labeled jump at ${ln(n)}`);
      let p = n.parent;
      let target = null;
      while (p && !ts.isFunctionLike(p)) {
        if (!ts.isReturnStatement(n) && (isLoop(p) || (ts.isBreakStatement(n) && ts.isSwitchStatement(p)))) { target = p; break; }
        p = p.parent;
      }
      const line = ln(n);
      const id = owner(line);
      const f = FN[id];
      if (ts.isReturnStatement(n)) {
        if (p && ts.isFunctionDeclaration(p) && p.name?.text === "collectClassShapeInner") {
          if (!(RETURN_TRUE[id] ?? []).includes(line)) throw new Error(`si1: undeclared return of the core at ${line}`);
          seen.add(`rt${line}`);
        }
      } else if (target === memberLoop && memberLoop !== null) {
        if (!f.ret.includes(line)) throw new Error(`si1: member-loop continue at ${line} not in ${f.name}'s ret`);
        seen.add(`r${line}`);
      } else {
        const tl = ln(target);
        if (owner(tl) !== id && !(tl >= f.body[0] && tl <= f.body[1])) throw new Error(`si1: jump at ${line} leaves ${f.name}`);
        if (f.ret.includes(line)) throw new Error(`si1: line ${line} is not a member-loop continue`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const [id, f] of Object.entries(FN)) {
    for (const n of f.ret) if (!seen.has(`r${n}`)) throw new Error(`si1: ${f.name} ret line ${n} is no member-loop continue`);
    for (const n of RETURN_TRUE[id] ?? []) if (!seen.has(`rt${n}`)) throw new Error(`si1: return-true line ${n} not found`);
  }
}

// The code of a text with comments and string contents removed (quoted strings and
// template literal text become empty; a template's `${…}` expressions stay code).
const code = (text) => {
  let out = "";
  const stack = []; // open `${` expressions: brace depth inside each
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
    if (c === "}" && stack.length && stack.at(-1) === 0) { stack.pop(); k = templateText(text, k + 1); out += " "; continue; }
    if (c === "`") { k = templateText(text, k + 1); out += " "; continue; }
    if (stack.length && c === "{") stack[stack.length - 1]++;
    if (stack.length && c === "}") stack[stack.length - 1]--;
    out += c;
  }
  return out;
  // Skips template text from k; at a `${` opens an expression and returns before it.
  function templateText(t, k) {
    for (; k < t.length; k++) {
      if (t[k] === "\\") { k++; continue; }
      if (t[k] === "`") return k;
      if (t[k] === "$" && t[k + 1] === "{") { stack.push(0); return k + 1; }
    }
    return k;
  }
};
const ded = (by) => (s) => {
  if (s === "") return s;
  if (!s.startsWith(" ".repeat(by))) throw new Error(`si1: indent ${by}: ${s}`);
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
        throw new Error(`si1: call at ${n} does not span ${callee.name}'s body`);
      }
      for (const w of wrap) covered[w]++;
      lines.push(...callLines);
      n = end;
      continue;
    }
    let s = S(n);
    covered[n]++;
    if (f.ret.includes(n)) {
      if (s.split("continue;").length !== 2) throw new Error(`si1: line ${n} is not one continue: ${s}`);
      s = s.replace("continue;", "return;");
    }
    if ((RETURN_TRUE[id] ?? []).includes(n)) {
      if (!/^\s*return;$/.test(s)) throw new Error(`si1: line ${n} is not a bare return`);
      s = s.replace("return;", "return true;");
    }
    lines.push(s);
  }
  if (inserts[b + 1]) lines.push(...inserts[b + 1]);
  const body = lines.map(ded(f.indent));
  if (f.core) {
    rendered[id] = [...src.slice(31, 40), ...body, S(1750)].join("\n");
    continue;
  }
  const prelude = [];
  if (f.cx) {
    const text = body.join("\n");
    const used = CX.filter((n) => usesName(text, n) && !(f.loop && MUT.includes(n)));
    if (f.loop) for (const n of MUT) if (usesName(text, n)) throw new Error(`si1: ${f.name} reads ${n} outside cx`);
    if (!f.loop) for (const n of MUT) if (text.includes(`cx.${n}`)) throw new Error(`si1: ${f.name} writes cx.${n}`);
    if (used.length) prelude.push(`  const { ${used.join(", ")} } = cx;`);
  }
  rendered[id] = [...f.doc, ...sig(f.name, f.exported, f.params, f.ret_t), ...prelude, ...body, ...(f.epilogue ?? []), "}"].join("\n");
}
for (let n = 41; n <= 1749; n++) if (covered[n] !== 1) throw new Error(`si1: base line ${n} covered ${covered[n]} times`);
// The core's inserts at 1260 fall inside its body; the record insert at 486 too.
for (const n of CX_EDIT_LINES) {
  const id = Object.keys(FN).find((k) => FN[k].loop && n >= FN[k].body[0] && n <= FN[k].body[1] &&
    !Object.keys(CALLS[k] ?? {}).some((c) => n >= Number(c) && n <= CALLS[k][c][0]));
  if (!id) throw new Error(`si1: cx edit at ${n} is not in a loop collector`);
}

// Imports: the base file's import block, each name kept in a file whose code (comments
// and quoted strings stripped) uses it; EXTRA names join an existing import.
const importBlock = src.slice(3, 30).join("\n");
const imports = [];
for (const m of importBlock.matchAll(/import\s+(type\s+)?(\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+"([^"]+)";/g)) {
  const [, typeOnly, , star, names, from] = m;
  imports.push({ typeOnly: !!typeOnly, star, names: names ? names.split(",").map((s) => s.trim()).filter(Boolean) : null, from });
}
if (imports.length !== 27) throw new Error(`si1: parsed ${imports.length} imports, expected 27`);
const EXTRA = {};
const idOf = (n) => n.replace(/^type\s+/, "");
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
    const used = [...im.names, ...(EXTRA[im.from] ?? [])].filter((n) => new RegExp(`\\b${idOf(n)}\\b`).test(t));
    if (!used.length) continue;
    // A value import whose used names are all `type X` becomes `import type`.
    if (!im.typeOnly && used.every((n) => /^type\s/.test(n))) {
      out.push(fmtImport("import type", used.map(idOf), im.from));
      continue;
    }
    out.push(fmtImport(im.typeOnly ? "import type" : "import", used, im.from));
  }
  return out;
};
// Sibling imports: [name, from, type-only], kept where used.
const SIBLING = [
  ["ClassShapeBuild", "./shape-build.js", true],
  ["ShapeInstArg", "./shape-build.js", true],
  ["ShapeMixinArg", "./shape-build.js", true],
  ["collectClassShapeInner", "./shape-inner.js", true],
  ["resolveClassBase", "./shape-base.js"],
  ["collectClassDecorators", "./shape-decorations.js"],
  ["collectPropertyMember", "./shape-fields.js"],
  ["collectConstructorMember", "./shape-fields.js"],
  ["deferUnguardedFields", "./shape-finish.js"],
  ["registerClassInfo", "./shape-finish.js"],
  ["synthesizeThrowingSetters", "./shape-finish.js"],
  ["collectJsAssignedFields", "./shape-js-fields.js"],
  ["collectClassMember", "./shape-member.js"],
  ["collectAccessorMember", "./shape-methods.js"],
  ["collectMethodMember", "./shape-methods.js"],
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
  "shape-build.ts": `/** collectClassShapeInner's instantiation argument (its signature documents it). */
export type ShapeInstArg = Parameters<typeof collectClassShapeInner>[3];
/** collectClassShapeInner's mixin argument (its signature documents it). */
export type ShapeMixinArg = Parameters<typeof collectClassShapeInner>[4];

/** The member collectors' shared state: collectClassShapeInner builds it once,
 * right before its member loop, from its own locals under the same names. The maps
 * and lists are the collection's accumulators, filled in member order and shared
 * by reference. \`emitOverride\` and \`ctor\` are the two the loop assigns: loop
 * collectors read and write them only as \`cx.emitOverride\` / \`cx.ctor\`, and the
 * core reads both back after the loop. */
export interface ClassShapeBuild {
  readonly decl: ts.ClassLikeDeclaration;
  readonly inst: ShapeInstArg;
  readonly mixin: ShapeMixinArg;
  readonly familyMode: boolean;
  readonly className: string;
  readonly base: ClassInfo | null;
  readonly fields: Map<string, IrType>;
  readonly symbolFields: Map<ts.Symbol, string>;
  readonly fieldOrder: ClassInfo["fieldOrder"];
  readonly methods: ClassInfo["methods"];
  readonly accessorNodes: Map<string, ts.AccessorDeclaration>;
  readonly dynRetMethods: Map<string, ts.MethodDeclaration>;
  emitOverride: EmitOverrideRec | undefined;
  ctor: ts.ConstructorDeclaration | null;
  readonly unguardedFields: { node: ts.Node; name: string; why: string }[];
  readonly paramProps: NonNullable<ClassInfo["paramProps"]>;
  readonly staticFields: ClassInfo["staticFields"];
  readonly staticMethods: NonNullable<ClassInfo["staticMethods"]>;
  readonly staticBlocks: ts.ClassStaticBlockDeclaration[];
  readonly genericMethods: Map<string, GenericFnInfo>;
  readonly genericStatics: Map<string, GenericFnInfo>;
  readonly collectGenericMember: (member: ts.MethodDeclaration | ts.PropertyDeclaration, isStatic: boolean) => void;
}`,
};
const HEAD = {
  "shape-inner.ts": `/* The class shape walk itself (collectClassShapeInner): fields,
 * methods, accessors, statics and the constructor ABI of one class
 * declaration or expression, registered as its ClassInfo. Its steps live in
 * siblings: shape-decorations.ts (decorators), shape-base.ts (the base class),
 * shape-member.ts with shape-fields.ts and shape-methods.ts (the member loop),
 * shape-js-fields.ts (JavaScript constructor-assigned fields) and
 * shape-finish.ts (the post-loop checks and the registration); shape-build.ts
 * holds the state the member collectors share. */`,
  "shape-build.ts": "/* The state collectClassShapeInner's member collectors share (classes/shape-inner.ts\n * builds it before its member loop). */",
  "shape-decorations.ts": "/* A class's decorators, at shape collection (classes/shape-inner.ts's\n * collectClassShapeInner runs this first). */",
  "shape-base.ts": "/* A class's base, at shape collection: the heritage clause resolved\n * (classes/shape-inner.ts's collectClassShapeInner). */",
  "shape-member.ts": "/* One class member at shape collection (classes/shape-inner.ts's member loop):\n * static members, the per-name fences, and the dispatch to the instance member\n * collectors (shape-fields.ts, shape-methods.ts). */",
  "shape-fields.ts": "/* Instance property declarations and the constructor, at shape collection\n * (shape-member.ts's collectClassMember dispatches here). */",
  "shape-methods.ts": "/* Instance methods and accessors, at shape collection (shape-member.ts's\n * collectClassMember dispatches here). */",
  "shape-js-fields.ts": "/* A JavaScript class's constructor-assigned fields, at shape collection\n * (classes/shape-inner.ts's collectClassShapeInner, after the member loop). */",
  "shape-finish.ts": "/* The steps after the member loop of shape collection: the deferred\n * definite-assignment check, partial accessor overrides, and the ClassInfo's\n * registration (classes/shape-inner.ts's collectClassShapeInner). */",
};
const ORDER = {
  "shape-inner.ts": ["core"],
  "shape-build.ts": [],
  "shape-decorations.ts": ["deco"],
  "shape-base.ts": ["base"],
  "shape-member.ts": ["member", "sblock", "static"],
  "shape-fields.ts": ["prop", "ctor"],
  "shape-methods.ts": ["method", "acc"],
  "shape-js-fields.ts": ["js"],
  "shape-finish.ts": ["unguarded", "setters", "register"],
};
// shape-build.ts's declarations name types the base file imports.
const BUILD_IMPORTS = [
  'import * as ts from "../../ts7/adapter.js";',
  'import type { IrType } from "../../../ir/nodes.js";',
  'import type { GenericFnInfo } from "../calls/generic-instances.js";',
  'import type { EmitOverrideRec } from "../events/emit-overrides.js";',
  'import type { ClassInfo } from "./class-info.js";',
  'import type { collectClassShapeInner } from "./shape-inner.js";',
];
const out = {};
for (const [file, ids] of Object.entries(ORDER)) {
  for (const id of ids) if (FN[id].file !== file) throw new Error(`si1: ${id} placed in ${file}`);
  const fns = ids.map((id) => rendered[id]);
  const parts = [...(DECLS[file] ? [DECLS[file]] : []), ...fns];
  const text = parts.join("\n\n");
  const imp = file === "shape-build.ts" ? BUILD_IMPORTS : [...importsFor(text), ...siblingImports(file, text)];
  out[file] = `${HEAD[file]}\n${imp.join("\n")}\n\n${text}\n`;
}
for (const id of Object.keys(FN)) if (!Object.values(ORDER).flat().includes(id)) throw new Error(`si1: ${id} is placed in no file`);

// Self-check, before writing: rebuild collectClassShapeInner's old body from the new
// files' TEXT (each call replaced by its callee's body, re-indented, the inserts,
// preludes and epilogues dropped) and require it to equal the base body with the
// declared EDITS, differing only on the declared ret lines (continue → return) and
// RETURN_TRUE lines.
{
  const fnText = (id) => {
    const f = FN[id];
    const t = out[f.file];
    const head = f.core ? src.slice(31, 40) : sig(f.name, f.exported, f.params, f.ret_t);
    const at = t.split(head.join("\n") + "\n");
    if (at.length !== 2) throw new Error(`si1: ${f.name} not found once in ${f.file}`);
    const rest = at[1].split("\n");
    const close = f.core ? S(1750) : "}";
    const end = rest.indexOf(close);
    let lines = rest.slice(0, end);
    if (f.cx && /^ {2}const \{ [\w, ]+ \} = cx;$/.test(lines[0])) lines = lines.slice(1);
    for (const e of [...(f.epilogue ?? [])].reverse()) {
      if (lines.at(-1) !== e) throw new Error(`si1: ${f.name} epilogue`);
      lines = lines.slice(0, -1);
    }
    return lines;
  };
  const rebuild = (id) => {
    const f = FN[id];
    let text = fnText(id).map((s) => (s === "" ? s : " ".repeat(f.indent) + s)).join("\n");
    for (const lines of Object.values(INSERTS[id] ?? {})) {
      const blk = lines.join("\n") + "\n";
      if (text.split(blk).length !== 2) throw new Error(`si1: insert not found once in ${f.name}`);
      text = text.replace(blk, "");
    }
    for (const [n, [end, callLines, wrap = []]] of Object.entries(CALLS[id] ?? {})) {
      const blk = callLines.join("\n");
      if (text.split(blk).length !== 2) throw new Error(`si1: call at ${n} not found once in ${f.name}`);
      const pre = wrap.includes(Number(n)) ? [S(Number(n))] : [];
      const post = wrap.includes(end) ? [S(end)] : [];
      text = text.replace(blk, () => [...pre, rebuild(CALLEE[id][n]), ...post].join("\n"));
    }
    return text;
  };
  const got = rebuild("core").split("\n");
  const want = src.slice(40, 1749);
  if (got.length !== want.length) throw new Error(`si1: reconstruction has ${got.length} lines, base ${want.length}`);
  const RET = new Set(Object.values(FN).flatMap((f) => f.ret));
  const RT = new Set(Object.values(RETURN_TRUE).flat());
  let diffs = 0;
  for (let i = 0; i < want.length; i++) {
    const n = 41 + i;
    if (got[i] === want[i]) continue;
    if (RET.has(n) && got[i] === want[i].replace("continue;", "return;")) { diffs++; continue; }
    if (RT.has(n) && got[i] === want[i].replace("return;", "return true;")) { diffs++; continue; }
    throw new Error(`si1: reconstruction differs at base line ${n}: ${JSON.stringify(got[i])} vs ${JSON.stringify(want[i])}`);
  }
  if (diffs !== RET.size + RT.size) throw new Error(`si1: ${diffs} declared differences, expected ${RET.size + RT.size}`);
}

for (const [f, t] of Object.entries(out)) {
  const n = t.split("\n").length - 1;
  if (n > 700) throw new Error(`si1: ${f} would have ${n} lines`);
}
for (const f of Object.keys(out)) if (f !== "shape-inner.ts" && fs.existsSync(`${dir}/${f}`)) throw new Error(`si1: ${f} exists`);
for (const [f, t] of Object.entries(out)) fs.writeFileSync(`${dir}/${f}`, t);
fs.writeFileSync(ESLINT, eslintText.replace(PENDING, ""));
fs.writeFileSync(TRANSFORM, transformText.replace(TRANSFORM_EDIT[0], TRANSFORM_EDIT[1]));
console.log(`si1: wrote ${Object.keys(out).join(", ")}`);
