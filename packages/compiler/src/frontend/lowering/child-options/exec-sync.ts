/* execSync / execFileSync over an options value: the members they read
 * as the cp.execSync arguments (execSyncMemberStmts), the interned
 * reader (execSyncValueHelper) and its call (execSyncValueCall). */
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
  utf8Test,
  or,
  assign,
  ifs,
  lib,
  optionFence,
  type ArmHandler,
  onArms,
  optionsRecordOf,
  isUtf8Spelling,
} from "./shared.js";
import { optionMember } from "../builtins/args.js";
import { literalArgOf } from "../exprs/literal-arg.js";

/* ── execSync / execFileSync ──────────────────────────────────────────── */

/** The members execSync/execFileSync read from an options value, as the
 * cp.execSync arguments: cwd, env, input (a string), timeout, stdio (the
 * literal path's modes: stdout 1 capture / 0 ignore / 2 inherit, + 4 for
 * an inherited stdin; stderr 0 capture-and-echo / 1 capture / 2 ignore /
 * 3 inherit), the utf8 encoding (anything else is a Buffer result, not
 * built), and the SIGTERM kill signal. The rest that Node honors fences
 * by name when present. */
function execSyncMemberStmts(L: Lowerer, rec: IrExpr, shapeId: string, shell: boolean, discarded: boolean, blame: ts.Node, loc: SrcLoc, v: Record<string, string>): IrStmt[] {
  const shape = L.shapes.get(shapeId);
  if (!shape) throw new Error(`lowerer bug: options shape ${shapeId} unknown`);
  const fam = shell ? "execSync" : "execFileSync";
  const what = (name: string): string => `${fam} option '${name}'`;
  const out: IrStmt[] = [];
  const skip: ArmHandler = () => [];
  let sawEncoding = false;
  // One fd's stdio string, the literal path's modeOf.
  const modeOf = (s: IrExpr, fd: 0 | 1 | 2): IrStmt[] => {
    const isS = (x: string): IrExpr => strEq(s, str(x, loc), loc);
    const pipe: IrStmt[] = fd === 2 ? [assign(v.errMode!, num(1, loc), loc)] : [];
    const ignore: IrStmt[] = fd === 1 ? [assign(v.outMode!, num(0, loc), loc)] : fd === 2 ? [assign(v.errMode!, num(2, loc), loc)] : [];
    const inherit: IrStmt[] =
      fd === 0 ? [assign(v.inInherit!, bool(true, loc), loc)] : fd === 1 ? [assign(v.outMode!, num(2, loc), loc)] : [assign(v.errMode!, num(3, loc), loc)];
    return [
      ifs(isS("pipe"), pipe, [
        ifs(isS("ignore"), ignore, [
          ifs(isS("inherit"), inherit, [optionFence(`${fam} with a stdio mode other than "pipe", "ignore" or "inherit"`, loc)], loc),
        ], loc),
      ], loc),
    ];
  };
  for (const field of shape.fields) {
    const read: IrExpr = { kind: "recordGet", obj: rec, shapeId, field: field.name, type: field.type, loc };
    const fence = (): IrStmt[] => [optionFence(what(field.name), loc)];
    switch (field.name) {
      case "cwd":
        out.push(...onArms(L, read, field.type, {
          string: (s) => [assign(v.cwd!, s, loc)],
          url: (u) => [assign(v.cwd!, lib("url.fileURLToPathUrl", [u], STRING, loc), loc)],
          undefinedT: skip,
        }, blame, what("cwd"), loc));
        break;
      case "env":
        out.push(...onArms(L, read, field.type, {
          record: (r, arm) => {
            const helper = L.envToPairsHelper((arm as IrType & { kind: "record" }).shapeId, loc);
            if (helper === null) L.noLowering(`${what("env")} of type '${L.fmt(arm)}'`, blame, "env values must be strings (or string | undefined)");
            return [
              assign(v.hasEnv!, bool(true, loc), loc),
              assign(v.pairs!, { kind: "call", callee: helper, args: [r], type: arrayOf(STRING), loc }, loc),
            ];
          },
          undefinedT: skip,
        }, blame, what("env"), loc));
        break;
      case "input":
        out.push(...onArms(L, read, field.type, {
          string: (s) => [assign(v.input!, s, loc), assign(v.hasInput!, bool(true, loc), loc)],
          bytes: () => [optionFence(`${fam} with a Buffer input`, loc)],
          undefinedT: skip,
        }, blame, what("input"), loc));
        break;
      case "timeout":
        out.push(...onArms(L, read, field.type, { f64: (n) => [assign(v.timeout!, n, loc)], undefinedT: skip }, blame, what("timeout"), loc));
        break;
      case "stdio":
        out.push(...onArms(L, read, field.type, {
          string: (s) => [...modeOf(s, 0), ...modeOf(s, 1), ...modeOf(s, 2)],
          array: (a, arm) => {
            const elemT = (arm as IrType & { kind: "array" }).elem;
            const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc };
            const stmts: IrStmt[] = [];
            for (let i = 0; i < 3; i++) {
              const el: IrExpr = { kind: "arrayGet", arr: a, index: num(i, loc), type: elemT, loc };
              // A slot past the end, null or undefined is Node's "pipe".
              const pipe = modeOf(str("pipe", loc), i as 0 | 1 | 2);
              stmts.push(ifs({ kind: "bin", op: ">", left: len, right: num(i, loc), type: BOOL, loc }, onArms(L, el, elemT, {
                string: (s) => modeOf(s, i as 0 | 1 | 2),
                f64: () => [optionFence(`${fam} with a number fd in stdio`, loc)],
                nullT: () => pipe,
                undefinedT: () => pipe,
              }, blame, what("stdio"), loc), pipe, loc));
            }
            stmts.push(ifs({ kind: "bin", op: ">", left: len, right: num(3, loc), type: BOOL, loc }, [optionFence(`${fam} with more than three stdio slots`, loc)], null, loc));
            return stmts;
          },
          undefinedT: skip,
        }, blame, what("stdio"), loc));
        break;
      case "encoding":
        sawEncoding = true;
        out.push(...onArms(L, read, field.type, {
          // A dropped result may be a Buffer: the raw echo is Node's then.
          string: (s) => [ifs(or(utf8Test(L, s, loc), discarded ? strEq(s, str("buffer", loc), loc) : bool(false, loc), loc), [],
            [optionFence(`${fam} with an encoding other than "utf8" or "utf-8" in any letter case (outputs are captured as utf8)`, loc)], loc)],
          nullT: () => (discarded ? [] : [optionFence(`${fam} without an encoding (Node returns a Buffer)`, loc)]),
          undefinedT: () => (discarded ? [] : [optionFence(`${fam} without an encoding (Node returns a Buffer)`, loc)]),
        }, blame, what("encoding"), loc));
        break;
      case "killSignal":
        out.push(...onArms(L, read, field.type, {
          string: (s) => [ifs(strEq(s, str("SIGTERM", loc), loc), [], fence(), loc)],
          f64: (n) => [ifs({ kind: "bin", op: "===", left: n, right: num(15, loc), type: BOOL, loc }, [], fence(), loc)],
          undefinedT: skip,
        }, blame, what("killSignal"), loc));
        break;
      case "shell":
        out.push(...onArms(L, read, field.type, {
          // execSync's own shell is /bin/sh; execFileSync runs no shell.
          string: (s) => (shell ? [ifs(strEq(s, str("/bin/sh", loc), loc), [], fence(), loc)] : [ifs(strEq(s, str("", loc), loc), [], fence(), loc)]),
          bool: (b) => (shell ? [] : [ifs(b, fence(), null, loc)]),
          undefinedT: skip,
        }, blame, what("shell"), loc));
        break;
      case "uid":
      case "gid":
        out.push(...onArms(L, read, field.type, { f64: fence, undefinedT: skip }, blame, what(field.name), loc));
        break;
      case "argv0":
        out.push(...onArms(L, read, field.type, { string: fence, undefinedT: skip }, blame, what(field.name), loc));
        break;
      case "detached":
        out.push(...onArms(L, read, field.type, { bool: (b) => [ifs(b, fence(), null, loc)], undefinedT: skip }, blame, what(field.name), loc));
        break;
      case "signal":
        if (field.type.kind === "dyn") {
          out.push(ifs({ kind: "dynTest", test: "undefined", negated: true, value: read, type: BOOL, loc }, fence(), null, loc));
        }
        break;
      // maxBuffer is not enforced (SEMANTICS.md S085 (d)); the rest are
      // POSIX no-ops in Node.
      default:
        break;
    }
  }
  if (!sawEncoding && !discarded) out.push(optionFence(`${fam} without an encoding (Node returns a Buffer)`, loc));
  return out;
}

/** `%cpopts.execSync.<n>(file, argv, o) -> string` — execSync (shell) or
 * execFileSync over an options value: the members read, then cp.execSync. */
function execSyncValueHelper(L: Lowerer, shell: boolean, discarded: boolean, optsT: IrType, blame: ts.Node, loc: SrcLoc): string {
  const key = `cpopts.execSync:${shell}:${discarded}:${typeKey(optsT)}:${siteKey(loc)}`;
  const hit = L.widthHelpers.get(key);
  if (hit) return hit;
  const fam = shell ? "execSync" : "execFileSync";
  const recT = optionsRecordOf(L, optsT);
  if (recT === null) {
    L.noLowering(`${fam} with options of type '${L.fmt(optsT)}'`, blame, "pass an options object (a literal, a typed options value, or a spread of one)");
  }
  const name = `%cpopts.execSync.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const f = new Fn(loc);
  const strArr = arrayOf(STRING);
  const file = f.local("file", STRING, false);
  const argv = f.local("argv", strArr, false);
  const o = f.local("o", optsT, false);
  const v: Record<string, string> = {
    input: f.local("input", STRING),
    hasInput: f.local("hasInput", BOOL),
    cwd: f.local("cwd", STRING),
    hasEnv: f.local("hasEnv", BOOL),
    pairs: f.local("pairs", strArr),
    timeout: f.local("timeout", F64),
    outMode: f.local("outMode", F64),
    errMode: f.local("errMode", F64),
    inInherit: f.local("inInherit", BOOL),
  };
  const decl = (id: string, init: IrExpr): IrStmt => ({ kind: "varDecl", localId: id, init, loc });
  const body: IrStmt[] = [
    decl(v.input!, str("", loc)),
    decl(v.hasInput!, bool(false, loc)),
    decl(v.cwd!, str("", loc)),
    decl(v.hasEnv!, bool(false, loc)),
    decl(v.pairs!, { kind: "arrayLit", elems: [], type: strArr, loc }),
    decl(v.timeout!, num(0, loc)),
    decl(v.outMode!, num(1, loc)),
    decl(v.errMode!, num(0, loc)),
    decl(v.inInherit!, bool(false, loc)),
  ];
  if (optsT.kind === "record") {
    body.push(...execSyncMemberStmts(L, ref(o, optsT, loc), recT.shapeId, shell, discarded, blame, loc, v));
  } else if (optsT.kind === "union") {
    const tag = L.armTag(optsT.unionId, recT);
    const r = f.local("r", recT, false);
    body.push(ifs(
      { kind: "unionIsTag", unionId: optsT.unionId, tag, negated: false, value: ref(o, optsT, loc), type: BOOL, loc },
      [
        { kind: "varDecl", localId: r, init: { kind: "unionNarrow", unionId: optsT.unionId, tag, value: ref(o, optsT, loc), type: recT, loc }, loc },
        ...execSyncMemberStmts(L, ref(r, recT, loc), recT.shapeId, shell, discarded, blame, loc, v),
      ],
      discarded ? null : [optionFence(`${fam} without an encoding (Node returns a Buffer)`, loc)],
      loc,
    ));
  }
  const g = (id: string, t: IrType): IrExpr => ref(id, t, loc);
  const outArg: IrExpr = {
    kind: "ternary",
    cond: g(v.inInherit!, BOOL),
    then: { kind: "bin", op: "+", left: g(v.outMode!, F64), right: num(4, loc), type: F64, loc },
    else_: g(v.outMode!, F64),
    type: F64,
    loc,
  };
  body.push({
    kind: "return",
    value: lib("cp.execSync", [
      ref(file, STRING, loc), ref(argv, strArr, loc), bool(shell, loc), g(v.input!, STRING), g(v.hasInput!, BOOL),
      g(v.cwd!, STRING), g(v.hasEnv!, BOOL), g(v.pairs!, strArr), g(v.timeout!, F64), outArg, g(v.errMode!, F64),
    ], STRING, loc),
    loc,
  });
  L.liftedFns.push({
    name,
    params: [
      { localId: file, name: "file", type: STRING },
      { localId: argv, name: "argv", type: strArr },
      { localId: o, name: "o", type: optsT },
    ],
    returnType: STRING,
    locals: f.locals,
    body,
    loc,
  });
  return name;
}

/** Is the call a statement whose result is dropped (in parentheses)? */
function resultDiscarded(expr: ts.CallExpression): boolean {
  let at: ts.Node = expr;
  while (at.parent !== undefined && ts.isParenthesizedExpression(at.parent)) at = at.parent;
  return at.parent !== undefined && ts.isExpressionStatement(at.parent);
}

/** Can the reader take the options literal `obj` of the call `expr` as
 * the literal path would lower it: a statement that drops the result, or
 * a literal with an `encoding` member whose type is a utf8 spelling (the
 * literal path lowers no other), so that the result is a string?
 * Decided on the literal's own members, never the call's declared type:
 * a declaration that answers `string` for every execSync (the shipped
 * one) would send an encoding-less literal here, which the reader stops
 * at its "without an encoding" fence where the literal path runs. */
export function execSyncReaderTakes(L: Lowerer, expr: ts.CallExpression, obj: ts.ObjectLiteralExpression): boolean {
  if (resultDiscarded(expr)) return true;
  return obj.properties.some((p) => {
    const m = optionMember(p);
    if (m === null || m.name !== "encoding") return false;
    const v = literalArgOf(L, m.value).value;
    return typeof v === "string" && isUtf8Spelling(v);
  });
}

/** execSync/execFileSync(…, <options value>) → the interned reader's call.
 * The result must be typed as a string (the utf8 encoding), unless the
 * call is a statement whose result is dropped. */
export function execSyncValueCall(L: Lowerer, expr: ts.CallExpression, file: IrExpr, argv: IrExpr, shell: boolean, opts: IrExpr, blame: ts.Node, loc: SrcLoc): IrExpr {
  const discarded = resultDiscarded(expr);
  if (L.mapTypeOf(L.typeOf(expr))?.kind !== "string" && !discarded) {
    L.noLowering(
      `${shell ? "execSync" : "execFileSync"} with an options value whose result is not typed as a string (without a utf8 encoding, Node returns a Buffer)`,
      expr,
      'type the options with encoding: "utf8" (ExecSyncOptionsWithStringEncoding), or discard the result',
    );
  }
  const helper = execSyncValueHelper(L, shell, discarded, opts.type, blame, loc);
  return { kind: "call", callee: helper, args: [file, argv, opts], type: STRING, loc };
}
