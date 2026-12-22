/* spawn over an options value: the members spawn reads
 * (spawnMemberStmts), the interned reader (spawnValueHelper) and its
 * call (spawnValueCall). */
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
  cat,
  strEq,
  assign,
  ifs,
  lib,
  optionFence,
  type ArmHandler,
  onArms,
  optionsRecordOf,
} from "./shared.js";

/* ── spawn ────────────────────────────────────────────────────────────── */

/** The members spawn reads from an options value. stdio slots are
 * "ignore" / "inherit" (and a number fd for stdout/stderr); a piped slot
 * — Node's default for an absent stdio, a short array, null/undefined
 * entries, "pipe" and "overlapped" — and the members this build has no
 * spawn lowering for (timeout, killSignal, signal, uid, gid, argv0, a
 * shell with arguments) end the program by name when present. */
function spawnMemberStmts(L: Lowerer, f: Fn, rec: IrExpr, shapeId: string, blame: ts.Node, loc: SrcLoc, v: Record<string, string>, argv: IrExpr, cmdLine: IrExpr): IrStmt[] {
  const shape = L.shapes.get(shapeId);
  if (!shape) throw new Error(`lowerer bug: options shape ${shapeId} unknown`);
  const out: IrStmt[] = [];
  const skip: ArmHandler = () => [];
  const what = (name: string): string => `spawn option '${name}'`;
  const pipeFence = (): IrStmt[] => [optionFence("spawn with a piped stdio slot in an options value (\"pipe\", \"overlapped\", \"ipc\", null or undefined — an absent stdio is Node's \"pipe\")", loc)];
  // One slot's mode from a string: ignore 0, inherit 1, the rest piped.
  const modeOfString = (s: IrExpr, slots: string[]): IrStmt[] => [
    ifs(strEq(s, str("ignore", loc), loc), slots.map((m) => assign(m, num(0, loc), loc)),
      [ifs(strEq(s, str("inherit", loc), loc), slots.map((m) => assign(m, num(1, loc), loc)), pipeFence(), loc)], loc),
  ];
  let sawStdio = false;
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
      case "detached":
        out.push(...onArms(L, read, field.type, { bool: (b) => [assign(v.detached!, b, loc)], undefinedT: skip }, blame, what("detached"), loc));
        break;
      case "stdio": {
        sawStdio = true;
        const slots = [v.inMode!, v.outMode!, v.errMode!];
        out.push(...onArms(L, read, field.type, {
          string: (s) => modeOfString(s, slots),
          array: (a, arm) => {
            const elemT = (arm as IrType & { kind: "array" }).elem;
            const len: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: a, args: [], type: F64, loc };
            const stmts: IrStmt[] = [
              ifs({ kind: "bin", op: "!==", left: len, right: num(3, loc), type: BOOL, loc }, [optionFence("spawn with a stdio array of other than three slots in an options value", loc)], null, loc),
            ];
            for (let i = 0; i < 3; i++) {
              const el: IrExpr = { kind: "arrayGet", arr: a, index: num(i, loc), type: elemT, loc };
              stmts.push(...onArms(L, el, elemT, {
                string: (s) => modeOfString(s, [slots[i]!]),
                f64: (fd) =>
                  i === 0
                    ? [optionFence("spawn with a number fd for stdin", loc)]
                    : [assign(slots[i]!, num(2, loc), loc), assign(i === 1 ? v.outFd! : v.errFd!, fd, loc)],
                nullT: pipeFence,
                undefinedT: pipeFence,
              }, blame, what("stdio"), loc));
            }
            return stmts;
          },
          undefinedT: pipeFence,
        }, blame, what("stdio"), loc));
        break;
      }
      case "shell":
        out.push(...onArms(L, read, field.type, {
          bool: (b) => [ifs(b, [assign(v.shell!, str("/bin/sh", loc), loc)], [assign(v.shell!, str("", loc), loc)], loc)],
          string: (s) => [assign(v.shell!, s, loc)],
          undefinedT: skip,
        }, blame, what("shell"), loc));
        break;
      case "signal":
        if (field.type.kind === "dyn") {
          out.push(ifs({ kind: "dynTest", test: "undefined", negated: true, value: read, type: BOOL, loc }, fence(), null, loc));
        } else {
          out.push(...onArms(L, read, field.type, { undefinedT: skip }, blame, what("signal"), loc));
        }
        break;
      case "timeout":
      case "uid":
      case "gid":
        out.push(...onArms(L, read, field.type, { f64: fence, undefinedT: skip }, blame, what(field.name), loc));
        break;
      case "killSignal":
        out.push(...onArms(L, read, field.type, { f64: fence, string: fence, undefinedT: skip }, blame, what(field.name), loc));
        break;
      case "argv0":
        out.push(...onArms(L, read, field.type, { string: fence, undefinedT: skip }, blame, what(field.name), loc));
        break;
      // POSIX no-ops in Node; serialization matters only with an "ipc"
      // slot, which is fenced above.
      case "windowsHide":
      case "windowsVerbatimArguments":
      case "serialization":
        break;
      default:
        break;
    }
  }
  if (!sawStdio) out.push(...pipeFence());
  // shell: `-c <command args...>`, Node's join; arguments print DEP0190.
  out.push(ifs(strEq(ref(v.shell!, STRING, loc), str("", loc), loc, true), [
    ifs({ kind: "bin", op: ">", left: { kind: "arrIntrinsic", method: "length", receiver: argv, args: [], type: F64, loc }, right: num(0, loc), type: BOOL, loc },
      [optionFence("spawn with the shell option and an arguments list (Node prints its DEP0190 deprecation warning)", loc)], null, loc),
    assign(v.args!, { kind: "arrayLit", elems: [str("-c", loc), cmdLine], type: arrayOf(STRING), loc }, loc),
    assign(v.file!, ref(v.shell!, STRING, loc), loc),
  ], null, loc));
  return out;
}

/** `%cpopts.spawn.<n>(cmd, argv, o) -> child` — spawn over an options
 * value: the members read, then the cp.spawnOptsRt child. */
function spawnValueHelper(L: Lowerer, optsT: IrType, blame: ts.Node, loc: SrcLoc): string {
  const key = `cpopts.spawn:${typeKey(optsT)}:${siteKey(loc)}`;
  const hit = L.widthHelpers.get(key);
  if (hit) return hit;
  const recT = optionsRecordOf(L, optsT);
  if (recT === null) {
    L.noLowering(`spawn with options of type '${L.fmt(optsT)}'`, blame, "pass an options object (a literal, a typed SpawnOptions value, or a spread of one)");
  }
  const name = `%cpopts.spawn.${L.widthHelpers.size}`;
  L.widthHelpers.set(key, name);
  const f = new Fn(loc);
  const strArr = arrayOf(STRING);
  const cmd = f.local("cmd", STRING, false);
  const argv = f.local("argv", strArr, false);
  const o = f.local("o", optsT, false);
  const v: Record<string, string> = {
    file: f.local("file", STRING),
    args: f.local("args", strArr),
    cwd: f.local("cwd", STRING),
    hasEnv: f.local("hasEnv", BOOL),
    pairs: f.local("pairs", strArr),
    detached: f.local("detached", BOOL),
    inMode: f.local("inMode", F64),
    outMode: f.local("outMode", F64),
    errMode: f.local("errMode", F64),
    outFd: f.local("outFd", F64),
    errFd: f.local("errFd", F64),
    shell: f.local("shell", STRING),
  };
  const decl = (id: string, init: IrExpr): IrStmt => ({ kind: "varDecl", localId: id, init, loc });
  const body: IrStmt[] = [
    decl(v.file!, ref(cmd, STRING, loc)),
    decl(v.args!, ref(argv, strArr, loc)),
    decl(v.cwd!, str("", loc)),
    decl(v.hasEnv!, bool(false, loc)),
    decl(v.pairs!, { kind: "arrayLit", elems: [], type: strArr, loc }),
    decl(v.detached!, bool(false, loc)),
    decl(v.inMode!, num(0, loc)),
    decl(v.outMode!, num(0, loc)),
    decl(v.errMode!, num(0, loc)),
    decl(v.outFd!, num(0, loc)),
    decl(v.errFd!, num(0, loc)),
    decl(v.shell!, str("", loc)),
  ];
  // The shell's command line: the file and its args joined by spaces.
  const cmdLine: IrExpr = {
    kind: "ternary",
    cond: { kind: "bin", op: ">", left: { kind: "arrIntrinsic", method: "length", receiver: ref(argv, strArr, loc), args: [], type: F64, loc }, right: num(0, loc), type: BOOL, loc },
    then: cat(cat(ref(cmd, STRING, loc), str(" ", loc), loc), { kind: "arrIntrinsic", method: "join", receiver: ref(argv, strArr, loc), args: [str(" ", loc)], type: STRING, loc }, loc),
    else_: ref(cmd, STRING, loc),
    type: STRING,
    loc,
  };
  const members = (r: IrExpr): IrStmt[] => spawnMemberStmts(L, f, r, recT.shapeId, blame, loc, v, ref(argv, strArr, loc), cmdLine);
  if (optsT.kind === "record") {
    body.push(...members(ref(o, optsT, loc)));
  } else if (optsT.kind === "union") {
    const tag = L.armTag(optsT.unionId, recT);
    const r = f.local("r", recT, false);
    body.push(ifs(
      { kind: "unionIsTag", unionId: optsT.unionId, tag, negated: false, value: ref(o, optsT, loc), type: BOOL, loc },
      [
        { kind: "varDecl", localId: r, init: { kind: "unionNarrow", unionId: optsT.unionId, tag, value: ref(o, optsT, loc), type: recT, loc }, loc },
        ...members(ref(r, recT, loc)),
      ],
      [optionFence("spawn with an absent options value (Node's default stdio is \"pipe\")", loc)],
      loc,
    ));
  }
  const g = (id: string, t: IrType): IrExpr => ref(id, t, loc);
  body.push({
    kind: "return",
    value: lib("cp.spawnOptsRt", [
      g(v.file!, STRING), g(v.args!, strArr), g(v.inMode!, F64), g(v.outMode!, F64), g(v.errMode!, F64),
      g(v.outFd!, F64), g(v.errFd!, F64), g(v.detached!, BOOL), g(v.hasEnv!, BOOL), g(v.pairs!, strArr), g(v.cwd!, STRING),
    ], { kind: "child" }, loc),
    loc,
  });
  L.liftedFns.push({
    name,
    params: [
      { localId: cmd, name: "cmd", type: STRING },
      { localId: argv, name: "argv", type: strArr },
      { localId: o, name: "o", type: optsT },
    ],
    returnType: { kind: "child" },
    locals: f.locals,
    body,
    loc,
  });
  return name;
}

/** spawn(cmd, args, <options value>) → the interned reader's call. */
export function spawnValueCall(L: Lowerer, cmd: IrExpr, argv: IrExpr, opts: IrExpr, blame: ts.Node, loc: SrcLoc): IrExpr {
  const helper = spawnValueHelper(L, opts.type, blame, loc);
  return { kind: "call", callee: helper, args: [cmd, argv, opts], type: { kind: "child" }, loc };
}
