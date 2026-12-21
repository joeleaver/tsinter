/* child_process option records as run-time VALUES (WasmGC lanes).
 *
 * An options argument that is not a plain literal — a typed const or
 * parameter (`ExecFileOptions`, `SpawnOptions`, ... — types.ts's
 * NODE_OPTION_RECORDS), a spread with overrides (`{ ...options, encoding:
 * "utf8" }`), a nullable record (`options?: ExecFileOptions | null`) —
 * lowers to the record value itself, and an interned helper reads each
 * member at run time: the supported ones drive the call, the documented
 * no-ops are skipped, and an unsupported member that is PRESENT (not
 * undefined) ends the program by name (SEMANTICS.md S122). Members a call
 * family ignores in Node (execFile passes only cwd, env, gid, shell,
 * signal, uid, windowsHide and windowsVerbatimArguments to its child) are
 * ignored here too.
 *
 * The promisified execFile also builds its rejection here, at the IR
 * level, with Node's properties (SEMANTICS.md S134): a command failure is
 * "Command failed: <cmd>\n<stderr>" with code (the exit status, or null),
 * killed, signal, cmd, stdout and stderr; a spawn failure is "spawn <file>
 * <CODE>" with errno, code, syscall, path, spawnargs, cmd, stdout and
 * stderr. The members ride the error's dynamic value (dyn.keySet), and
 * the exec-error member reads (lowerExecErrorMember) read them back.
 *
 * This module: the plumbing every reader shares (the lifted-body
 * builder Fn, the IR shorthands, the S122 fence optionFence, the arm
 * dispatch onArms, optionsRecordOf) and the options argument as a
 * run-time value (isRuntimeOptionsArg, lowerOptionsValue); the readers
 * are the other modules of this directory. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { noLoweringDiag } from "../../../diagnostics/registry/type-rules.js";
import {
  BOOL,
  DYN,
  F64,
  type IrExpr,
  type IrLocal,
  type IrStmt,
  type IrType,
  NULL_T,
  STRING,
  type SrcLoc,
  UNDEFINED_T,
} from "../../../ir/nodes.js";

export const ERROR_T: IrType = { kind: "object", className: "%Error" };

/** Helpers are interned per call SITE, not per options type alone: their
 * run-time fences name the source line of the call they serve. */
export const siteKey = (loc: SrcLoc): string => `${loc.file}:${loc.start}`;

/** A lifted function body under construction: locals by id, statements. */
export class Fn {
  readonly locals: IrLocal[] = [];
  private n = 0;
  constructor(readonly loc: SrcLoc) {}
  local(name: string, type: IrType, mutable = true): string {
    const id = `${name}.${this.n++}`;
    this.locals.push({ id, name, type, mutable });
    return id;
  }
}

export const str = (value: string, loc: SrcLoc): IrExpr => ({ kind: "strLit", value, type: STRING, loc });

export const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });

export const bool = (value: boolean, loc: SrcLoc): IrExpr => ({ kind: "boolLit", value, type: BOOL, loc });

export const ref = (localId: string, type: IrType, loc: SrcLoc): IrExpr => ({ kind: "varRef", localId, type, loc });

export const cat = (l: IrExpr, r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "strConcat", left: l, right: r, type: STRING, loc });

export const strEq = (l: IrExpr, r: IrExpr, loc: SrcLoc, negated = false): IrExpr => ({ kind: "strEq", negated, left: l, right: r, type: BOOL, loc });

export const and = (l: IrExpr, r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "&&", left: l, right: r, type: BOOL, loc });

export const or = (l: IrExpr, r: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "logical", op: "||", left: l, right: r, type: BOOL, loc });

export const assign = (localId: string, value: IrExpr, loc: SrcLoc): IrStmt => ({ kind: "assign", localId, value, loc });

export const ifs = (cond: IrExpr, then: IrStmt[], else_: IrStmt[] | null, loc: SrcLoc): IrStmt => ({ kind: "if", cond, then, else_, loc });

export const lib = (fn: string, args: IrExpr[], type: IrType, loc: SrcLoc): IrExpr => ({ kind: "libCall", fn: fn as never, args, type, loc });

export const dynOf = (value: IrExpr, loc: SrcLoc): IrExpr => ({ kind: "dynFrom", value, type: DYN, loc });

export const unitDyn = (unit: "null" | "undefined", loc: SrcLoc): IrExpr =>
  dynOf({ kind: "unitLit", unit, type: unit === "null" ? NULL_T : UNDEFINED_T, loc }, loc);

/** Every spelling Node reads as utf8 for a child_process encoding: "utf8"
 * and "utf-8" in any letter case (Buffer's normalizeEncoding lowercases a
 * spelling it does not know at once). The two lowercase ones come first. */
export const UTF8_SPELLINGS: readonly [string, ...string[]] = (() => {
  const out: string[] = [];
  for (const base of ["utf8", "utf-8"]) {
    for (let bits = 0; bits < 8; bits++) {
      out.push([...base].map((c, i) => (i < 3 && bits & (1 << i) ? c.toUpperCase() : c)).join(""));
    }
  }
  return [out[0]!, out[8]!, ...out.filter((_, i) => i !== 0 && i !== 8)];
})();

/** Is `s` one of UTF8_SPELLINGS? */
export const isUtf8Spelling = (s: string): boolean => /^utf-?8$/i.test(s);

/** Does the string `s` hold one of UTF8_SPELLINGS? One interned helper
 * per program, `%cpopts.isUtf8(s) -> bool`, that every reader calls. */
export function utf8Test(L: Lowerer, s: IrExpr, loc: SrcLoc): IrExpr {
  const key = "cpopts.isUtf8";
  let name = L.widthHelpers.get(key);
  if (name === undefined) {
    name = `%cpopts.isUtf8.${L.widthHelpers.size}`;
    L.widthHelpers.set(key, name);
    const f = new Fn(loc);
    const p = f.local("s", STRING, false);
    const v = ref(p, STRING, loc);
    const test = UTF8_SPELLINGS.slice(1).reduce<IrExpr>((l, w) => or(l, strEq(v, str(w, loc), loc), loc), strEq(v, str(UTF8_SPELLINGS[0], loc), loc));
    L.liftedFns.push({ name, params: [{ localId: p, name: "s", type: STRING }], returnType: BOOL, locals: f.locals, body: [{ kind: "return", value: test, loc }], loc });
  }
  return { kind: "call", callee: name, args: [s], type: BOOL, loc };
}

/** The S122 run-time fence for an option this build does not implement,
 * worded like the compile-time SC2020 fence it stands in for. */
export function optionFence(what: string, loc: SrcLoc): IrStmt {
  return { kind: "runtimeFence", code: "SC2020", message: noLoweringDiag(what, loc, undefined, true).message, loc };
}

/** The arms of `t`: a union's, else `t` itself. */
export function armsOf(L: Lowerer, t: IrType): IrType[] {
  if (t.kind !== "union") return [t];
  return L.unions.get(t.unionId)?.arms ?? [];
}

export type ArmHandler = (narrowed: IrExpr, arm: IrType) => IrStmt[];

/** Dispatch on the run-time arm of `read` (a pure expression of type
 * `t`): one branch per arm, its handler chosen by the arm's kind. An arm
 * with no handler gets `other` (a compile-time noLowering by default —
 * the caller lists every arm a declared option type can carry). */
export function onArms(
  L: Lowerer,
  read: IrExpr,
  t: IrType,
  handlers: Partial<Record<IrType["kind"], ArmHandler>>,
  blame: ts.Node,
  what: string,
  loc: SrcLoc,
): IrStmt[] {
  const handlerFor = (arm: IrType): ArmHandler => {
    const h = handlers[arm.kind];
    if (h === undefined) L.noLowering(`${what} of type '${L.fmt(arm)}'`, blame);
    return h;
  };
  if (t.kind !== "union") return handlerFor(t)(read, t);
  const out: IrStmt[] = [];
  for (const arm of armsOf(L, t)) {
    const tag = L.armTag(t.unionId, arm);
    const h = handlerFor(arm);
    const narrowed: IrExpr = arm.kind === "undefinedT" || arm.kind === "nullT"
      ? read
      : { kind: "unionNarrow", unionId: t.unionId, tag, value: read, type: arm, loc };
    const body = h(narrowed, arm);
    if (body.length === 0) continue;
    out.push(ifs({ kind: "unionIsTag", unionId: t.unionId, tag, negated: false, value: read, type: BOOL, loc }, body, null, loc));
  }
  return out;
}

/** The record arm of an options value's type: the record itself, or the
 * one record arm of a union whose other arms are undefined/null. */
export function optionsRecordOf(L: Lowerer, t: IrType): (IrType & { kind: "record" }) | null {
  if (t.kind === "record") return t;
  if (t.kind !== "union") return null;
  const arms = armsOf(L, t);
  const recs = arms.filter((a): a is IrType & { kind: "record" } => a.kind === "record");
  if (recs.length !== 1) return null;
  if (!arms.every((a) => a.kind === "record" || a.kind === "undefinedT" || a.kind === "nullT")) return null;
  return recs[0]!;
}

/** True for an options argument the run-time path takes: anything but a
 * plain object literal (no spreads), whose members the literal lowerings
 * check one by one at compile time. */
export function isRuntimeOptionsArg(node: ts.Expression): boolean {
  let e = node;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isObjectLiteralExpression(e)) return true;
  return e.properties.some((p) => ts.isSpreadAssignment(p));
}

/** The options argument as a run-time value: the lowered expression (a
 * record or nullable record), checked here so the reader can be built. */
export function lowerOptionsValue(L: Lowerer, node: ts.Expression, family: string): IrExpr {
  const v = L.lowerExpr(node);
  if (optionsRecordOf(L, v.type) === null) {
    L.noLowering(
      `${family} with options of type '${L.fmt(v.type)}'`,
      node,
      "pass an options object (a literal, a typed options value, or a spread of one)",
    );
  }
  return v;
}
