// IR1: refactor dynb/invoke-raw.ts (invokeRaw, %w.dyn.invoke:<method>: one ~1450-line method
// whose build arrow emits the per-name prototype-method ladder) into ordered step emitters under
// dynb/invoke-rawb/. The steps share one readonly InvokeFrame (the method name, the Code, the type
// refs, the locals in their original order and the shared closures); the steps after
// objProtoForms that need Object.prototype's call add it (InvokeProtoFrame).
// Each step is a `function (this: DynBuilder, f)` called with `.call(this, f)`, so its body is
// the original text, de-indented only; every Code / ModuleBuilder / builder call keeps its order
// and arguments. Every block a step opens it also closes (the build arrow's own statements open
// no wasm block around the steps), so no `br` depth changes. invokeRaw keeps its signature, its
// `invoke:<method>` cache key, its setBody locals and its installPart wiring.
// Run from the repo root: node tools/split/ir1-invoke-raw.mjs
// Input must be invoke-raw.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
//
// Reconstructing the old body: the self-check at the end does it. It takes the steps' bodies in
// call order (STEPS below), drops each step's frame destructuring and objProtoForms' return line,
// and compares them, trimmed, with base lines 121-1449 (the blank lines between steps aside, and
// the OBJ arm's lead comment, 327-333, which moves as whole lines onto emitObjArm's doc); the only
// differences allowed are the COMMENT_EDITS below.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const BASE_BLOB = "fdfdb1520b15e784979818655a0c2ed449f725f1";
const dir = "packages/compiler/src/backend/wasm/dynb";
const sub = `${dir}/invoke-rawb`;
const file = `${dir}/invoke-raw.ts`;
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1452-line method (invokeRaw: the per-name prototype-method ladder) whose body is one build over shared locals
  // and closures (argAt, bailIfPending, loadArr, forLoop, ...); not cut by a pure move
  "backend/wasm/dynb/invoke-raw.ts",
`;
const blob = execFileSync("git", ["hash-object", file], { encoding: "utf8" }).trim();
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${sub}/frame.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("ir1: already applied");
    process.exit(0);
  }
  throw new Error(`ir1: invoke-raw.ts is blob ${blob}, not the base ${BASE_BLOB}`);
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
  if (!s.startsWith(pad)) throw new Error(`ir1: indent ${n}: ${s}`);
  return s.slice(n);
};
const expect = (n, text) => {
  if (L(n) !== text) throw new Error(`ir1: anchor line ${n}: expected ${JSON.stringify(text)}, got ${JSON.stringify(L(n))}`);
};

// Anchors: every cut point is checked against the base text.
expect(25, "export const dynInvokeRawPart = {");
expect(29, "  invokeRaw(method: string): number {");
expect(34, "      (idx) => {");
expect(119, "        };");
expect(120, "");
expect(121, "        c.localGet(0);");
expect(239, "        }");
expect(240, "");
expect(241, "        // Nullish receivers: Node's property-read message. The emitter");
expect(325, "        }");
expect(326, "");
expect(327, "        // OBJ: the OWN member calls — own properties shadow prototypes in");
expect(333, "        // the pop the way C's local `r` does.");
expect(334, "        /** Board #191: Object.prototype's `method` over receiver 0,");
expect(482, "        };");
expect(483, "        const objProto = OBJPROTO_METHODS.has(method);");
expect(484, "");
expect(485, "        this.arm(c, K, [DK.OBJ], () => {");
expect(620, "        });");
expect(621, "");
expect(622, "        // A function's OWN member called as a method (`Vue.use(plugin)`,");
expect(658, "        }");
expect(659, "");
expect(660, "        // `f.toString()` on a function: Function.prototype.toString, the");
expect(671, "        }");
expect(672, "");
expect(673, "        if (FN_METHODS.has(method)) {");
expect(792, "        }");
expect(793, "");
expect(794, "        if (ARR_METHODS.has(method)) {");
expect(809, "        }");
expect(810, "");
expect(811, "        if (STR_METHODS.has(method)) {");
expect(1059, "        }");
expect(1060, "");
expect(1061, "        // Number.prototype (increment 21 stage B, gate 2/review round 1):");
expect(1229, "        }");
expect(1230, "");
expect(1231, "        // BYTES, HANDLE and JSVAL boxes are UNCONSTRUCTIBLE on this tier");
expect(1412, "        }");
expect(1413, "");
expect(1414, "        // Board #191: the Object.prototype names every remaining kind");
expect(1449, "        }");
expect(1450, "");
expect(1451, "        // NUM, BOOL, PROMISE, and FUNC/ARR/STR for the names their own");
expect(1453, "        throwNotFn();");
expect(1454, "        this.mb.setBody(");

// Comments that would become false once their text leaves invoke-raw.ts ("below" / "above" naming
// a part that now lives in another file). Each must match exactly once.
const COMMENT_EDITS = [
  ["        // array, whose arm below fences already) is called as before.", "        // array, whose arm in bytes.ts fences already) is called as before."],
  ["        // (dyn-typed-ctor.ts). call/apply/bind and toString are below.", "        // (dyn-typed-ctor.ts). call/apply/bind and toString are in func.ts."],
  ["              // Mirrors the ARRAY \"at\" arm above exactly (idxArg's", "              // Mirrors the ARRAY \"at\" arm (dyn-arr-invoke.ts) exactly (idxArg's"],
  ["              // (Unlike the ARRAY method above, presence changes", "              // (Unlike the ARRAY method in dyn-arr-invoke.ts, presence changes"],
  ["        // below, Node's own answer for a missing method.", "        // at invokeRaw's end, Node's own answer for a missing method."],
  ["        // is-not-a-function tail below would be a quiet wrong answer for", "        // is-not-a-function tail (invokeRaw's end) would be a quiet wrong answer for"],
  ["          // 32-bit kinds take typedArm's same refusal above); catchable,", "          // 32-bit kinds take typedArm's same refusal in prologue.ts); catchable,"],
];
const base = [...src];
for (const [from, to] of COMMENT_EDITS) {
  const at = src.flatMap((s, i) => (s === from ? [i] : []));
  if (at.length !== 1) throw new Error(`ir1: comment edit matches ${at.length} times: ${from}`);
  src[at[0]] = to;
}

// The frame: the method name, the type refs, the Code, the locals in their allocation order,
// then the shared closures.
const HEAD_FIELDS = [
  ["method", "string", "The method NAME this body serves (one body per name)."],
  ["dynT", "number", "The dyn box's struct type index."],
  ["vecT", "number", "The array payload vector's struct type index."],
  ["concat", "number", "The string concat function's index."],
];
const LOCALS = [
  ["K", "i32 local 3: the receiver's kind."],
  ["A", "arr local 4: the receiver's payload vector."],
  ["N", "i32 local 5: its length."],
  ["I", "i32 local 6: the loop index."],
  ["ARGC", "i32 local 7: the argument count."],
  ["OUT", "arr local 8: a result vector."],
  ["E", "dyn local 9: one element."],
  ["R", "dyn local 10: a result."],
  ["CB", "dyn local 11: a callback argument."],
  ["MSG", "str local 12: a message."],
  ["S", "str local 13: a string operand."],
  ["F0", "f64 local 14."],
  ["F1", "f64 local 15."],
  ["M", "dyn local 16: a member found."],
  ["J", "i32 local 17: a second index."],
  ["B", "i32 local 18: a flag."],
  ["A2", "arr local 19: a second vector."],
  ["R2S", "str local 20: a second string."],
];
const CLOSURES = [
  ["argAt", "(i: number) => void", "Argument `i` as JS sees it: the value, or `undefined` past the end."],
  ["bailIfPending", "() => void", "Returns null when a sub-helper left an exception pending."],
  ["throwNotFn", "() => void", "Node's is-not-a-function, then the null result."],
  ["throwUnsupported", "(proto: string) => void", "The loud fence for a name on `proto` with no implementation here."],
  ["loadArr", "() => void", "A := the receiver's payload vector, then N := its length."],
  ["forLoop", "(pushLimit: () => void, body: () => void) => void", "A counted forward loop over I."],
];
const PROTO_FIELDS = [
  ["objProtoCall", "() => void", "Board #191: Object.prototype's `method` over receiver 0, leaving the dyn result."],
  ["objProto", "boolean", "Whether `method` is an Object.prototype name (OBJPROTO_METHODS)."],
];
const FRAME_NAMES = [...HEAD_FIELDS.map((x) => x[0]), "c", ...LOCALS.map((x) => x[0]), ...CLOSURES.map((x) => x[0])];
const PROTO_NAMES = PROTO_FIELDS.map((x) => x[0]);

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
  ["../../dyn-arr-invoke.js", ["emitArrInvoke"]],
  ["../../dyn-array.js", ["arrValues"]],
  ["../../stringsb/flat.js", ["emitFlatCast"]],
  ["../../module.js", ["F64", "I32"]],
  ["../layout.js", ["DK", "DYN_KIND", "DYN_NUM", "DYN_REF", "OBJ_PROTO", "BYTES_PAYLOAD_IS_BUFFER"]],
  ["../names.js", ["isIndexName", "VIEW_MUTATORS", "ARR_METHODS", "ARR_UNSUPPORTED", "STR_UNSUPPORTED", "STR_METHODS", "FN_METHODS", "OBJPROTO_METHODS", "NUM_METHODS"]],
];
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

// Steps, in call order: [name, file, firstLine, lastLine, doc, frame ("f" | "o")]
const STEPS = [
  ["emitKindFences", "prologue", 121, 239, "/** The kind read, the BigInt and Symbol arms (or their fences), the typed-array fence,\n * ARGC, and the template-view mutators. */", "f"],
  ["emitNameGuards", "prologue", 241, 325, "/** The rungs every receiver kind takes first: the nullish receiver, an INDEX name, a\n * typed-array constructor's static, and `constructor`. */", "f"],
  ["objProtoForms", "obj-proto", 334, 483, null, "f"],
  ["emitObjArm", "obj", 485, 620, null, "o"],
  ["emitFnOwnCall", "func", 622, 658, "/** FUNC: a function's own member called as a method. */", "f"],
  ["emitFnToString", "func", 660, 671, "/** FUNC: Function.prototype.toString. */", "f"],
  ["emitFnMethods", "func", 673, 792, "/** FUNC: the Function.prototype methods (call, apply, bind, ...). */", "f"],
  ["emitArrArms", "arr", 794, 809, "/** ARR: the Array.prototype methods (dyn-arr-invoke.ts); then the named fences for the\n * Array and String names with no implementation here. */", "f"],
  ["emitStrArm", "str", 811, 1059, "/** STR: the String.prototype methods. */", "f"],
  ["emitNumArm", "num", 1061, 1229, "/** NUM: the Number.prototype methods. */", "f"],
  ["emitBytesAndHandleArms", "bytes", 1231, 1412, "/** BYTES (slice / at, sort, constructor), a node:net HANDLE's members, and the\n * unmodeled-kind fences. */", "f"],
  ["emitInheritedArms", "inherited", 1414, 1449, "/** The names every remaining kind inherits: Object.prototype's, and a FUNC's own\n * member once the object model is live. */", "o"],
];
// The blank lines between steps, and the OBJ arm's lead comment (moved onto emitObjArm's doc).
const GAPS = [240, 326, 484, 621, 659, 672, 793, 810, 1060, 1230, 1413];
const MOVED = [327, 333];
{
  // Coverage: every base line 121-1449 is in exactly one step, a gap or the moved comment.
  const seen = new Map();
  const mark = (n, why) => {
    if (seen.has(n)) throw new Error(`ir1: line ${n} in ${seen.get(n)} and ${why}`);
    seen.set(n, why);
  };
  for (const [name, , a, b] of STEPS) for (let n = a; n <= b; n++) mark(n, name);
  for (const n of GAPS) {
    if (L(n) !== "") throw new Error(`ir1: gap line ${n} is not blank`);
    mark(n, "gap");
  }
  for (let n = MOVED[0]; n <= MOVED[1]; n++) mark(n, "moved");
  for (let n = 121; n <= 1449; n++) if (!seen.has(n)) throw new Error(`ir1: line ${n} lands nowhere`);
  if (seen.size !== 1449 - 121 + 1) throw new Error("ir1: coverage drifted");
  for (let i = 1; i < STEPS.length; i++) if (STEPS[i][2] <= STEPS[i - 1][3]) throw new Error("ir1: steps out of order");
}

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
const RET = "  return { objProtoCall, objProto };";
for (const [name, f, a, b, doc, frame] of STEPS) {
  const body = range(a, b).map(ded(6));
  const text = code(body);
  const names = used(text, frame === "o" ? [...FRAME_NAMES, ...PROTO_NAMES] : FRAME_NAMES);
  const usesThis = /\bthis\b/.test(text);
  const fname = frame === "o" ? "o" : "f";
  const ftype = frame === "o" ? "InvokeProtoFrame" : "InvokeFrame";
  const params = usesThis ? `this: DynBuilder, ${fname}: ${ftype}` : `${fname}: ${ftype}`;
  const lead = [];
  if (name === "emitObjArm") {
    lead.push(...range(MOVED[0], MOVED[1]).map(ded(8)));
    lead.push("/** OBJ: the receiver's own member called, else the URL / RegExp / error / Object.prototype", " * answers, else is-not-a-function. */");
  } else if (doc) lead.push(...doc.split("\n"));
  if (name === "objProtoForms") {
    lead.push("/** Object.prototype's call over receiver 0 (objProtoCall) and whether `method` is one of its", " * names (objProto); the OBJ arm and the inherited arms read both from InvokeProtoFrame. Emits", " * nothing itself. */");
    add(f, [...lead, `export function objProtoForms(${params}): ObjProtoForms {`, ...destructure(names, fname), ...body, RET, "}"].join("\n"));
    continue;
  }
  add(f, [...lead, `export function ${name}(${params}): void {`, ...destructure(names, fname), ...body, "}"].join("\n"));
}

const HEAD = {
  prologue: "/* invokeRaw's first steps (dynb/invoke-raw.ts runs them first, in this order): the kind read,\n * the BigInt / Symbol / typed-array arms and fences, then the rungs every receiver takes first. */",
  "obj-proto": "/* Object.prototype's call (dynb/invoke-raw.ts builds InvokeProtoFrame from it after prologue.ts). */",
  obj: "/* invokeRaw's OBJ arm (dynb/invoke-raw.ts runs it after objProtoForms, obj-proto.ts). */",
  func: "/* invokeRaw's FUNC arms (dynb/invoke-raw.ts runs them after obj.ts, in this order). */",
  arr: "/* invokeRaw's ARR arm and the Array / String fences (dynb/invoke-raw.ts runs them after func.ts). */",
  str: "/* invokeRaw's STR arm (dynb/invoke-raw.ts runs it after arr.ts). */",
  num: "/* invokeRaw's NUM arm (dynb/invoke-raw.ts runs it after str.ts). */",
  bytes: "/* invokeRaw's BYTES and HANDLE arms (dynb/invoke-raw.ts runs them after num.ts). */",
  inherited: "/* invokeRaw's last arms (dynb/invoke-raw.ts runs them after bytes.ts, before its closing\n * is-not-a-function). */",
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  const imp = importLines(code(text.split("\n")), IMPORTS);
  if (/\bthis: DynBuilder\b/.test(text)) imp.push(`import type { DynBuilder } from "../../dyn.js";`);
  const ft = [];
  if (/\bf: InvokeFrame\b/.test(text)) ft.push("InvokeFrame");
  if (/\bo: InvokeProtoFrame\b/.test(text)) ft.push("InvokeProtoFrame");
  if (/\): ObjProtoForms \{/.test(text)) ft.push("ObjProtoForms");
  imp.push(`import type { ${ft.join(", ")} } from "./frame.js";`);
  out[`${sub}/${f}.ts`] = `${HEAD[f]}\n${imp.join("\n")}\n\n${text}\n`;
}

// frame.ts
{
  const doc = (d) => `  /** ${d} */`;
  const lines = [
    "/* The frame of %w.dyn.invoke:<method>'s body (invokeRaw, dynb/invoke-raw.ts): the method name,",
    " * the type refs, its Code, its locals and the shared closures. invokeRaw builds it once and",
    " * hands it to each step in invoke-rawb/ in turn, then sets the body from its Code. Passed",
    " * explicitly, never a module-level singleton. */",
    `import type { Code } from "../../code.js";`,
    "",
    "/** The shared state of invokeRaw's step emitters. Parameters: recv = 0, args = 1, what = 2;",
    " * the declared locals follow in setBody's order. */",
    "export interface InvokeFrame {",
  ];
  for (const [n, t, d] of HEAD_FIELDS) lines.push(doc(d), `  readonly ${n}: ${t};`);
  lines.push(doc("The body under construction."), "  readonly c: Code;");
  for (const [n, d] of LOCALS) lines.push(doc(d), `  readonly ${n}: number;`);
  for (const [n, t, d] of CLOSURES) lines.push(doc(d), `  readonly ${n}: ${t};`);
  lines.push("}", "", "/** Object.prototype's call and its names (obj-proto.ts). */", "export interface ObjProtoForms {");
  for (const [n, t, d] of PROTO_FIELDS) lines.push(doc(d), `  readonly ${n}: ${t};`);
  lines.push("}", "", "/** The frame of the steps after objProtoForms that read it. */", "export interface InvokeProtoFrame extends InvokeFrame, ObjProtoForms {}", "");
  out[`${sub}/frame.ts`] = lines.join("\n");
}

// The parent: invokeRaw keeps its locals and closures, builds the frame and runs the steps in order.
{
  const kept = [...range(25, 119), "        const f: InvokeFrame = {"];
  let cur = "         ";
  for (const n of FRAME_NAMES) {
    if ((cur + " " + n + ",").length > 118) {
      kept.push(cur);
      cur = "         ";
    }
    cur += ` ${n},`;
  }
  kept.push(cur, "        };", "");
  for (const [n, , , , , frame] of STEPS) {
    if (n === "objProtoForms") kept.push("        const o: InvokeProtoFrame = { ...f, ...objProtoForms.call(this, f) };");
    else kept.push(`        ${n}.call(this, ${frame});`);
  }
  kept.push("", ...range(1451, src.length));
  const body = kept.join("\n");
  const parentImports = [["../code.js", ["Code"]], ["../module.js", ["F64", "I32"]], ["./layout.js", ["DK", "DYN_KIND", "DYN_NUM", "DYN_REF", "OBJ_PROTO", "BYTES_PAYLOAD_IS_BUFFER"]]];
  const imp = importLines(code(body.split("\n")), parentImports);
  imp.push(`import type { InvokeFrame, InvokeProtoFrame } from "./invoke-rawb/frame.js";`);
  const stepFiles = [];
  for (const [n, f] of STEPS) {
    const e = stepFiles.find((x) => x[0] === f);
    if (e) e[1].push(n);
    else stepFiles.push([f, [n]]);
  }
  for (const [f, ns] of stepFiles) imp.push(`import { ${ns.join(", ")} } from "./invoke-rawb/${f}.js";`);
  imp.push(`import type { DynBuilder } from "../dyn.js";`, `import type { PartMethods } from "../assembler/install-part.js";`);
  const head = [
    "/* DynBuilder part: invokeRaw: %w.dyn.invoke:<method>, the per-name",
    " * prototype-method ladder.",
    " *",
    " * invokeRaw holds the locals and the shared closures and runs the ladder's",
    " * rungs as ordered steps; each step's emitter lives in invoke-rawb/",
    " * (prologue: the kind read, fences and the first rungs; obj-proto:",
    " * Object.prototype's call; obj, func, arr, str, num, bytes: the arms by",
    " * receiver kind; inherited: the last arms) and reads the shared state from",
    " * one InvokeFrame (invoke-rawb/frame.ts).",
    " *",
    " * Installed on DynBuilder.prototype by installPart (dyn.ts). */",
  ];
  out[file] = `${head.join("\n")}\n${imp.join("\n")}\n\n${body}`;
}

// The moved text, checked before anything is written: every step body is its base lines in call
// order, de-indented only (the comment edits applied), and the moved comment is emitObjArm's lead.
{
  const want = [];
  for (const [, , a, b] of STEPS) for (const s of range(a, b)) want.push(s.trim());
  const got = [];
  for (const [fn, f] of STEPS) {
    const lines = out[`${sub}/${f}.ts`].split("\n");
    let i = lines.findIndex((s) => s.startsWith(`export function ${fn}(`));
    if (i < 0) throw new Error(`ir1: ${fn} not in ${f}.ts`);
    if (fn === "emitObjArm") {
      const lead = range(MOVED[0], MOVED[1]).map((s) => s.trim());
      const at = lines.findIndex((s) => s === lead[0].trim());
      if (at < 0 || lines.slice(at, at + lead.length).map((s) => s.trim()).join("\n") !== lead.join("\n")) throw new Error("ir1: OBJ lead comment lost");
    }
    i++;
    if (!lines[i].startsWith("  const {")) throw new Error(`ir1: ${fn} has no frame destructuring`);
    while (!/} = [fo];$/.test(lines[i])) i++;
    i++;
    for (; lines[i] !== "}"; i++) if (!(fn === "objProtoForms" && lines[i] === RET)) got.push(lines[i].trim());
  }
  const k = want.findIndex((s, i) => s !== got[i]);
  if (k >= 0 || want.length !== got.length) throw new Error(`ir1: body check fails at moved line ${k}: ${JSON.stringify(want[k])} vs ${JSON.stringify(got[k])}`);
  const edited = base.filter((s, i) => s !== src[i]).length;
  if (edited !== COMMENT_EDITS.length) throw new Error("ir1: comment edits drifted");
}

// Write, then bookkeeping and the size check.
fs.mkdirSync(sub, { recursive: true });
for (const [p, t] of Object.entries(out)) fs.writeFileSync(p, t);
{
  const e = fs.readFileSync(ESLINT, "utf8");
  if (e.split(PENDING).length !== 2) throw new Error("ir1: SIZE_PENDING entry not found exactly once");
  fs.writeFileSync(ESLINT, e.replace(PENDING, ""));
}
for (const p of Object.keys(out)) {
  const t = fs.readFileSync(p, "utf8");
  const n = t.endsWith("\n") ? t.split("\n").length - 1 : t.split("\n").length;
  if (n > 700) throw new Error(`ir1: ${p} has ${n} lines`);
}
console.log("ir1: wrote", Object.keys(out).length, "files");
