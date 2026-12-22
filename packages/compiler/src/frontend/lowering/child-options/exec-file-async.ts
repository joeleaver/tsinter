/* The promisified execFile's settlement: the interned async helper
 * (execFileAsyncValueHelper — the options read, the child, and Node's
 * resolution or rejection with its properties, SEMANTICS.md S134), the
 * result fields' output representations (outKindOf, outValue), and the
 * call over an options value (execFileAsyncValueCall). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  BYTES_U8,
  DYN,
  F64,
  type IrBytesKind,
  type IrExpr,
  type IrStmt,
  type IrType,
  NULL_T,
  SPAWNRES_T,
  STRING,
  type SrcLoc,
  arrayOf,
  typeKey,
} from "../../../ir/nodes.js";
import { refuseEncodingWrites, encodingKeyPresent } from "./encoding.js";
import { execNormShape, execFileNormHelper } from "./exec-file-norm.js";
import {
  ERROR_T,
  siteKey,
  Fn,
  str,
  num,
  ref,
  cat,
  strEq,
  and,
  or,
  assign,
  ifs,
  lib,
  dynOf,
  unitDyn,
  optionFence,
  armsOf,
} from "./shared.js";

/** The output representations a result field can ask for. */
type OutKind = "string" | "bytes" | "union";

function outKindOf(L: Lowerer, t: IrType, blame: ts.Node): OutKind {
  if (t.kind === "string") return "string";
  if (t.kind === "bytes" && t.elem === "u8") return "bytes";
  if (t.kind === "union") {
    const arms = armsOf(L, t);
    if (arms.length === 2 && arms.some((a) => a.kind === "string") && arms.some((a) => a.kind === "bytes" && a.elem === "u8")) return "union";
  }
  L.noLowering(`the promisified execFile with a '${L.fmt(t)}' result`, blame);
}

/** The bytes a latin1 text stands for, one per character. */
function latin1Bytes(text: IrExpr, bytesKind: IrBytesKind, loc: SrcLoc): IrExpr {
  return { kind: "libCall", fn: "buffer.fromStr", args: [text, str("latin1", loc)], bytesKind, type: BYTES_U8, loc };
}

/** One captured stream as the result field's type, given the run-time
 * enc (0 utf8 / 1 Buffer) and the captured text (latin1 under enc 1). */
function outValue(L: Lowerer, kind: OutKind, t: IrType, text: IrExpr, raw: IrExpr, loc: SrcLoc): { pre: IrStmt[]; value: IrExpr } {
  const bytes: IrExpr = latin1Bytes(text, "Buffer", loc);
  if (kind === "string") {
    return { pre: [ifs(raw, [optionFence("the promisified execFile with a Buffer encoding where the result is typed as a string", loc)], null, loc)], value: text };
  }
  if (kind === "bytes") {
    return { pre: [ifs(raw, [], [optionFence("the promisified execFile with a string encoding where the result is typed as a Buffer", loc)], loc)], value: bytes };
  }
  if (t.kind !== "union") throw new Error("lowerer bug: union out kind");
  return {
    pre: [],
    value: {
      kind: "ternary",
      cond: raw,
      then: { kind: "unionWrap", unionId: t.unionId, tag: L.armTag(t.unionId, BYTES_U8), value: bytes, type: t, loc },
      else_: { kind: "unionWrap", unionId: t.unionId, tag: L.armTag(t.unionId, STRING), value: text, type: t, loc },
      type: t,
      loc,
    },
  };
}

/** The interned ASYNC `%execFileAsync.v.<n>(cmd, argv, o) -> result`: the
 * options read (inside the promise, so their throws reject — Node's
 * promisify runs execFile inside the executor), the child, and Node's
 * settlement. One per (options type, result shape). */
function execFileAsyncValueHelper(L: Lowerer, optsT: IrType, resT: IrType & { kind: "record" }, encPresent: boolean, blame: ts.Node, loc: SrcLoc): string {
  const key = `execFileAsync.v:${encPresent}:${typeKey(optsT)}:${resT.shapeId}:${siteKey(loc)}`;
  const hit = L.widthHelpers.get(key);
  if (hit) return hit;
  const normT: IrType = { kind: "record", shapeId: execNormShape(L) };
  const normShape = normT.shapeId;
  const isNorm = optsT.kind === "record" && optsT.shapeId === normShape;
  const reader = isNorm ? null : execFileNormHelper(L, optsT, encPresent, blame, loc);
  const resShape = L.shapes.get(resT.shapeId);
  const outT = resShape?.fields.find((x) => x.name === "stdout")?.type;
  const errT = resShape?.fields.find((x) => x.name === "stderr")?.type;
  if (!resShape || resShape.fields.length !== 2 || outT === undefined || errT === undefined) {
    L.noLowering(`the promisified execFile with a '${L.fmt(resT)}' result`, blame);
  }
  const outKind = outKindOf(L, outT, blame);
  const errKind = outKindOf(L, errT, blame);
  const name = `%execFileAsync.v.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const f = new Fn(loc);
  const strArr = arrayOf(STRING);
  const cmd = f.local("cmd", STRING, false);
  const argv = f.local("argv", strArr, false);
  const o = f.local("o", optsT, false);
  const n = f.local("n", normT, false);
  const file = f.local("file", STRING);
  const args = f.local("args", strArr);
  const cmdText = f.local("cmdText", STRING, false);
  const r = f.local("r", SPAWNRES_T, false);
  const raw = f.local("raw", BOOL, false);
  const outS = f.local("outS", STRING, false);
  const errS = f.local("errS", STRING, false);
  const errText = f.local("errText", STRING, false);
  const en = f.local("en", STRING, false);
  const e = f.local("e", ERROR_T);
  const d = f.local("d", DYN);
  const nf = (field: string, type: IrType): IrExpr => ({ kind: "recordGet", obj: ref(n, normT, loc), shapeId: normShape, field, type, loc });
  const argvRef = ref(argv, strArr, loc);
  const joined = (arr: IrExpr): IrExpr => ({ kind: "arrIntrinsic", method: "join", receiver: arr, args: [str(" ", loc)], type: STRING, loc });
  const lenGt0 = (arr: IrExpr): IrExpr => ({
    kind: "bin",
    op: ">",
    left: { kind: "arrIntrinsic", method: "length", receiver: arr, args: [], type: F64, loc },
    right: num(0, loc),
    type: BOOL,
    loc,
  });
  const out = outValue(L, outKind, outT, ref(outS, STRING, loc), ref(raw, BOOL, loc), loc);
  const err = outValue(L, errKind, errT, ref(errS, STRING, loc), ref(raw, BOOL, loc), loc);
  const keySet = (k: string, value: IrExpr): IrStmt => ({
    kind: "exprStmt",
    expr: lib("dyn.keySet", [ref(d, DYN, loc), str(k, loc), value], { kind: "void" }, loc),
    loc,
  });
  const outDyn = (kind: OutKind, text: string): IrExpr => {
    const s = ref(text, STRING, loc);
    const asBytes = dynOf(latin1Bytes(s, "Buffer", loc), loc);
    if (kind === "string") return dynOf(s, loc);
    if (kind === "bytes") return asBytes;
    return { kind: "ternary", cond: ref(raw, BOOL, loc), then: asBytes, else_: dynOf(s, loc), type: DYN, loc };
  };
  const statusT = unionOf(L, [F64, NULL_T]);
  const signalT = unionOf(L, [STRING, NULL_T]);
  const status: IrExpr = lib("spawnRes.status", [ref(r, SPAWNRES_T, loc)], statusT, loc);
  const signal: IrExpr = lib("spawnRes.signal", [ref(r, SPAWNRES_T, loc)], signalT, loc);
  const unionToDyn = (u: IrExpr, uT: IrType, arm: IrType): IrExpr => {
    if (uT.kind !== "union") throw new Error("lowerer bug: status/signal union");
    return {
      kind: "ternary",
      cond: { kind: "unionIsTag", unionId: uT.unionId, tag: L.armTag(uT.unionId, NULL_T), negated: false, value: u, type: BOOL, loc },
      then: unitDyn("null", loc),
      else_: dynOf({ kind: "unionNarrow", unionId: uT.unionId, tag: L.armTag(uT.unionId, arm), value: u, type: arm, loc }, loc),
      type: DYN,
      loc,
    };
  };
  const failed: IrExpr = or(
    { kind: "unionIsTag", unionId: (statusT as IrType & { kind: "union" }).unionId, tag: L.armTag((statusT as IrType & { kind: "union" }).unionId, NULL_T), negated: false, value: status, type: BOOL, loc },
    {
      kind: "bin",
      op: "!==",
      left: { kind: "unionNarrow", unionId: (statusT as IrType & { kind: "union" }).unionId, tag: L.armTag((statusT as IrType & { kind: "union" }).unionId, F64), value: status, type: F64, loc },
      right: num(0, loc),
      type: BOOL,
      loc,
    },
    loc,
  );
  // The common tail of both rejections: cmd, stdout, stderr; then throw.
  const tail: IrStmt[] = [
    keySet("cmd", dynOf(ref(cmdText, STRING, loc), loc)),
    keySet("stdout", outDyn(outKind, outS)),
    keySet("stderr", outDyn(errKind, errS)),
    { kind: "throw", value: ref(e, ERROR_T, loc), loc },
  ];
  const body: IrStmt[] = [
    { kind: "varDecl", localId: e, init: null, loc },
    { kind: "varDecl", localId: d, init: null, loc },
    { kind: "varDecl", localId: n, init: reader === null ? ref(o, optsT, loc) : { kind: "call", callee: reader, args: [ref(o, optsT, loc)], type: normT, loc }, loc },
    // Node's error text and `cmd`: the file and args as given.
    {
      kind: "varDecl",
      localId: cmdText,
      init: {
        kind: "ternary",
        cond: lenGt0(argvRef),
        then: cat(cat(ref(cmd, STRING, loc), str(" ", loc), loc), joined(argvRef), loc),
        else_: ref(cmd, STRING, loc),
        type: STRING,
        loc,
      },
      loc,
    },
    { kind: "varDecl", localId: file, init: ref(cmd, STRING, loc), loc },
    { kind: "varDecl", localId: args, init: argvRef, loc },
    // shell: the shell runs `-c <file args...>` (Node joins with spaces).
    ifs(strEq(nf("shell", STRING), str("", loc), loc, true), [
      // Node prints its DEP0190 DeprecationWarning (with its pid) the
      // first time a shell gets arguments — not built.
      ifs(lenGt0(argvRef), [optionFence("the promisified execFile with the shell option and an arguments list (Node prints its DEP0190 deprecation warning)", loc)], null, loc),
      assign(file, nf("shell", STRING), loc),
      assign(args, { kind: "arrayLit", elems: [str("-c", loc), ref(cmdText, STRING, loc)], type: strArr, loc }, loc),
    ], null, loc),
    { kind: "varDecl", localId: raw, init: { kind: "bin", op: "===", left: nf("enc", F64), right: num(1, loc), type: BOOL, loc }, loc },
    {
      kind: "varDecl",
      localId: r,
      init: lib("cp.execFileRun", [
        ref(file, STRING, loc),
        ref(args, strArr, loc),
        nf("cwd", STRING),
        nf("hasEnv", BOOL),
        nf("pairs", strArr),
        nf("timeout", F64),
        nf("killName", STRING),
        nf("killNum", F64),
        ref(raw, BOOL, loc),
      ], SPAWNRES_T, loc),
      loc,
    },
    { kind: "varDecl", localId: outS, init: lib("spawnRes.stdout", [ref(r, SPAWNRES_T, loc)], STRING, loc), loc },
    { kind: "varDecl", localId: errS, init: lib("spawnRes.stderr", [ref(r, SPAWNRES_T, loc)], STRING, loc), loc },
    // The message's stderr is the decoded text (Node's template literal
    // over a Buffer decodes utf8).
    {
      kind: "varDecl",
      localId: errText,
      init: {
        kind: "ternary",
        cond: ref(raw, BOOL, loc),
        then: { kind: "bytesIntrinsic", method: "toString", receiver: latin1Bytes(ref(errS, STRING, loc), "internal", loc), args: [str("utf8", loc)], type: STRING, loc },
        else_: ref(errS, STRING, loc),
        type: STRING,
        loc,
      },
      loc,
    },
    { kind: "varDecl", localId: en, init: lib("spawnRes.errName", [ref(r, SPAWNRES_T, loc)], STRING, loc), loc },
    // A spawn failure (any errno but a timeout's): Node's "spawn <file>
    // <CODE>" with errno, code, syscall, path, spawnargs.
    ifs(and(strEq(ref(en, STRING, loc), str("", loc), loc, true), strEq(ref(en, STRING, loc), str("ETIMEDOUT", loc), loc, true), loc), [
      {
        kind: "assign",
        localId: e,
        value: lib("error.newCoded", [cat(cat(cat(str("spawn ", loc), ref(file, STRING, loc), loc), str(" ", loc), loc), ref(en, STRING, loc), loc), ref(en, STRING, loc)], ERROR_T, loc),
        loc,
      },
      assign(d, dynOf(ref(e, ERROR_T, loc), loc), loc),
      keySet("errno", dynOf(lib("spawnRes.errno", [ref(r, SPAWNRES_T, loc)], F64, loc), loc)),
      keySet("code", dynOf(ref(en, STRING, loc), loc)),
      keySet("syscall", dynOf(cat(str("spawn ", loc), ref(file, STRING, loc), loc), loc)),
      keySet("path", dynOf(ref(file, STRING, loc), loc)),
      keySet("spawnargs", dynOf({ kind: "arrIntrinsic", method: "slice", receiver: ref(args, strArr, loc), args: [num(0, loc)], type: strArr, loc }, loc)),
      ...tail,
    ], null, loc),
    // A non-zero exit or a signal death (a timeout's kill included).
    ifs(failed, [
      {
        kind: "assign",
        localId: e,
        value: lib("error.newCoded", [cat(cat(cat(str("Command failed: ", loc), ref(cmdText, STRING, loc), loc), str("\n", loc), loc), ref(errText, STRING, loc), loc), str("", loc)], ERROR_T, loc),
        loc,
      },
      assign(d, dynOf(ref(e, ERROR_T, loc), loc), loc),
      keySet("code", unionToDyn(status, statusT, F64)),
      keySet("killed", dynOf(strEq(ref(en, STRING, loc), str("ETIMEDOUT", loc), loc), loc)),
      keySet("signal", unionToDyn(signal, signalT, STRING)),
      ...tail,
    ], null, loc),
    ...out.pre,
    ...err.pre,
    {
      kind: "return",
      value: {
        kind: "recordLit",
        fields: [
          { name: "stderr", value: err.value },
          { name: "stdout", value: out.value },
        ],
        type: resT,
        loc,
      },
      loc,
    },
  ];
  L.liftedFns.push({
    name,
    params: [
      { localId: cmd, name: "cmd", type: STRING },
      { localId: argv, name: "argv", type: strArr },
      { localId: o, name: "o", type: optsT },
    ],
    returnType: resT,
    async: true,
    locals: f.locals,
    body,
    loc,
  });
  return name;
}

/** The promisified execFile call over a lowered options VALUE (or the
 * literal path's normalized record): the interned async helper's call,
 * typed as the checker's result. */
export function execFileAsyncValueCall(L: Lowerer, expr: ts.CallExpression, cmd: IrExpr, argv: IrExpr, opts: IrExpr, blame: ts.Node, loc: SrcLoc): IrExpr {
  const resultT = L.mapTypeOf(L.typeOf(expr));
  // The checker's result: @types/node's `{ stdout; stderr }` literal (a
  // string or Buffer per field); the shipped fallback's promisify declares
  // the utf8 strings, interned here as the same record.
  let resT: IrType | null = resultT?.kind === "promise" && resultT.inner.kind === "record" ? resultT.inner : null;
  if (resT === null) {
    const awaited = L.checker.getAwaitedType(L.typeOf(expr));
    const outSym = awaited ? L.checker.getPropertyOfType(awaited, "stdout") : undefined;
    const errSym = awaited ? L.checker.getPropertyOfType(awaited, "stderr") : undefined;
    const isStr = (s: ts.Symbol | undefined): boolean => s !== undefined && (L.checker.getTypeOfSymbol(s).flags & ts.TypeFlags.String) !== 0;
    if (!isStr(outSym) || !isStr(errSym)) L.noLowering("the promisified execFile with this result type", expr);
    resT = { kind: "record", shapeId: L.shapes.intern([{ name: "stderr", type: STRING }, { name: "stdout", type: STRING }]) };
  }
  if (resT.kind !== "record") throw new Error("lowerer bug: execFile result");
  refuseEncodingWrites(L);
  const encPresent = blame !== expr && ts.isExpression(blame) && encodingKeyPresent(L, blame);
  const helper = execFileAsyncValueHelper(L, opts.type, resT, encPresent, blame, loc);
  return { kind: "call", callee: helper, args: [cmd, argv, opts], type: { kind: "promise", inner: resT }, loc };
}

/** The interned union of `arms` (canonical arm order). */
function unionOf(L: Lowerer, arms: IrType[]): IrType {
  const sorted = [...arms].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
  return { kind: "union", unionId: L.unions.intern(sorted) };
}
