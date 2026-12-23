/* What an object converts to where a library method wants a number
 * (SEMANTICS.md S083): NaN for almost every object without a conversion of
 * its own, an array's or an Error's text as a number. It serves the values
 * a `() => void` function returned that have no dynamic form, whose view
 * (stmts/throw-value.ts opaqueView) names the function made here for its
 * type: `%void.number.<n>(x): f64`.
 *
 * Made once everything is lowered: every class and every shape is known,
 * and the width-copy pass has judged the program without these reads,
 * which show nobody a member. */
import type { Lowerer } from "../lowerer.js";
import {
  BOOL, F64, type IrExpr, type IrFunction, type IrRecordShape, type IrStmt, type IrType, isUnitType, STRING, type SrcLoc, typeKey,
} from "../../../ir/nodes.js";
import { conversionFacts, functionMayConvert } from "./conversion-facts.js";
import { classConverts, classValueMayConvert, convertingSubclasses, recordConversion, recordMayConvert } from "./own-conversions.js";
import { whenArm } from "./settle.js";
import { setUnconverted } from "./void-argument.js";

type View = IrExpr & { kind: "jsView" };

/** The built-in objects whose text is no number ("[object Map]", a
 * pattern, an address), and which the program can give no member. */
const NAN_KINDS: ReadonlySet<IrType["kind"]> = new Set<IrType["kind"]>([
  "map", "set", "generator", "promise", "regex", "url", "arraybuffer",
  "stats", "spawnRes", "child", "netServer", "netSocket", "http2Session", "http2Stream", "dgramSocket", "testCtx",
  "httpReq", "httpRes", "httpClientReq", "childStream", "fsWatcher", "fileHandle", "secureCtx",
]);
const SCALARS: ReadonlySet<IrType["kind"]> = new Set<IrType["kind"]>(["f64", "string", "bool", "bigint"]);

/** Gives every opaque view of a returned value in `functions` the function
 * that converts it, and answers those functions. A type whose conversion is
 * not made here gets none, and its view stops by name. */
export function buildReturnedNumbers(L: Lowerer, functions: readonly IrFunction[]): IrFunction[] {
  const views: View[] = [];
  const classes = new Set<string>();
  let converts = false;
  const seen = new Set<object>();
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      for (const x of n) visit(x);
      return;
    }
    const rec = n as Record<string, unknown>;
    if (typeof rec["className"] === "string") classes.add(rec["className"]);
    if (rec["kind"] === "libCall" && rec["fn"] === "dyn.argNumber") converts = true;
    if (rec["kind"] === "jsView" && rec["opaque"] === true && (rec["typeKey"] as string).startsWith("returned-opaque:")) views.push(n as View);
    for (const [k, v] of Object.entries(rec)) if (k !== "loc") visit(v);
  };
  visit(functions.map((f) => [f.params, f.locals, f.body]));
  if (!converts || views.length === 0) return [];
  const numbers = new Numbers(L, classes);
  for (const v of views) {
    const name = numbers.of(v.value.type, v.loc);
    if (name !== undefined) v.number = name;
  }
  return numbers.made;
}

class Numbers {
  readonly made: IrFunction[] = [];
  private readonly names = new Map<string, string | undefined>();

  constructor(private readonly L: Lowerer, private readonly classes: ReadonlySet<string>) {}

  /** The function that converts a `t`, where one can. */
  of(t: IrType, loc: SrcLoc): string | undefined {
    const key = typeKey(t);
    if (this.names.has(key)) return this.names.get(key);
    // (An array type that holds itself: its own element has none.)
    this.names.set(key, undefined);
    const x: IrExpr = { kind: "varRef", localId: "x.0", type: t, loc };
    const body = this.convert(x) ?? (this.L.readsAsBefore ? this.stop(t, loc) : undefined);
    if (body === undefined) return undefined;
    const name = `%void.number.${this.made.length}`;
    this.names.set(key, name);
    this.made.push({ name, params: [{ localId: "x.0", name: "x", type: t }], returnType: F64, locals: [{ id: "x.0", name: "x", type: t, mutable: false }], body, loc });
    return name;
  }

  /** The statements that return the object `x` as a number; undefined where
   * nothing certain can be said of any object of its type. */
  private convert(x: IrExpr): IrStmt[] | undefined {
    const { L } = this;
    const { type: t, loc } = x;
    if (NAN_KINDS.has(t.kind)) return [ret(NAN(loc))];
    switch (t.kind) {
      case "array":
        return this.array(x, t.elem);
      case "bytes":
        // (A `u8` may be a Buffer or a DataView, whose texts are others.)
        return t.elem === "u8" ? undefined : [ret(asNumber({ kind: "bytesIntrinsic", method: "join", receiver: x, args: [comma(loc)], type: STRING, loc }))];
      case "searchParams":
        return [ret(asNumber({ kind: "libCall", fn: "sp.toString", args: [x], type: STRING, loc }))];
      case "func":
        return functionMayConvert(L) ? undefined : [ret(NAN(loc))];
      case "classval": {
        const info = L.classes.get(t.className);
        return info === undefined || classValueMayConvert(L, info) ? undefined : [ret(NAN(loc))];
      }
      case "record": {
        const shape = L.shapes.get(t.shapeId);
        return shape === undefined ? undefined : shape.tuple === true ? this.tuple(x, shape) : this.record(x, shape);
      }
      case "object":
        return this.instance(x, t.className);
      default:
        return undefined;
    }
  }

  private array(x: IrExpr, elem: IrType): IrStmt[] {
    const { loc } = x;
    if (this.joins(elem)) return [ret(asNumber({ kind: "arrIntrinsic", method: "join", receiver: x, args: [comma(loc)], type: STRING, loc }))];
    const length: IrExpr = { kind: "arrIntrinsic", method: "length", receiver: x, args: [], type: F64, loc };
    const is = (n: number): IrExpr => ({ kind: "bin", op: "===", left: length, right: num(n, loc), type: BOOL, loc });
    return [
      when(is(0), [ret(num(0, loc))]),
      when(is(1), this.element({ kind: "arrayGet", arr: x, index: num(0, loc), type: elem, loc }, x.type)),
      ...this.several([elem], x),
    ];
  }

  private tuple(x: IrExpr, shape: IrRecordShape): IrStmt[] | undefined {
    const { loc } = x;
    // (How many elements it has is then not in its type.)
    if (shape.fields.some((f) => f.optional === true)) return undefined;
    const [only] = shape.fields;
    if (only === undefined) return [ret(num(0, loc))];
    if (shape.fields.length > 1) return this.several(shape.fields.map((f) => f.type), x);
    return this.element({ kind: "recordGet", obj: x, shapeId: shape.id, field: only.name, type: only.type, loc }, x.type);
  }

  /** Two elements or more: their text has a comma, so it is no number. */
  private several(elems: readonly IrType[], x: IrExpr): IrStmt[] {
    return elems.every((e) => this.plain(e, new Set())) ? [ret(NAN(x.loc))] : this.stop(x.type, x.loc);
  }

  /** An array's only element `e`, whose text is the array's: an undefined or
   * null one has none, and an object's converts as the object does (nothing
   * here has a `valueOf` of its own). */
  private element(e: IrExpr, of: IrType): IrStmt[] {
    const { loc } = e;
    const t = e.type;
    if (isUnitType(t)) return [ret(num(0, loc))];
    if (t.kind === "union") {
      const arms = this.L.unions.get(t.unionId)?.arms ?? [];
      return [
        when({ kind: "isUndef", operand: e, type: BOOL, loc }, [ret(num(0, loc))]),
        ...arms.flatMap((arm) => whenArm(this.L, e, arm, (v) => (isUnitType(arm) ? [ret(num(0, loc))] : this.element(v, of)))),
        ...this.stop(of, loc),
      ];
    }
    if (t.kind === "dyn" || t.kind === "jsval" || t.kind === "caught") return this.stop(of, loc);
    const missing = when({ kind: "isUndef", operand: e, type: BOOL, loc }, [ret(num(0, loc))]);
    if (t.kind === "string") return [missing, ret(asNumber(e))];
    // (`+ 0`: the text of -0 is "0".)
    if (t.kind === "f64") return [missing, ret({ kind: "bin", op: "+", left: e, right: num(0, loc), type: F64, loc })];
    if (t.kind === "bool") return [missing, ret(NAN(loc))];
    if (t.kind === "bigint") return [missing, ret(asNumber({ kind: "toString", operand: e, type: STRING, loc }))];
    const callee = this.of(t, loc);
    return callee === undefined ? [missing, ...this.stop(of, loc)] : [missing, ret({ kind: "call", callee, args: [e], type: F64, loc })];
  }

  private record(x: IrExpr, shape: IrRecordShape): IrStmt[] | undefined {
    const { loc } = x;
    const own = recordConversion(this.L, shape);
    if (own !== undefined && own.optional !== true && own.added !== true) return this.converted({ kind: "recordGet", obj: x, shapeId: shape.id, field: own.name, type: own.type, loc });
    if (conversionFacts(this.L).nullProto || recordMayConvert(this.L, shape)) return undefined;
    if (shape.indexValue === undefined) return [ret(NAN(loc))];
    // A dictionary's keys are the run's: one named like a conversion is it.
    const type: IrType = { kind: "array", elem: STRING };
    const keys: IrExpr = { kind: "recordOvfKeys", obj: x, shapeId: shape.id, all: true, type, loc };
    const has = (name: string): IrExpr => ({ kind: "arrIntrinsic", method: "includes", receiver: keys, args: [{ kind: "strLit", value: name, type: STRING, loc }], type: BOOL, loc });
    return [when({ kind: "logical", op: "||", left: has("valueOf"), right: has("toString"), type: BOOL, loc }, this.stop(x.type, loc)), ret(NAN(loc))];
  }

  /** What the object's own conversion `member` returns, as a number, where
   * its type says that this is a primitive (an object is passed over). */
  private converted(member: IrExpr): IrStmt[] | undefined {
    const { loc, type } = member;
    if (type.kind !== "func" || type.params.length > 0) return undefined;
    const call: IrExpr = { kind: "callValue", callee: member, args: [], type: type.ret, loc };
    if (type.ret.kind === "string") return [ret(asNumber(call))];
    if (type.ret.kind === "f64") return [ret({ kind: "bin", op: "+", left: call, right: num(0, loc), type: F64, loc })];
    if (type.ret.kind === "bool") return [when(call, [ret(num(1, loc))]), ret(num(0, loc))];
    return undefined;
  }

  /** An instance, by the class it is of when it runs. */
  private instance(x: IrExpr, className: string): IrStmt[] | undefined {
    const { L } = this;
    const { loc } = x;
    const info = L.classes.get(className);
    if (info === undefined || conversionFacts(L).all || classConverts(L, info)) return undefined;
    let error = false;
    for (let c: typeof info | null = info; c !== null; c = c.base) {
      if (c.def.name === "%DOMException") return undefined;
      if (c.builtinError) error = true;
    }
    return [
      ...convertingSubclasses(L, info, this.classes).map((s) => when({ kind: "instanceOf", value: x, className: s.def.name, type: BOOL, loc }, this.stop({ kind: "object", className: s.def.name }, loc))),
      ret(error ? asNumber({ kind: "libCall", fn: "error.toString", args: [L.upcastTo(x, "%Error")], type: STRING, loc }) : NAN(loc)),
    ];
  }

  /** Does the array's own join give the text of its `elem`s? */
  private joins(elem: IrType): boolean {
    return SCALARS.has(elem.kind) || (elem.kind === "union" && (this.L.unions.get(elem.unionId)?.arms.every((a) => SCALARS.has(a.kind) || isUnitType(a)) ?? false));
  }

  /** Does the text of every `t` come without the program's code and without
   * an error (a symbol has none)? `within` holds the types around it. */
  private plain(t: IrType, within: ReadonlySet<string>): boolean {
    const { L } = this;
    if (SCALARS.has(t.kind) || isUnitType(t) || NAN_KINDS.has(t.kind) || t.kind === "bytes" || t.kind === "searchParams") return true;
    if (t.kind === "func") return !functionMayConvert(L);
    if (t.kind === "classval" || t.kind === "object") {
      const info = L.classes.get(t.className);
      if (info === undefined || conversionFacts(L).all) return false;
      return t.kind === "classval" ? !classValueMayConvert(L, info) : !classConverts(L, info) && convertingSubclasses(L, info, this.classes).length === 0;
    }
    const key = typeKey(t);
    if (within.has(key)) return false;
    const inner = new Set(within).add(key);
    if (t.kind === "array") return this.plain(t.elem, inner);
    if (t.kind === "union") return L.unions.get(t.unionId)?.arms.every((a) => this.plain(a, inner)) ?? false;
    if (t.kind !== "record") return false;
    const shape = L.shapes.get(t.shapeId);
    if (shape === undefined) return false;
    if (shape.tuple === true) return shape.fields.every((f) => this.plain(f.type, inner));
    return shape.indexValue === undefined && !conversionFacts(L).nullProto && !recordMayConvert(L, shape);
  }

  /** The conversion may be the program's own (or a symbol's TypeError): a
   * stop by name, or where the program had a build, the argument's default
   * (void-argument.ts). */
  private stop(t: IrType, loc: SrcLoc): IrStmt[] {
    if (this.L.readsAsBefore) return [setUnconverted(true, loc), ret(NAN(loc))];
    const message = `converting a '() => void' function's result to a number, a returned '${this.L.fmt(t)}' where it or an element may have a conversion of its own, is not supported yet (SEMANTICS.md S083)`;
    return [{ kind: "runtimeFence", code: "SC1090", message, loc } as IrStmt, ret(NAN(loc))];
  }
}

const ret = (value: IrExpr): IrStmt => ({ kind: "return", value, loc: value.loc });
const when = (cond: IrExpr, then: IrStmt[]): IrStmt => ({ kind: "if", cond, then, else_: null, loc: cond.loc });
const num = (value: number, loc: SrcLoc): IrExpr => ({ kind: "numLit", value, type: F64, loc });
const NAN = (loc: SrcLoc): IrExpr => num(NaN, loc);
const comma = (loc: SrcLoc): IrExpr => ({ kind: "strLit", value: ",", type: STRING, loc });
const asNumber = (text: IrExpr): IrExpr => ({ kind: "libCall", fn: "num.fromString", args: [text], type: F64, loc: text.loc });
