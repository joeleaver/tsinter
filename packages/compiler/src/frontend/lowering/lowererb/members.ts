/* Lowerer part: members: field targets and keys, accessor calls, class iterators,
 * field reads, writes and compound assignments, error and emitter
 * constructors, `new`, typed constructor values, union properties,
 * record, object and super method calls, and super accessors.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import { dtsCallResult } from "../lower-dts.js";
import { type IrExpr, type IrStmt, type IrType, type SrcLoc, BOOL, DYN, F64, JSVAL } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { CompoundOp } from "../surfaces/syntax.js";
import { ClassInfo } from "../classes/class-info.js";
import {
  ClassIteratorInfo,
  classIteratorDrainCall,
  classIteratorNextCall,
  classIteratorOf,
  classIteratorOpenCall,
  classIteratorRestDrainCall,
} from "../classes/iterators.js";
import { inheritsBuiltinErrorCtor, inheritsBuiltinEmitterCtor } from "../classes/builtin-bases.js";
import { lowerClassValueProperty, lowerStaticFieldRead } from "../classes/statics.js";
import { accessorCall } from "../classes/hierarchy.js";
import {
  lowerSuperMethodCall,
  superThisRef,
  lowerSuperAccessorRead,
  lowerSuperAccessorWrite,
} from "../classes/super.js";
import { errorMessageArg } from "../classes/construct.js";
import { lowerNew } from "../classes/new.js";
import { lowerRecordFieldCall, lowerObjectMethodCall } from "../calls/method-calls.js";
import {
  FieldTarget,
  fieldTarget,
  fieldGetExpr,
  fieldSetStmt,
  lowerFieldCompound,
  uniqueSymbolKeyOf,
} from "../exprs/field-target.js";
import { lowerFieldRead, lowerUnionProperty } from "../exprs/field-read.js";
import { foldedStringKeyOf } from "../exprs/object-literal-keys.js";
import { isTypedCtorValueName, typedCtorValue, typedNewFromDyn } from "../typed-ctor-value.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwMembersPart = {
  fieldTarget(access: ts.PropertyAccessExpression): FieldTarget | null {
    return fieldTarget(this, access);
  },

  uniqueSymbolKeyOf(key: ts.Expression): { sym: ts.Symbol; fieldName: string } | null {
    return uniqueSymbolKeyOf(this, key);
  },

  foldedStringKeyOf(expr: ts.Expression): string | null {
    return foldedStringKeyOf(this, expr);
  },

  accessorCall(className: string,
    member: string,
    obj: IrExpr,
    extraArgs: IrExpr[],
    ret: IrType,
    loc: SrcLoc,): IrExpr {
    return accessorCall(this, className, member, obj, extraArgs, ret, loc);
  },

  classIteratorOf(t: IrType): ClassIteratorInfo | null {
    return classIteratorOf(this, t);
  },

  classIteratorOpenCall(cit: ClassIteratorInfo, recv: IrExpr, loc: SrcLoc): IrExpr {
    return classIteratorOpenCall(this, cit, recv, loc);
  },

  classIteratorNextCall(cit: ClassIteratorInfo, itRef: IrExpr, loc: SrcLoc): IrExpr {
    return classIteratorNextCall(this, cit, itRef, loc);
  },

  classIteratorDrainCall(src: IrExpr, loc: SrcLoc, elemT?: IrType): IrExpr | null {
    return classIteratorDrainCall(this, src, loc, elemT);
  },

  classIteratorRestDrainCall(cit: ClassIteratorInfo, itVal: IrExpr, loc: SrcLoc): IrExpr {
    return classIteratorRestDrainCall(this, cit, itVal, loc);
  },

  fieldGetExpr(target: FieldTarget, loc: SrcLoc, blame: ts.Node): IrExpr {
    return fieldGetExpr(this, target, loc, blame);
  },

  fieldSetStmt(target: FieldTarget, value: IrExpr, loc: SrcLoc, blame: ts.Node): IrStmt {
    return fieldSetStmt(this, target, value, loc, blame);
  },

  lowerFieldCompound(access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    op: CompoundOp,
    rhsNode: ts.Expression | null,
    loc: SrcLoc,): IrStmt {
    return lowerFieldCompound(this, access, op, rhsNode, loc);
  },

  errorMessageArg(args: readonly ts.Expression[], loc: SrcLoc, blame: ts.Node): IrExpr {
    return errorMessageArg(this, args, loc, blame);
  },

  inheritsBuiltinErrorCtor(info: ClassInfo): boolean {
    return inheritsBuiltinErrorCtor(this, info);
  },

  inheritsBuiltinEmitterCtor(info: ClassInfo): boolean {
    return inheritsBuiltinEmitterCtor(this, info);
  },

  lowerNew(expr: ts.NewExpression): IrExpr {
    // `new Uint8Array(handle)` (and the other typed-array ctors) over an
    // ISLAND argument: the construction is an ENGINE operation — the
    // engine's own constructor over the engine's own value (an Emscripten
    // factory's `wasmBinary: new Uint8Array(buf)` where buf came off an
    // island readFileSync) — and the instance stays a handle. The static
    // bytes ctor cannot claim it (bytes never cross the boundary), so
    // this preempts only when the single argument is island-typed;
    // every static form keeps the standard path.
    if (
      this.dynamic &&
      ts.isIdentifier(expr.expression) &&
      expr.arguments?.length === 1 &&
      !ts.isSpreadElement(expr.arguments[0]!) &&
      /^(Uint8|Uint8Clamped|Int8|Uint16|Int16|Uint32|Int32|Float32|Float64|BigInt64|BigUint64)Array$/.test(
        expr.expression.text,
      ) &&
      this.isStdlibSymbol(this.resolveValueSymbol(expr.expression) ?? undefined) &&
      this.isIslandExpr(expr.arguments[0]!)
    ) {
      const loc = locOf(expr);
      const ctor: IrExpr = {
        kind: "jsOp", op: "globalGet", name: expr.expression.text, args: [], type: JSVAL, loc,
      };
      const arg = this.lowerExpr(expr.arguments[0]!);
      // Item 10: on the one-world lanes a typed array over a dynamic value
      // builds Node's result from whatever the value turns out to be
      // (typed-ctor-value.ts).
      if (this.sharedDynamic) {
        const bytesT = this.mapTypeOf(this.typeOf(expr));
        const built = bytesT !== null ? typedNewFromDyn(this, bytesT, arg, loc) : null;
        if (built !== null) return built;
      }
      // A lane with no engine to construct with (the one-world lanes took
      // item 10's construction above): a
      // `new Uint8Array(u)` over a dynamic value narrowed to bytes takes the
      // checked-dynamic arm's validated bytes extraction, then the static
      // copy (what `unknown` did before).
      if ((!this.engine || this.sharedDynamic) && expr.expression.text === "Uint8Array") {
        const bytesT = this.mapTypeOf(this.typeOf(expr));
        if (bytesT?.kind === "bytes") {
          // GH #149: a JavaScript source's argument may already be a
          // checked-dynamic value (a parameter, `[s.length]`), not a jsval.
          // Node's common argument forms answer as Node: a length, an
          // array of numbers (ToUint8 per element), a typed array (a copy)
          // and undefined or null (empty); anything else (a string, a
          // boolean, an array-like object) stops at the checked
          // extraction's named fence.
          // GH #179: or a typed value the island expression lowered to
          // (`16 + n` over an untyped `n` is a number), boxed as one.
          const asDyn: IrExpr =
            arg.type.kind === "dyn"
              ? arg
              : arg.type.kind === "jsval"
                ? { kind: "dynFromJsval", value: arg, type: DYN, loc }
                : this.coerceToExpected(arg, DYN);
          const tmp = this.declareHiddenLocal("%u8src", DYN);
          const ref = (): IrExpr => ({ kind: "varRef", localId: tmp.id, type: DYN, loc });
          const numArr: IrType = { kind: "array", elem: F64 };
          const fromNum: IrExpr = { kind: "bytesNew", source: { kind: "dynCheck", value: ref(), type: F64, loc }, bytesKind: "Uint8Array", type: bytesT, loc };
          const fromArr: IrExpr = { kind: "bytesNew", source: { kind: "dynCheck", value: ref(), type: numArr, loc }, bytesKind: "Uint8Array", type: bytesT, loc };
          const fromBytes: IrExpr = { kind: "bytesNew", source: { kind: "dynCheck", value: ref(), type: bytesT, loc }, bytesKind: "Uint8Array", type: bytesT, loc };
          return {
            kind: "seqExpr",
            stmts: [{ kind: "varDecl", localId: tmp.id, init: asDyn, loc }],
            result: {
              kind: "ternary",
              cond: { kind: "dynTest", test: "number", value: ref(), type: BOOL, loc },
              then: fromNum,
              else_: {
                kind: "ternary",
                cond: { kind: "dynTest", test: "array", value: ref(), type: BOOL, loc },
                then: fromArr,
                // undefined and null build an empty array, as Node's
                // ToIndex answers 0 (the bytes check below would let the
                // dynamic undefined through as a null reference).
                else_: {
                  kind: "ternary",
                  cond: { kind: "dynTest", test: "nullish", value: ref(), type: BOOL, loc },
                  then: { kind: "bytesNew", source: null, bytesKind: "Uint8Array", type: bytesT, loc },
                  else_: fromBytes,
                  type: bytesT,
                  loc,
                },
                type: bytesT,
                loc,
              },
              type: bytesT,
              loc,
            },
            type: bytesT,
            loc,
          };
        }
      }
      return { kind: "jsOp", op: "construct", args: [ctor, arg], type: JSVAL, loc };
    }
    return dtsCallResult(this, expr, lowerNew(this, expr));
  },

  /** Item 10: is `name` a typed-array constructor with a value here
   * (typed-ctor-value.ts)? */
  isTypedCtorValueName(name: string): boolean {
    return isTypedCtorValueName(name);
  },

  /** Item 10: the typed-array constructor `name` read as a value
   * (typed-ctor-value.ts). */
  typedCtorValue(name: string, loc: SrcLoc): IrExpr | null {
    return typedCtorValue(this, name, loc);
  },

  lowerFieldRead(expr: ts.PropertyAccessExpression): IrExpr | null {
    // `C.x` static reads first (the receiver is a CLASS, not an instance
    // — the instance field path below could never claim it), then static
    // access through class VALUES (classval-typed bindings).
    return lowerStaticFieldRead(this, expr) ?? lowerClassValueProperty(this, expr) ?? lowerFieldRead(this, expr);
  },

  lowerUnionProperty(expr: ts.PropertyAccessExpression): IrExpr | null {
    return lowerUnionProperty(this, expr);
  },

  lowerRecordFieldCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerRecordFieldCall(this, call, access);
  },

  lowerObjectMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    return lowerObjectMethodCall(this, call, access);
  },

  lowerSuperMethodCall(call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr {
    return lowerSuperMethodCall(this, call, access);
  },

  superThisRef(access: ts.PropertyAccessExpression): { thisRef: IrExpr; base: ClassInfo } {
    return superThisRef(this, access);
  },

  lowerSuperAccessorRead(access: ts.PropertyAccessExpression): IrExpr {
    return lowerSuperAccessorRead(this, access);
  },

  lowerSuperAccessorWrite(access: ts.PropertyAccessExpression,
    rhs: ts.Expression,
    loc: SrcLoc,): IrStmt {
    return lowerSuperAccessorWrite(this, access, rhs, loc);
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    fieldTarget: (typeof lwMembersPart)["fieldTarget"];
    uniqueSymbolKeyOf: (typeof lwMembersPart)["uniqueSymbolKeyOf"];
    foldedStringKeyOf: (typeof lwMembersPart)["foldedStringKeyOf"];
    accessorCall: (typeof lwMembersPart)["accessorCall"];
    classIteratorOf: (typeof lwMembersPart)["classIteratorOf"];
    classIteratorOpenCall: (typeof lwMembersPart)["classIteratorOpenCall"];
    classIteratorNextCall: (typeof lwMembersPart)["classIteratorNextCall"];
    classIteratorDrainCall: (typeof lwMembersPart)["classIteratorDrainCall"];
    classIteratorRestDrainCall: (typeof lwMembersPart)["classIteratorRestDrainCall"];
    fieldGetExpr: (typeof lwMembersPart)["fieldGetExpr"];
    fieldSetStmt: (typeof lwMembersPart)["fieldSetStmt"];
    lowerFieldCompound: (typeof lwMembersPart)["lowerFieldCompound"];
    errorMessageArg: (typeof lwMembersPart)["errorMessageArg"];
    inheritsBuiltinErrorCtor: (typeof lwMembersPart)["inheritsBuiltinErrorCtor"];
    inheritsBuiltinEmitterCtor: (typeof lwMembersPart)["inheritsBuiltinEmitterCtor"];
    lowerNew: (typeof lwMembersPart)["lowerNew"];
    isTypedCtorValueName: (typeof lwMembersPart)["isTypedCtorValueName"];
    typedCtorValue: (typeof lwMembersPart)["typedCtorValue"];
    lowerFieldRead: (typeof lwMembersPart)["lowerFieldRead"];
    lowerUnionProperty: (typeof lwMembersPart)["lowerUnionProperty"];
    lowerRecordFieldCall: (typeof lwMembersPart)["lowerRecordFieldCall"];
    lowerObjectMethodCall: (typeof lwMembersPart)["lowerObjectMethodCall"];
    lowerSuperMethodCall: (typeof lwMembersPart)["lowerSuperMethodCall"];
    superThisRef: (typeof lwMembersPart)["superThisRef"];
    lowerSuperAccessorRead: (typeof lwMembersPart)["lowerSuperAccessorRead"];
    lowerSuperAccessorWrite: (typeof lwMembersPart)["lowerSuperAccessorWrite"];
  }
}
