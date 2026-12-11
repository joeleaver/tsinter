// EA1: refactor reinterp/exec-at.ts (execAt, %w.re.execAt: the lre_exec port proper, one ~1525-line
// method) into ordered steps under reinterp/exec-atb/. execAt's body is a setup run, then ~35
// opcode-handler closures DEFINED over shared locals (they emit nothing when defined), then one
// dispatch loop whose emitSwitch calls them. So: emitSetup is an emitting step; every other step
// is a "forms" step that only defines its closures, as before, and returns the ones used later.
// The steps share one readonly ExecFrame (the Code and the locals in their original order);
// failForms' closures (unwindToType, gotoNoMatch, failIf, failIfMidPair) join it as ExecFailFrame,
// and pushSplitEntry / emitIsLineTerminator as ExecSharedFrame for the steps that read them.
// Each step is a `function (this: RegexInterpreterBuilder, f)` called with `.call(this, f)`, so
// its body is the original text, de-indented only, and every Code / ModuleBuilder / builder call
// keeps its order and arguments: the setup emits in the same place, the factories run in the
// same order building emitSwitch's Map (which stays in execAt verbatim), and the dispatch loop,
// its br depths and emitSwitch are untouched. execAt keeps its signature, its "execAt" cache key,
// its setBody locals and its installPart wiring.
// Run from the repo root: node tools/split/ea1-exec-at.mjs
// Input must be exec-at.ts as of the unit's base (blob BASE_BLOB); a second run is a no-op.
//
// Reconstructing the old body: the self-check at the end does it. It takes the steps' bodies in
// call order (STEPS below), drops each step's frame destructuring and its return line, and
// compares them, trimmed, with base lines 73-1432 (the blank lines between steps aside); the only
// differences allowed are the COMMENT_EDITS below.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const BASE_BLOB = "e9df68979936eb53510bb345ed4c9ba47c9d412b";
const dir = "packages/compiler/src/backend/wasm/reinterp";
const sub = `${dir}/exec-atb`;
const file = `${dir}/exec-at.ts`;
const ESLINT = "eslint.config.mjs";
const PENDING = `  // one 1,526-line method (execAt: the lre_exec port proper, one dispatch loop over every opcode on shared
  // locals); not cut by a pure move
  "backend/wasm/reinterp/exec-at.ts",
`;
const blob = execFileSync("git", ["hash-object", file], { encoding: "utf8" }).trim();
if (blob !== BASE_BLOB) {
  if (fs.existsSync(`${sub}/frame.ts`) && !fs.readFileSync(ESLINT, "utf8").includes(PENDING)) {
    console.log("ea1: already applied");
    process.exit(0);
  }
  throw new Error(`ea1: exec-at.ts is blob ${blob}, not the base ${BASE_BLOB}`);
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
  if (!s.startsWith(pad)) throw new Error(`ea1: indent ${n}: ${s}`);
  return s.slice(n);
};
const expect = (n, text) => {
  if (L(n) !== text) throw new Error(`ea1: anchor line ${n}: expected ${JSON.stringify(text)}, got ${JSON.stringify(L(n))}`);
};

// Anchors: every cut point is checked against the base text.
expect(19, "export const reInterpExecAtPart = {");
expect(21, "  execAt(): number {");
expect(22, '    return this.cached("execAt", () => {');
expect(23, "      const BYTECODE = 0;");
expect(58, "      const SELF_REF = 35;");
expect(61, "      const c = new Code();");
expect(63, "      const WIN_BEGIN = 36;");
expect(64, "      const WIN_END = 37;");
expect(71, "      }");
expect(72, "");
expect(73, "      // Setup (lre_exec, libregexp.c:3346-3363, minus the capture[]=NULL");
expect(156, "      }, NOT_SPACE_TABLE);");
expect(1432, "      };");
expect(1433, "");
expect(1434, "      c.loop();");
expect(1443, "      this.emitSwitch(");
expect(1504, "      this.mb.setBody(");

// Comments that would become false once their text leaves exec-at.ts ("below" / "above" naming a
// part that now lives in another file). Each must match exactly once.
const COMMENT_EDITS = [
  ["  /** The lre_exec port proper (see exec() above for the entry point). */", "  /** The lre_exec port proper (see exec() in exec.ts for the entry point). */"],
  ["      // family below does: register N lives at captureOut[2*capture_", "      // family (registers.ts) does: register N lives at captureOut[2*capture_"],
];
const base = [...src];
for (const [from, to] of COMMENT_EDITS) {
  const at = src.flatMap((s, i) => (s === from ? [i] : []));
  if (at.length !== 1) throw new Error(`ea1: comment edit matches ${at.length} times: ${from}`);
  src[at[0]] = to;
}

// The frame: the locals in their declaration order (the parameters first), with the Code between
// SELF_REF and the window pair as in the source.
const LOCALS = [
  ["BYTECODE", "param 0: the compiled bytecode (bc array)."],
  ["SUBJECT", "param 1: the subject string."],
  ["START_INDEX", "param 2: the index the match starts at."],
  ["CAPTURE_OUT", "param 3: the caller-owned capture array."],
  ["PC", "local 4: the bytecode pc."],
  ["CPTR", "local 5: the subject position."],
  ["SP", "local 6: the backtrack stack pointer."],
  ["BP", "local 7: the backtrack base."],
  ["STACK", "local 8: the backtrack stack."],
  ["IS_UNICODE", "local 9: whether the body is /u or /v."],
  ["OPCODE", "local 10: the opcode being dispatched."],
  ["VAL", "local 11: an operand."],
  ["C_CHAR", "local 12: a character read from the subject."],
  ["NEW_CPTR", "local 13: the subject position after a read."],
  ["IDX", "local 14: a capture slot index."],
  ["PC1", "local 15: the backtrack target pc."],
  ["SHOULD_RETURN0", "local 16: noMatch's return-0 flag."],
  ["RESET_END", "local 17: save_reset's last capture index."],
  ["N", "local 18: a count (ranges, back-reference length)."],
  ["TABLE_POS", "local 19: a range table position."],
  ["MATCHED", "local 20: a test's result."],
  ["SPACE_TABLE", "local 21: the \\s range table."],
  ["NOT_SPACE_TABLE", "local 22: the \\S range table."],
  ["V1", "local 23: a first side-result (word boundary: the char before)."],
  ["V2", "local 24: a second side-result (word boundary: the char at)."],
  ["CAPTURE_COUNT", "local 25: the body's capture count."],
  ["REG", "local 26: a register number."],
  ["LIMIT", "local 27: a loop split's limit operand."],
  ["NEW_COUNTER", "local 28: a loop's new counter."],
  ["I", "local 29: a loop index."],
  ["CAP_START", "local 30: a back-reference capture's start."],
  ["CAP_END", "local 31: a back-reference capture's end."],
  ["S0", "local 32: a candidate group's start capture."],
  ["S1", "local 33: a candidate group's end capture."],
  ["PRELUDE_PC", "local 34: pc past the search prelude's `any`, or -1."],
  ["SELF_REF", "local 35: whether a back-reference sits inside a group it names."],
];
const WIN = [
  ["WIN_BEGIN", "local 36 (windowed only): the window's begin."],
  ["WIN_END", "local 37 (windowed only): the window's end."],
];
const FRAME_NAMES = [...LOCALS.map((x) => x[0]), "c", ...WIN.map((x) => x[0])];
const FAIL_NAMES = ["unwindToType", "gotoNoMatch", "failIf", "failIfMidPair"];
const SHARED_NAMES = ["pushSplitEntry", "emitIsLineTerminator"];

// Identifier use, ignoring comments, strings and property names.
const code = (lines) =>
  lines
    .map((s) => s.replace(/\/\/.*$/, ""))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
const has = (text, n) => new RegExp(`(?<![.\\w$])${n}(?![\\w$])`).test(text);
const used = (text, names) => names.filter((n) => has(text, n));
const IMPORTS = [
  ["../../module.js", ["I32"]],
  ["../../regex-opcodes.js", ["REOP", "RE_HEADER_FLAGS", "RE_HEADER_CAPTURE_COUNT", "RE_HEADER_LEN", "LRE_FLAG_STICKY", "LRE_FLAG_UNICODE", "LRE_FLAG_UNICODE_SETS"]],
  ["../exec-state.js", ["RE_EXEC_STATE_SPLIT", "RE_EXEC_STATE_LOOKAHEAD", "RE_EXEC_STATE_NEGATIVE_LOOKAHEAD"]],
];
const importLines = (text, imports) => {
  const out = [];
  for (const [from, names, isType] of imports) {
    const u = names.filter((n) => has(text, n));
    if (!u.length) continue;
    const kw = isType ? "import type" : "import";
    const one = `${kw} { ${u.join(", ")} } from "${from}";`;
    out.push(one.length > 120 ? `${kw} {\n${u.map((n) => `  ${n},`).join("\n")}\n} from "${from}";` : one);
  }
  return out;
};

// Steps, in call order: [name, file, firstLine, lastLine, frame, returns, formsType, doc].
// frame: "f" = ExecFrame, "g" = ExecFailFrame, "h" = ExecSharedFrame.
const STEPS = [
  ["emitSetup", "setup", 73, 156, "f", null, null, "/** The setup reads (lre_exec's head): the flags, the prelude pc, the capture count, the\n * registers' start values, then the shared stack and \\s / \\S tables. */"],
  ["failForms", "fail", 158, 242, "f", FAIL_NAMES, "FailForms", "/** The failure path every handler shares: unwindToType, gotoNoMatch, failIf and failIfMidPair.\n * Emits nothing itself. */"],
  ["charForms", "char", 244, 303, "g", ["emitTestChar"], "CharForms", "/** REOP_char(32)(_i)'s handler factory. Emits nothing itself. */"],
  ["captureForms", "captures", 305, 454, "g", ["emitSaveCapture", "emitSaveReset"], "CaptureForms", "/** REOP_save_start / save_end / save_reset's handlers. Emits nothing itself. */"],
  ["splitForms", "split", 456, 552, "g", ["pushSplitEntry", "emitSplit", "emitGoto"], "SplitForms", "/** REOP_split_* and REOP_goto's handlers, and pushSplitEntry (the loop splits reuse it).\n * Emits nothing itself. */"],
  ["matchForms", "match", 554, 750, "g", ["emitIsLineTerminator", "emitDotOrAny", "emitPrev", "emitRangeTest", "emitSpaceTest"], "MatchForms", "/** The one-character matchers (dot / any, prev, ranges, \\s / \\S) and emitIsLineTerminator\n * (the line assertions reuse it). Emits nothing itself. */"],
  ["assertionForms", "assertions", 752, 954, "h", ["emitLineStart", "emitLineEnd", "emitWordBoundary"], "AssertionForms", "/** The line and word-boundary assertions' handler factories. Emits nothing itself. */"],
  ["registerForms", "registers", 956, 1190, "h", ["emitSetI32", "emitLoop", "emitSetCharPos", "emitCheckAdvance", "emitLoopSplit"], "RegisterForms", "/** The register family's handlers (set_i32, loop, set_char_pos, check_advance, the loop\n * splits). Emits nothing itself. */"],
  ["lookaheadForms", "lookahead", 1192, 1287, "g", ["emitLookaheadPush", "emitLookaheadMatch", "emitNegativeLookaheadMatch"], "LookaheadForms", "/** The lookahead family's handlers. Emits nothing itself. */"],
  ["backReferenceForms", "back-reference", 1289, 1432, "g", ["emitBackReference"], "BackReferenceForms", "/** REOP_(backward_)back_reference(_i)'s handler factory. Emits nothing itself. */"],
];
const GAPS = [157, 243, 304, 455, 553, 751, 955, 1191, 1288];
{
  // Coverage: every base line 73-1432 is in exactly one step or a gap.
  const seen = new Map();
  const mark = (n, why) => {
    if (seen.has(n)) throw new Error(`ea1: line ${n} in ${seen.get(n)} and ${why}`);
    seen.set(n, why);
  };
  for (const [name, , a, b] of STEPS) for (let n = a; n <= b; n++) mark(n, name);
  for (const n of GAPS) {
    if (L(n) !== "") throw new Error(`ea1: gap line ${n} is not blank`);
    mark(n, "gap");
  }
  for (let n = 73; n <= 1432; n++) if (!seen.has(n)) throw new Error(`ea1: line ${n} lands nowhere`);
  if (seen.size !== 1432 - 73 + 1) throw new Error("ea1: coverage drifted");
  for (let i = 1; i < STEPS.length; i++) if (STEPS[i][2] <= STEPS[i - 1][3]) throw new Error("ea1: steps out of order");
}

// A returned closure's type, from its declaration `const NAME = (params): RET => {`.
const sigOf = (name) => {
  const at = [];
  for (let n = 73; n <= 1432; n++) if (L(n).startsWith(`      const ${name} = (`)) at.push(n);
  if (at.length !== 1) throw new Error(`ea1: ${name} declared ${at.length} times`);
  const s = L(at[0]).slice(`      const ${name} = `.length);
  if (!s.endsWith(" => {")) throw new Error(`ea1: ${name}: not an arrow declaration`);
  const sig = s.slice(0, -" => {".length);
  let depth = 0;
  let close = -1;
  for (let i = 0; i < sig.length; i++) {
    if (sig[i] === "(") depth++;
    else if (sig[i] === ")" && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close < 0 || sig.slice(close + 1, close + 3) !== ": ") throw new Error(`ea1: ${name}: no return type`);
  return `${sig.slice(0, close + 1)} => ${sig.slice(close + 3)}`;
};

const FRAME_TYPE = { f: "ExecFrame", g: "ExecFailFrame", h: "ExecSharedFrame" };
const FRAME_FIELDS = { f: FRAME_NAMES, g: [...FRAME_NAMES, ...FAIL_NAMES], h: [...FRAME_NAMES, ...FAIL_NAMES, ...SHARED_NAMES] };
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
const retLine = (names) => `  return { ${names.join(", ")} };`;
for (const [name, f, a, b, frame, rets, formsType, doc] of STEPS) {
  const body = range(a, b).map(ded(4));
  const text = code(body);
  const names = used(text, FRAME_FIELDS[frame]);
  const params = /\bthis\b/.test(text) ? `this: RegexInterpreterBuilder, ${frame}: ${FRAME_TYPE[frame]}` : `${frame}: ${FRAME_TYPE[frame]}`;
  const lines = [...doc.split("\n"), `export function ${name}(${params}): ${formsType ?? "void"} {`, ...destructure(names, frame), ...body];
  if (rets) {
    for (const r of rets) if (!new RegExp(`^  const ${r} = `, "m").test(body.join("\n"))) throw new Error(`ea1: ${name} does not declare ${r}`);
    lines.push(retLine(rets));
  }
  lines.push("}");
  add(f, lines.join("\n"));
}

const HEAD = {
  setup: "/* execAt's first step (reinterp/exec-at.ts runs it after reading the window): the setup reads. */",
  fail: "/* execAt's failure path (reinterp/exec-at.ts builds ExecFailFrame from it after setup.ts). */",
  char: "/* execAt's literal-character handlers (reinterp/exec-at.ts defines them after fail.ts). */",
  captures: "/* execAt's capture handlers (reinterp/exec-at.ts defines them after char.ts). */",
  split: "/* execAt's split and goto handlers (reinterp/exec-at.ts defines them after captures.ts). */",
  match: "/* execAt's one-character matchers (reinterp/exec-at.ts defines them after split.ts). */",
  assertions: "/* execAt's line and word-boundary assertions (reinterp/exec-at.ts defines them after match.ts). */",
  registers: "/* execAt's register family (reinterp/exec-at.ts defines it after assertions.ts). */",
  lookahead: "/* execAt's lookahead family (reinterp/exec-at.ts defines it after registers.ts). */",
  "back-reference": "/* execAt's back-reference handlers (reinterp/exec-at.ts defines them last, before its dispatch\n * loop). */",
};
const out = {};
for (const [f, parts] of Object.entries(files)) {
  const text = parts.join("\n\n");
  const imp = importLines(code(text.split("\n")), IMPORTS);
  if (/\bthis: RegexInterpreterBuilder\b/.test(text)) imp.push(`import type { RegexInterpreterBuilder } from "../../regex-interpreter.js";`);
  const ft = [];
  for (const t of ["ExecFrame", "ExecFailFrame", "ExecSharedFrame"]) if (new RegExp(`\\b[fgh]: ${t}\\b`).test(text)) ft.push(t);
  for (const [, ff, , , , , formsType] of STEPS) if (ff === f && formsType) ft.push(formsType);
  imp.push(`import type { ${ft.join(", ")} } from "./frame.js";`);
  out[`${sub}/${f}.ts`] = `${HEAD[f]}\n${imp.join("\n")}\n\n${text}\n`;
}

// frame.ts
{
  const doc = (d) => `  /** ${d.replace(/^./, (x) => x.toUpperCase())} */`;
  const lines = [
    "/* The frame of %w.re.execAt's body (execAt, reinterp/exec-at.ts): its Code and its locals. execAt",
    " * builds it once and hands it to each step in exec-atb/ in turn; the closures the forms steps",
    " * return join it for the steps after that read them. Passed explicitly, never a module-level",
    " * singleton. */",
    `import type { Code } from "../../code.js";`,
    "",
    "/** The shared state of execAt's steps: the parameters and locals in setBody's order, and the",
    " * Code. */",
    "export interface ExecFrame {",
  ];
  for (const [n, d] of LOCALS) lines.push(doc(d), `  readonly ${n}: number;`);
  lines.push(doc("the body under construction."), "  readonly c: Code;");
  for (const [n, d] of WIN) lines.push(doc(d), `  readonly ${n}: number;`);
  lines.push("}");
  for (const [name, , , , , rets, formsType] of STEPS) {
    if (!rets) continue;
    lines.push("", `/** The closures ${name} returns (each emits only when called). */`, `export interface ${formsType} {`);
    for (const r of rets) lines.push(`  readonly ${r}: ${sigOf(r)};`);
    lines.push("}");
  }
  lines.push(
    "",
    "/** The frame of the steps after failForms. */",
    "export interface ExecFailFrame extends ExecFrame, FailForms {}",
    "",
    "/** The frame of the steps that also reuse pushSplitEntry (splitForms) or emitIsLineTerminator",
    " * (matchForms). */",
    'export interface ExecSharedFrame extends ExecFailFrame, Pick<SplitForms, "pushSplitEntry">, Pick<MatchForms, "emitIsLineTerminator"> {}',
    "",
  );
  out[`${sub}/frame.ts`] = lines.join("\n");
}

// The parent: execAt keeps its locals, the Code, the window read and the dispatch loop; it builds
// the frame, runs the setup and the forms steps in order, and its emitSwitch Map reads the closures.
{
  const kept = [...range(19, 71), "", "      const f: ExecFrame = {"];
  let cur = "       ";
  for (const n of FRAME_NAMES) {
    if ((cur + " " + n + ",").length > 118) {
      kept.push(cur);
      cur = "       ";
    }
    cur += ` ${n},`;
  }
  kept.push(cur, "      };");
  let shared = false;
  for (const [n, , , , frame, rets] of STEPS) {
    if (frame === "h" && !shared) {
      kept.push(`      const h: ExecSharedFrame = { ...g, ${SHARED_NAMES.join(", ")} };`);
      shared = true;
    }
    if (!rets) kept.push(`      ${n}.call(this, ${frame});`);
    else if (n === "failForms") kept.push(`      const g: ExecFailFrame = { ...f, ...failForms.call(this, f) };`);
    else {
      const one = `      const { ${rets.join(", ")} } = ${n}.call(this, ${frame});`;
      kept.push(...(one.length <= 120 ? [one] : ["      const {", ...rets.map((r) => `        ${r},`), `      } = ${n}.call(this, ${frame});`]));
    }
  }
  kept.push("", ...range(1434, src.length));
  const body = kept.join("\n");
  const mapped = IMPORTS.map(([p, ns]) => [p.replace("../exec-state.js", "./exec-state.js").replace("../../", "../"), ns]);
  const parentImports = [mapped[0], ["../code.js", ["Code"]], ...mapped.slice(1)];
  const imp = importLines(code(body.split("\n")), parentImports);
  imp.push(`import type { ExecFrame, ExecFailFrame, ExecSharedFrame } from "./exec-atb/frame.js";`);
  for (const [n, f] of STEPS) imp.push(`import { ${n} } from "./exec-atb/${f}.js";`);
  imp.push(`import type { RegexInterpreterBuilder } from "../regex-interpreter.js";`, `import type { PartMethods } from "../assembler/install-part.js";`);
  const head = [
    "/* RegexInterpreterBuilder part: the matcher itself (execAt, the lre_exec port proper).",
    " *",
    " * execAt holds the locals, the Code and the dispatch loop; its setup and its opcode handlers",
    " * live in exec-atb/ as ordered steps (setup: the setup reads; fail: the failure path; char,",
    " * captures, split, match, assertions, registers, lookahead, back-reference: the handler",
    " * closures by opcode family) that read the shared state from one ExecFrame",
    " * (exec-atb/frame.ts).",
    " *",
    " * Installed on RegexInterpreterBuilder.prototype by installPart (regex-interpreter.ts). */",
  ];
  out[file] = `${head.join("\n")}\n${imp.join("\n")}\n\n${body}`;
}

// The moved text, checked before anything is written: every step body is its base lines in call
// order, de-indented only (the comment edits applied).
{
  const want = [];
  for (const [, , a, b] of STEPS) for (const s of range(a, b)) want.push(s.trim());
  const got = [];
  for (const [fn, f, , , frame, rets] of STEPS) {
    const lines = out[`${sub}/${f}.ts`].split("\n");
    let i = lines.findIndex((s) => s.startsWith(`export function ${fn}(`));
    if (i < 0) throw new Error(`ea1: ${fn} not in ${f}.ts`);
    i++;
    if (!lines[i].startsWith("  const {")) throw new Error(`ea1: ${fn} has no frame destructuring`);
    while (!new RegExp(`} = ${frame};$`).test(lines[i])) i++;
    i++;
    for (; lines[i] !== "}"; i++) if (!(rets && lines[i] === retLine(rets) && lines[i + 1] === "}")) got.push(lines[i].trim());
  }
  const k = want.findIndex((s, i) => s !== got[i]);
  if (k >= 0 || want.length !== got.length) throw new Error(`ea1: body check fails at moved line ${k}: ${JSON.stringify(want[k])} vs ${JSON.stringify(got[k])}`);
  // The parent: its base lines 19-71 and 1434-end, verbatim (the comment edits applied).
  const p = out[file].split("\n");
  const s0 = p.indexOf(L(19));
  if (s0 < 0 || p.slice(s0, s0 + 53).join("\n") !== range(19, 71).join("\n")) throw new Error("ea1: parent head drifted");
  if (p.slice(p.length - (src.length - 1433)).join("\n") !== range(1434, src.length).join("\n")) throw new Error("ea1: parent tail drifted");
  const edited = base.filter((s, i) => s !== src[i]).length;
  if (edited !== COMMENT_EDITS.length) throw new Error("ea1: comment edits drifted");
}

// Write, then bookkeeping and the size check.
fs.mkdirSync(sub, { recursive: true });
for (const [p, t] of Object.entries(out)) fs.writeFileSync(p, t);
{
  const e = fs.readFileSync(ESLINT, "utf8");
  if (e.split(PENDING).length !== 2) throw new Error("ea1: SIZE_PENDING entry not found exactly once");
  fs.writeFileSync(ESLINT, e.replace(PENDING, ""));
}
for (const p of Object.keys(out)) {
  const t = fs.readFileSync(p, "utf8");
  const n = t.endsWith("\n") ? t.split("\n").length - 1 : t.split("\n").length;
  if (n > 700) throw new Error(`ea1: ${p} has ${n} lines`);
}
console.log("ea1: wrote", Object.keys(out).length, "files");
