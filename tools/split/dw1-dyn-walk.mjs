// DW1: refactor inspb/dyn-walk.ts (dynV, the dyn walker: one ~1100-line method whose build arrow
// emits `%w.insp.dyn`'s body) into ordered step emitters under inspb/dyn-walkb/. The steps share
// one readonly DynWalkFrame (the Code, the dyn builder, the type refs, idx, the locals in their
// original order and the shared closures); the OBJ arm's later steps add its forms (ObjFrame).
// Each step is a `function (this: InspectBuilder, f)` called with `.call(this, f)`, so its body
// is the original text, de-indented only; every Code / ModuleBuilder call keeps its order and
// arguments. Every block a step opens it also closes, so no `br` depth changes. dynV keeps its
// signature, its "dynV" cache key, its setBody locals and its installPart wiring.
// Run from the repo root: node tools/split/dw1-dyn-walk.mjs
// Input must be dyn-walk.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
//
// Reconstructing the old body: the self-check at the end does it. It takes the steps' bodies in
// call order (emitScalarArms, emitFuncArm, emitPromiseArm, emitArrArm, then emitObjArm's
// kindArm: emitObjGuards, objForms, emitObjShortcuts, emitObjCollections, emitObjOwnEntries,
// emitObjClose; then emitBytesArm), drops each step's frame destructuring and objForms' return
// line, and compares them, trimmed, with base lines 119-1104 (the arms' kindArm wrapper lines,
// the blank lines between arms and the BYTES arm's lead comment aside, which move as whole
// lines); the only differences allowed are the COMMENT_EDITS below.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const BASE_BLOB = "633e7132e0454245c4c28f5c5037c106af4b6516";
const dir = "packages/compiler/src/backend/wasm/inspb";
const sub = `${dir}/dyn-walkb`;
const file = `${dir}/dyn-walk.ts`;
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1096-line method (dynV: the dyn walker) whose body is one build over shared locals and closures; not cut by a
  // pure move
  "backend/wasm/inspb/dyn-walk.ts",
`;
const blob = execFileSync("git", ["hash-object", file], { encoding: "utf8" }).trim();
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${sub}/frame.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("dw1: already applied");
    process.exit(0);
  }
  throw new Error(`dw1: dyn-walk.ts is blob ${blob}, not the base ${BASE_BLOB}`);
}
const src = fs.readFileSync(file, "utf8").split("\n");
const L = (n) => src[n - 1];
const range = (a, b) => {
  const o = [];
  for (let i = a; i <= b; i++) o.push(L(i));
  return o;
};
const ded = (n) => (s) => {
  if (s === "") return s;
  const pad = " ".repeat(n);
  if (!s.startsWith(pad)) throw new Error(`dw1: indent ${n}: ${s}`);
  return s.slice(n);
};
const expect = (n, text) => {
  if (L(n) !== text) throw new Error(`dw1: anchor line ${n}: expected ${JSON.stringify(text)}, got ${JSON.stringify(L(n))}`);
};

// Anchors: every cut point is checked against the base text.
expect(3, " * Installed on InspectBuilder.prototype by installPart (inspect.ts). */");
expect(27, "");
expect(28, "export const inspDynWalkPart = {");
expect(118, "");
expect(119, "      c.localGet(D);");
expect(121, "      c.localSet(K);");
expect(203, "      this.kindArm(c, K, [DK.FUNC], () => {");
expect(435, "      });");
expect(436, "      this.kindArm(c, K, [DK.PROMISE], () => {");
expect(447, "      });");
expect(448, "");
expect(449, "      this.kindArm(c, K, [DK.ARR], () => {");
expect(560, "      });");
expect(561, "");
expect(562, "      this.kindArm(c, K, [DK.OBJ], () => {");
expect(563, "        // Units U3 + U4: globalThis's box (its keys are a stand-in)");
expect(610, "        }");
expect(611, "        // Object.create(null)'s dictionary: Node prefixes the rendering");
expect(624, "        const builtins = dyn.builtinObjsLive;");
expect(665, "        };");
expect(666, "        if (dyn.objModelLive) {");
expect(738, "        c.end();");
expect(739, "        deeper();");
expect(855, "        }");
expect(856, "        // Own-key ORDER, through the one helper that defines it. The");
expect(928, "        c.end();");
expect(929, "        // The class text is part of the opening brace, as Node builds it");
expect(966, "        c.return_();");
expect(967, "      });");
expect(968, "");
expect(969, "      // BYTES has a real arm (increment 18 stage C: dyn↔bytes crossing made");
expect(980, "      //    the same acyclic-by-construction point).");
expect(981, "      this.kindArm(c, K, [DK.BYTES], () => {");
expect(1104, "      });");
expect(1105, "");
expect(1106, "      // HANDLE and JSVAL: see the header — no producer on this tier can");

// Comments that would become false once their text leaves dyn-walk.ts (and one that was
// already false: cfValue's sorting arm was never in this file). Each must match exactly once.
const COMMENT_EDITS = [
  ["        // measured for plain objects; CF's own arm below sorts).", "        // measured for plain objects; CF's own arm, cf-valueb/obj.ts, sorts)."],
  ["      //    pipeline the ARR arm above uses, just sourcing elements from", "      //    pipeline the ARR arm (arr.ts) uses, just sourcing elements from"],
  ["        // check, like the ARR arm's own N===0 shortcut above, comes", "        // check, like the ARR arm's own N===0 shortcut (arr.ts), comes"],
];
const base = [...src];
for (const [from, to] of COMMENT_EDITS) {
  const at = src.flatMap((s, i) => (s === from ? [i] : []));
  if (at.length !== 1) throw new Error(`dw1: comment edit matches ${at.length} times: ${from}`);
  src[at[0]] = to;
}

// The frame: the base's locals in their allocation order, then the shared closures.
const LOCALS = [
  ["D", "Param 0: the value to render."],
  ["RECURSE", "Param 1: the depth this value formats at (f64)."],
  ["DEPTH", "Param 2: the depth limit (f64)."],
  ["K", "Local 3: the value's kind."],
  ["MARK", "Local 4: an append-buffer region mark."],
  ["V", "Local 5: the ARR payload, or objWalk's entries vector."],
  ["O", "Local 6: the OBJ payload."],
  ["N", "Local 7: the element / entry count."],
  ["I", "Local 8: the loop index."],
  ["SHOWN", "Local 9: the elements shown."],
  ["MORE", "Local 10: whether the output outgrew maxArrayLength."],
  ["NP", "Local 11: nullProto (the proto code where builtins are live, board #218)."],
  ["ID", "Local 12: the circular id (f64)."],
  ["E", "Local 13: one element, or one [key, value] pair."],
  ["P", "Local 14: the pair's payload vector."],
  ["KS", "Local 15: the key's rendering."],
  ["VS", "Local 16: the value's rendering."],
  ["R", "Local 17: the composite's rendering."],
  ["ENTS", "Local 18: objWalk's result box."],
  ["NAME", "Local 19 (FUNC): the render name, keyGet(D, \"name\", 0)."],
  ["AB", "Local 20 (BYTES): the aliased $bytes ref."],
  ["BASE", "Local 21 (BYTES): the \"Uint8Array(N)\" prefix."],
  ["CLOS", "Local 22 (FUNC): FN_CLOS, the circCheck/seenPush/refWrap key."],
  ["PREFIX", "Local 23 (FUNC): the \"[Function: name]\" piece."],
  ["CN", "Local 24 (OBJ): the prototype chain's constructor name (null: none / Object)."],
  ["MK2", "Local 25 (OBJ): the region mark the class prefix renders in."],
  ["OID", "Local 26: the circular identity (the payload, or a VIEW's token)."],
  ["OC", "Local 27 (ARR): the output entries pushed."],
  ["J", "Local 28 (ARR): the end of a run of holes."],
  ["KV", "Local 29 (MAP): the key's rendering."],
];
const HEAD_FIELDS = [
  ["c", "Code", "The body under construction."],
  ["dyn", "DynBuilder", "The dyn builder (this.deps.dyn())."],
  ["dynT", "number", "The dyn box's struct type index."],
  ["objT", "number", "The OBJ payload's struct type index."],
  ["strT", "number", "The string type index."],
  ["strRef", "ValType", "The string ref type."],
  ["idx", "number", "dynV's own function index (the recursive call)."],
];
const CLOSURES = [
  ["identity", "(payload: number) => void", "OID := the composite's circular identity (the payload, or a VIEW's token)."],
  ["deeper", "() => void", "Pushes recurse + 1, the depth children format at."],
  ["bailIfPending", "() => void", "Returns null when an exception is pending (a fence anywhere in the tree)."],
  ["circularAnswer", "() => void", "Returns `[Circular *N]` when the circular check just assigned an id."],
];
const OBJ_FIELDS = [
  ["builtins", "boolean", "dyn.builtinObjsLive: the module builds the opaque container stand-ins."],
  ["byProto", "(render: (name: string) => string, plain: (c: Code) => void) => void", "Pushes the form by NP's builtin proto, or the plain one."],
  ["npOr", "(nullForm: string, plainForm: string) => (x: Code) => void", "The null-prototype form or the plain (class-named) one, by NP."],
];
const FRAME_NAMES = [...HEAD_FIELDS.map((x) => x[0]), ...LOCALS.map((x) => x[0]), ...CLOSURES.map((x) => x[0])];
const OBJ_NAMES = OBJ_FIELDS.map((x) => x[0]);

// Identifier use, ignoring comments, strings and property names.
const code = (lines) =>
  lines
    .map((s) => s.replace(/\/\/.*$/, ""))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
// (template literals are kept: their text names no frame field, and their substitutions are uses)
const used = (text, names) => names.filter((n) => new RegExp(`(?<![.\\w$])${n}(?![\\w$])`).test(text));
const IMPORTS = [
  ["../../code.js", ["Code"], true],
  ["../../inspect-arr-items.js", ["emitArrItems", "emitNumAt"]],
  ["../extras-entries.js", ["andNoExtras", "emitExtrasEntries"]],
  ["../../stringsb/flat.js", ["emitFlatCast"]],
  ["../../dynb/layout.js", ["BYTES_PAYLOAD_IS_BUFFER", "DK", "DYN_KIND", "DYN_NUM", "DYN_REF", "FN_CLOS", "FN_SIG", "OBJ_LEN", "OBJ_PROTO", "OBJ_PROTO_MAP", "OBJ_PROTO_NULL", "OBJ_PROTO_WEAKMAP", "VIEW_TOKEN"]],
  ["../../module.js", ["F64", "I32"]],
  ["../consts.js", ["MAX_ARRAY_LENGTH", "MAX_DYN_DEPTH", "INTERRUPTED", "NULL_PROTO", "EQ_REF"]],
];
// Imports are found on the same text (a template substitution such as `${INTERRUPTED}` is a use).
const importText = code;
const importLines = (text, imports) => {
  const out = [];
  for (const [from, names, isType] of imports) {
    const u = names.filter((n) => new RegExp(`(?<![.\\w$])${n}(?![\\w$])`).test(text));
    if (!u.length) continue;
    const kw = isType ? "import type" : "import";
    out.push(u.length > 6 ? `${kw} {\n${u.map((n) => `  ${n},`).join("\n")}\n} from "${from}";` : `${kw} { ${u.join(", ")} } from "${from}";`);
  }
  return out;
};

// Steps: [name, file, firstLine, lastLine, dedent, doc, frame ("f" | "o")]
const STEPS = [
  ["emitScalarArms", "scalars", 119, 202, 4, "/** The kind read, the typed-array fence and the scalar arms (NULL, the getter cell,\n * SYMBOL, BIGINT, UNDEF, BOOL, NUM, STR). */", "f"],
  ["emitFuncArm", "func", 203, 435, 4, "/** FUNC: the `[Function: name]` head, then its own enumerable properties. */", "f"],
  ["emitPromiseArm", "promise", 436, 447, 4, "/** PROMISE: refused by name. */", "f"],
  ["emitArrArm", "arr", 449, 560, 4, "/** ARR: the empty, circular and depth forms, then the items. */", "f"],
  ["emitObjGuards", "obj", 563, 610, 6, "/** The OBJ arm's guards: globalThis, class views, the payload and its identity, the\n * URL fence, then the error and RegExp forms. */", "f"],
  ["emitObjShortcuts", "obj-shortcuts", 666, 738, 6, "/** The OBJ arm's constructor name and NP, then the empty, circular, depth and\n * interrupted forms. */", "o"],
  ["emitObjCollections", "obj-collections", 739, 855, 6, "/** The OBJ arm's frame opens; then a weak collection's marker and a Map's entries. */", "o"],
  ["emitObjOwnEntries", "obj-entries", 856, 928, 6, "/** The OBJ arm's own entries, `key: value`, in own-key order. */", "o"],
  ["emitObjClose", "obj", 929, 966, 6, "/** The OBJ arm's brace (with its class text), the close and the `<ref *N>` wrap. */", "o"],
  ["emitBytesArm", "bytes", 981, 1104, 4, null, "f"],
];
const files = {};
const add = (f, s) => (files[f] ??= []).push(s);
const destructure = (names, frame) => {
  const one = `  const { ${names.join(", ")} } = ${frame};`;
  if (one.length <= 120) return [one];
  const lines = ["  const {"];
  let cur = "   ";
  for (const n of names) {
    if ((cur + " " + n + ",").length > 118) {
      lines.push(cur);
      cur = "   ";
    }
    cur += ` ${n},`;
  }
  lines.push(cur, `  } = ${frame};`);
  return lines;
};
const stepText = (name, a, b, n, doc, frame, extraDoc) => {
  const body = range(a, b).map(ded(n));
  const text = code(body);
  const names = used(text, frame === "o" ? [...FRAME_NAMES, ...OBJ_NAMES] : FRAME_NAMES);
  const usesThis = /\bthis\b/.test(text);
  const fname = frame === "o" ? "o" : "f";
  const ftype = frame === "o" ? "ObjFrame" : "DynWalkFrame";
  const params = usesThis ? `this: InspectBuilder, ${fname}: ${ftype}` : `${fname}: ${ftype}`;
  return [...(extraDoc ?? []), ...(doc ? doc.split("\n") : []), `export function ${name}(${params}): void {`, ...destructure(names, fname), ...body, "}"].join("\n");
};
for (const [name, f, a, b, n, doc, frame] of STEPS) {
  const extraDoc = name === "emitBytesArm" ? range(969, 980).map(ded(6)) : undefined;
  add(f, stepText(name, a, b, n, doc, frame, extraDoc));
}
// objForms: base lines 611-665 (the comment, builtins, byProto, npOr), answered as the OBJ forms.
{
  const body = range(611, 665).map(ded(6));
  const names = used(code(body), FRAME_NAMES);
  add(
    "obj-forms",
    [
      "/** The OBJ arm's forms by prototype: `builtins`, `byProto` and `npOr`, which the later",
      " * OBJ steps read from ObjFrame. Emits nothing itself. */",
      "export function objForms(this: InspectBuilder, f: DynWalkFrame): ObjForms {",
      ...destructure(names, "f"),
      ...body,
      "  return { builtins, byProto, npOr };",
      "}",
    ].join("\n"),
  );
}
// emitObjArm: the OBJ kindArm, its steps in the base's order.
add(
  "obj",
  [
    "/** OBJ: the guards, the forms, the shortcuts, the collections' entries, the own entries",
    " * and the close, in order, inside one kindArm. */",
    "export function emitObjArm(this: InspectBuilder, f: DynWalkFrame): void {",
    "  const { c, K } = f;",
    "  this.kindArm(c, K, [DK.OBJ], () => {",
    "    emitObjGuards.call(this, f);",
    "    const o: ObjFrame = { ...f, ...objForms.call(this, f) };",
    "    emitObjShortcuts.call(this, o);",
    "    emitObjCollections.call(this, o);",
    "    emitObjOwnEntries.call(this, o);",
    "    emitObjClose.call(this, o);",
    "  });",
    "}",
  ].join("\n"),
);
// obj.ts order: emitObjArm first, then its guards and its close.
files.obj = [files.obj[2], files.obj[0], files.obj[1]];

const HEAD = {
  scalars: "/* dynV's first step (inspb/dyn-walk.ts runs it first): the kind read and the scalar arms. */",
  func: "/* dynV's FUNC arm (inspb/dyn-walk.ts runs it after scalars.ts). */",
  promise: "/* dynV's PROMISE arm (inspb/dyn-walk.ts runs it after func.ts). */",
  arr: "/* dynV's ARR arm (inspb/dyn-walk.ts runs it after promise.ts). */",
  obj: "/* dynV's OBJ arm (inspb/dyn-walk.ts runs it after arr.ts): its kindArm runs the guards\n * here, objForms (obj-forms.ts), obj-shortcuts.ts, obj-collections.ts, obj-entries.ts and\n * the close here, in that order. */",
  "obj-forms": "/* The OBJ arm's forms by prototype (obj.ts builds its ObjFrame from them). */",
  "obj-shortcuts": "/* The OBJ arm's second step (obj.ts runs it after objForms). */",
  "obj-collections": "/* The OBJ arm's third step (obj.ts runs it after obj-shortcuts.ts). */",
  "obj-entries": "/* The OBJ arm's fourth step (obj.ts runs it after obj-collections.ts, before its close). */",
  bytes: "/* dynV's BYTES arm (inspb/dyn-walk.ts runs it last, after obj.ts). */",
};
const LOCAL_IMPORTS = {
  obj: [
    `import type { DynWalkFrame, ObjFrame } from "./frame.js";`,
    `import { objForms } from "./obj-forms.js";`,
    `import { emitObjShortcuts } from "./obj-shortcuts.js";`,
    `import { emitObjCollections } from "./obj-collections.js";`,
    `import { emitObjOwnEntries } from "./obj-entries.js";`,
  ],
  "obj-forms": [`import type { DynWalkFrame, ObjForms } from "./frame.js";`],
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  const imp = importLines(importText(text.split("\n")), IMPORTS);
  if (/\bthis: InspectBuilder\b/.test(text)) imp.push(`import type { InspectBuilder } from "../../inspect.js";`);
  if (LOCAL_IMPORTS[f]) imp.push(...LOCAL_IMPORTS[f]);
  else if (/\bf: DynWalkFrame\b/.test(text)) imp.push(`import type { DynWalkFrame } from "./frame.js";`);
  else if (/\bo: ObjFrame\b/.test(text)) imp.push(`import type { ObjFrame } from "./frame.js";`);
  out[`${sub}/${f}.ts`] = `${HEAD[f]}\n${imp.join("\n")}\n\n${text}\n`;
}

// frame.ts
{
  const doc = (d) => `  /** ${d} */`;
  const lines = [
    "/* The frame of `%w.insp.dyn`'s body (dynV, inspb/dyn-walk.ts): its Code, the dyn builder,",
    " * the type refs, its own function index, its locals and the shared closures. dynV builds it",
    " * once and hands it to each step in dyn-walkb/ in turn, then sets the body from its Code.",
    " * Passed explicitly, never a module-level singleton. */",
    `import type { Code } from "../../code.js";`,
    `import type { DynBuilder } from "../../dyn.js";`,
    `import type { ValType } from "../../module.js";`,
    "",
    "/** The shared state of dynV's step emitters. Parameters D = 0, RECURSE = 1, DEPTH = 2; the",
    " * declared locals follow in setBody's order. */",
    "export interface DynWalkFrame {",
  ];
  for (const [n, t, d] of HEAD_FIELDS) lines.push(doc(d), `  readonly ${n}: ${t};`);
  for (const [n, d] of LOCALS) lines.push(doc(d), `  readonly ${n}: number;`);
  for (const [n, t, d] of CLOSURES) lines.push(doc(d), `  readonly ${n}: ${t};`);
  lines.push("}", "", "/** The OBJ arm's forms by prototype (obj-forms.ts). */", "export interface ObjForms {");
  for (const [n, t, d] of OBJ_FIELDS) lines.push(doc(d), `  readonly ${n}: ${t};`);
  lines.push("}", "", "/** The frame of the OBJ arm's steps after objForms. */", "export interface ObjFrame extends DynWalkFrame, ObjForms {}", "");
  out[`${sub}/frame.ts`] = lines.join("\n");
}

// The parent: dynV keeps its locals and closures, builds the frame and runs the steps in order.
{
  const STEP_IMPORTS = [
    ["emitScalarArms", "scalars"],
    ["emitFuncArm", "func"],
    ["emitPromiseArm", "promise"],
    ["emitArrArm", "arr"],
    ["emitObjArm", "obj"],
    ["emitBytesArm", "bytes"],
  ];
  const kept = [...range(28, 118), "      const f: DynWalkFrame = {"];
  let cur = "       ";
  for (const n of FRAME_NAMES) {
    if ((cur + " " + n + ",").length > 118) {
      kept.push(cur);
      cur = "       ";
    }
    cur += ` ${n},`;
  }
  kept.push(cur, "      };", "");
  for (const [n] of STEP_IMPORTS) kept.push(`      ${n}.call(this, f);`);
  kept.push("", ...range(1106, src.length));
  const body = kept.join("\n");
  const parentImports = IMPORTS.map(([from, names]) => [from.replace(/^\.\.\/(?!\.\.)/, "./").replace(/^\.\.\/\.\.\//, "../"), names, false]);
  const imp = importLines(importText(body.split("\n")), parentImports);
  imp.push(`import type { DynWalkFrame } from "./dyn-walkb/frame.js";`);
  for (const [n, f] of STEP_IMPORTS) imp.push(`import { ${n} } from "./dyn-walkb/${f}.js";`);
  imp.push(`import type { InspectBuilder } from "../inspect.js";`, `import type { PartMethods } from "../assembler/install-part.js";`);
  const head = [
    "/* InspectBuilder part: the dyn walker itself (dynV, `%w.insp.dyn`'s body).",
    " *",
    " * dynV holds the locals and the shared closures and runs one step per kind",
    " * arm, in order; each step's emitter lives in dyn-walkb/ (scalars: the kind",
    " * read and the scalar arms; func, promise, arr, obj, bytes: one arm each, the",
    " * OBJ arm itself cut into steps) and reads the shared state from one",
    " * DynWalkFrame (dyn-walkb/frame.ts).",
    " *",
    " * Installed on InspectBuilder.prototype by installPart (inspect.ts). */",
  ];
  out[file] = `${head.join("\n")}\n${imp.join("\n")}\n\n${body}`;
}

// The moved text, checked before anything is written: every base line of the build arrow from
// 119 to 1104 lands in the steps, in call order, de-indented only (the comment edits applied).
{
  const want = [];
  const spans = [[119, 202], [204, 434], [437, 446], [450, 559], [563, 610], [611, 665], [666, 738], [739, 855], [856, 928], [929, 966], [982, 1103]];
  for (const [a, b] of spans) for (const s of range(a, b)) want.push(s.trim());
  const order = [["scalars", "emitScalarArms"], ["func", "emitFuncArm"], ["promise", "emitPromiseArm"], ["arr", "emitArrArm"], ["obj", "emitObjGuards"], ["obj-forms", "objForms"], ["obj-shortcuts", "emitObjShortcuts"], ["obj-collections", "emitObjCollections"], ["obj-entries", "emitObjOwnEntries"], ["obj", "emitObjClose"], ["bytes", "emitBytesArm"]];
  const got = [];
  for (const [f, fn] of order) {
    const lines = out[`${sub}/${f}.ts`].split("\n");
    let i = lines.findIndex((s) => s.startsWith(`export function ${fn}(`));
    if (i < 0) throw new Error(`dw1: ${fn} not in ${f}.ts`);
    i++;
    if (!lines[i].startsWith("  const {")) throw new Error(`dw1: ${fn} has no frame destructuring`);
    while (!/} = [fo];$/.test(lines[i])) i++;
    i++;
    const body = [];
    for (; lines[i] !== "}"; i++) if (lines[i] !== "  return { builtins, byProto, npOr };") body.push(lines[i].trim());
    // a kindArm step's own wrapper lines (the first and last) are base lines too, kept apart above
    if (/^this\.kindArm\(c, K, \[DK\.\w+\], \(\) => \{$/.test(body[0])) {
      if (body.at(-1) !== "});") throw new Error(`dw1: ${fn} kindArm not closed last`);
      body.shift();
      body.pop();
    }
    got.push(...body);
  }
  const a = want;
  const b = got;
  const k = a.findIndex((s, i) => s !== b[i]);
  if (k >= 0 || a.length !== b.length) throw new Error(`dw1: body check fails at moved line ${k}: ${JSON.stringify(a[k])} vs ${JSON.stringify(b[k])}`);
  const edited = base.filter((s, i) => s !== src[i]).length;
  if (edited !== COMMENT_EDITS.length) throw new Error("dw1: comment edits drifted");
}

// Write, then bookkeeping and the size check.
fs.mkdirSync(sub, { recursive: true });
for (const [p, t] of Object.entries(out)) fs.writeFileSync(p, t);
{
  const e = fs.readFileSync(ESLINT, "utf8");
  if (e.split(PENDING).length !== 2) throw new Error("dw1: SIZE_PENDING entry not found exactly once");
  fs.writeFileSync(ESLINT, e.replace(PENDING, ""));
}
for (const p of Object.keys(out)) {
  const t = fs.readFileSync(p, "utf8");
  const n = t.endsWith("\n") ? t.split("\n").length - 1 : t.split("\n").length;
  if (n > 700) throw new Error(`dw1: ${p} has ${n} lines`);
}
console.log("dw1: wrote", Object.keys(out).length, "files");
