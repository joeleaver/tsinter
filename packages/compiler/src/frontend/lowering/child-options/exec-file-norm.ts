/* The promisified execFile's options reader: the normalized options
 * record every %execFileAsync helper takes (execNormShape, and
 * execNormLiteral for the literal path) and the interned run-time
 * reader of one options type (execFileNormHelper, with the members it
 * reads in execFileMemberStmts). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  F64,
  type IrExpr,
  type IrStmt,
  type IrType,
  STRING,
  type SrcLoc,
  arrayOf,
  typeKey,
} from "../../../ir/nodes.js";
import {
  siteKey,
  Fn,
  str,
  num,
  bool,
  ref,
  strEq,
  or,
  assign,
  ifs,
  lib,
  optionFence,
  type ArmHandler,
  onArms,
  optionsRecordOf,
} from "./shared.js";

/* ── the promisified execFile ─────────────────────────────────────────── */

/** The normalized execFile options record every %execFileAsync helper
 * takes: cwd ("" = inherit), env (hasEnv + the [k, v, ...] pairs),
 * timeout (0 = none), the kill signal (killNum NaN unless a number was
 * given, else killName — "" for the SIGTERM default), shell ("" = none,
 * else the shell's path) and enc (0 = utf8 strings, 1 = Buffers). */
export function execNormShape(L: Lowerer): string {
  return L.shapes.intern([
    { name: "cwd", type: STRING },
    { name: "enc", type: F64 },
    { name: "hasEnv", type: BOOL },
    { name: "killName", type: STRING },
    { name: "killNum", type: F64 },
    { name: "pairs", type: arrayOf(STRING) },
    { name: "shell", type: STRING },
    { name: "timeout", type: F64 },
  ]);
}

/** The literal path's members as a normalized record (no shell, utf8). */
export function execNormLiteral(L: Lowerer, cwd: IrExpr, env: IrExpr, envShapeId: string, timeout: IrExpr, loc: SrcLoc): IrExpr {
  const envT: IrType = { kind: "record", shapeId: envShapeId };
  return {
    kind: "recordLit",
    fields: [
      { name: "cwd", value: cwd },
      { name: "enc", value: num(0, loc) },
      { name: "hasEnv", value: { kind: "recordGet", obj: env, shapeId: envShapeId, field: "has", type: BOOL, loc } },
      { name: "killName", value: str("", loc) },
      { name: "killNum", value: num(NaN, loc) },
      { name: "pairs", value: { kind: "recordGet", obj: env, shapeId: envShapeId, field: "pairs", type: arrayOf(STRING), loc } },
      { name: "shell", value: str("", loc) },
      { name: "timeout", value: timeout },
    ],
    type: { kind: "record", shapeId: execNormShape(L) },
    loc,
  };
  void envT;
}

/** The members the promisified execFile reads (Node's execFile passes the
 * rest of its options nowhere); each handled kind is a declared arm. */
function execFileMemberStmts(L: Lowerer, rec: IrExpr, shapeId: string, encPresent: boolean, blame: ts.Node, loc: SrcLoc, v: Record<string, string>): IrStmt[] {
  const shape = L.shapes.get(shapeId);
  if (!shape) throw new Error(`lowerer bug: options shape ${shapeId} unknown`);
  const out: IrStmt[] = [];
  const skip: ArmHandler = () => [];
  const what = (name: string): string => `the promisified execFile option '${name}'`;
  for (const field of shape.fields) {
    const read: IrExpr = { kind: "recordGet", obj: rec, shapeId, field: field.name, type: field.type, loc };
    const fence = (): IrStmt[] => [optionFence(what(field.name), loc)];
    switch (field.name) {
      case "cwd":
        out.push(...onArms(L, read, field.type, {
          string: (s) => [assign(v.cwd!, s, loc)],
          // A file: URL is its path (Node's getValidatedPath); any other
          // scheme throws Node's ERR_INVALID_URL_SCHEME there.
          url: (u) => [assign(v.cwd!, lib("url.fileURLToPathUrl", [u], STRING, loc), loc)],
          undefinedT: skip,
        }, blame, what("cwd"), loc));
        break;
      case "env":
        out.push(...onArms(L, read, field.type, {
          record: (r, arm) => {
            const helper = L.childEnvPairsHelper((arm as IrType & { kind: "record" }).shapeId, loc);
            if (helper === null) L.noLowering(`${what("env")} of type '${L.fmt(arm)}'`, blame, "env values must be strings (or string | undefined)");
            return [
              assign(v.hasEnv!, bool(true, loc), loc),
              assign(v.pairs!, { kind: "call", callee: helper, args: [r], type: arrayOf(STRING), loc }, loc),
            ];
          },
          undefinedT: skip,
        }, blame, what("env"), loc));
        break;
      case "timeout":
        out.push(...onArms(L, read, field.type, { f64: (n) => [assign(v.timeout!, n, loc)], undefinedT: skip }, blame, what("timeout"), loc));
        break;
      case "killSignal":
        out.push(...onArms(L, read, field.type, {
          string: (s) => [assign(v.killName!, s, loc), assign(v.killNum!, num(NaN, loc), loc)],
          f64: (n) => [assign(v.killNum!, n, loc)],
          undefinedT: skip,
        }, blame, what("killSignal"), loc));
        break;
      case "shell":
        out.push(...onArms(L, read, field.type, {
          // Node's shell: true is /bin/sh on POSIX; a string is the
          // shell's path ("" is no shell — Node tests truthiness).
          bool: (b) => [ifs(b, [assign(v.shell!, str("/bin/sh", loc), loc)], [assign(v.shell!, str("", loc), loc)], loc)],
          string: (s) => [assign(v.shell!, s, loc)],
          undefinedT: skip,
        }, blame, what("shell"), loc));
        break;
      case "encoding":
        out.push(...onArms(L, read, field.type, {
          // utf8 strings, or Buffers for "buffer"/null; Node decodes every
          // other valid encoding and answers Buffers for an invalid one —
          // not built: the run-time fence.
          string: (s) => [
            ifs(or(strEq(s, str("utf8", loc), loc), strEq(s, str("utf-8", loc), loc), loc),
              [assign(v.enc!, num(0, loc), loc)],
              [ifs(strEq(s, str("buffer", loc), loc), [assign(v.enc!, num(1, loc), loc)], [optionFence("the promisified execFile with an encoding other than \"utf8\", \"utf-8\", \"buffer\" or null", loc)], loc)],
              loc),
          ],
          nullT: () => [assign(v.enc!, num(1, loc), loc)],
          // A present key holding undefined is Node's Buffer request; an
          // absent one (an optional key — S091) the utf8 default.
          undefinedT: encPresent ? () => [optionFence("an explicit 'encoding' that may be undefined in the async exec options (Node answers Buffers for a present undefined key, strings for an absent one)", loc)] : skip,
        }, blame, what("encoding"), loc));
        break;
      case "signal":
        // An AbortSignal (types.ts slots it as a dynamic value): not
        // honored — present ends the program by name.
        if (field.type.kind === "dyn") {
          out.push(ifs({ kind: "dynTest", test: "undefined", negated: true, value: read, type: BOOL, loc }, fence(), null, loc));
        } else {
          out.push(...onArms(L, read, field.type, { undefinedT: skip }, blame, what("signal"), loc));
        }
        break;
      case "uid":
      case "gid":
        out.push(...onArms(L, read, field.type, { f64: fence, undefinedT: skip }, blame, what(field.name), loc));
        break;
      // Accepted without effect: maxBuffer is not enforced (SEMANTICS.md
      // S085 (d)); the Windows-only switches are POSIX no-ops in Node.
      case "maxBuffer":
      case "windowsHide":
      case "windowsVerbatimArguments":
        break;
      default:
        // Node's execFile reads nothing else.
        break;
    }
  }
  return out;
}

/** `%cpopts.execFile.<n>(o) -> norm` — the run-time reader of one options
 * type (a record, or a record | undefined | null union). */
export function execFileNormHelper(L: Lowerer, optsT: IrType, encPresent: boolean, blame: ts.Node, loc: SrcLoc): string {
  const key = `cpopts.execFile:${encPresent}:${typeKey(optsT)}:${siteKey(loc)}`;
  const hit = L.widthHelpers.get(key);
  if (hit) return hit;
  const recT = optionsRecordOf(L, optsT);
  if (recT === null) {
    L.noLowering(
      `the promisified execFile with options of type '${L.fmt(optsT)}'`,
      blame,
      "pass an options object (a literal, a typed ExecFileOptions value, or a spread of one)",
    );
  }
  const name = `%cpopts.execFile.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const f = new Fn(loc);
  const o = f.local("o", optsT, false);
  const v: Record<string, string> = {
    cwd: f.local("cwd", STRING),
    enc: f.local("enc", F64),
    hasEnv: f.local("hasEnv", BOOL),
    killName: f.local("killName", STRING),
    killNum: f.local("killNum", F64),
    pairs: f.local("pairs", arrayOf(STRING)),
    shell: f.local("shell", STRING),
    timeout: f.local("timeout", F64),
  };
  const body: IrStmt[] = [
    { kind: "varDecl", localId: v.cwd!, init: str("", loc), loc },
    { kind: "varDecl", localId: v.enc!, init: num(0, loc), loc },
    { kind: "varDecl", localId: v.hasEnv!, init: bool(false, loc), loc },
    { kind: "varDecl", localId: v.killName!, init: str("", loc), loc },
    { kind: "varDecl", localId: v.killNum!, init: num(NaN, loc), loc },
    { kind: "varDecl", localId: v.pairs!, init: { kind: "arrayLit", elems: [], type: arrayOf(STRING), loc }, loc },
    { kind: "varDecl", localId: v.shell!, init: str("", loc), loc },
    { kind: "varDecl", localId: v.timeout!, init: num(0, loc), loc },
  ];
  if (optsT.kind === "record") {
    body.push(...execFileMemberStmts(L, ref(o, optsT, loc), recT.shapeId, encPresent, blame, loc, v));
  } else if (optsT.kind === "union") {
    const tag = L.armTag(optsT.unionId, recT);
    const r = f.local("r", recT, false);
    body.push(ifs(
      { kind: "unionIsTag", unionId: optsT.unionId, tag, negated: false, value: ref(o, optsT, loc), type: BOOL, loc },
      [
        { kind: "varDecl", localId: r, init: { kind: "unionNarrow", unionId: optsT.unionId, tag, value: ref(o, optsT, loc), type: recT, loc }, loc },
        ...execFileMemberStmts(L, ref(r, recT, loc), recT.shapeId, encPresent, blame, loc, v),
      ],
      null,
      loc,
    ));
  }
  const normT: IrType = { kind: "record", shapeId: execNormShape(L) };
  body.push({
    kind: "return",
    value: {
      kind: "recordLit",
      fields: Object.keys(v).sort().map((k) => ({ name: k, value: ref(v[k]!, f.locals.find((l) => l.id === v[k])!.type, loc) })),
      type: normT,
      loc,
    },
    loc,
  });
  L.liftedFns.push({ name, params: [{ localId: o, name: "o", type: optsT }], returnType: normT, locals: f.locals, body, loc });
  return name;
}
