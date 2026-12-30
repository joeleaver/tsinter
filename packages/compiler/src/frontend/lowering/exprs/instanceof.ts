/* The instanceof operator. */
import * as ts from "../../ts7/adapter.js";
import { builtinBoxOperand } from "../objmodel/builtin-box.js";
import { lowerObjModelInstanceof } from "../objmodel/operators.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  BYTES_ELEMS,
  bytesElemCtorName,
  bytesElemOfCtorName,
  CAUGHT,
  DYN,
  F64,
  IrExpr,
  IrType,
  JSVAL,
  RUNTIME_ERROR_CLASSES,
  STRING,
  SrcLoc,
  isUnitType,
} from "../../../ir/nodes.js";
import { viewableClass } from "../class-views.js";
import { PoisonError } from "../lower-errors.js";
import { typedInstanceOfDyn } from "../typed-ctor-value.js";
import { classUnionInstanceOf } from "../lower-class-unions.js";
import { fenceEarlyNsMemberRef } from "../namespaces/order-fences.js";
import { nsMemberIdentOf } from "../namespaces/references.js";
import { lowerSocketInstanceOf } from "../server/http-req.js";
import type { ClassInfo } from "../classes/class-info.js";
import { staticKindTest } from "../calls/type-tests.js";
import { declaredClassOverDynamic } from "../../declared-dynamic.js";
import { pureReemittable } from "./operands.js";
import { holdOperands } from "./operand-hold.js";
import { present } from "./present.js";
import { afterClassTest } from "../classes/missing-class.js";
import { INSTANCEOF_MSG } from "../../../ir/nodes.js";
import { asDynOperand } from "./unary.js";
import { mayHoldSlotUndef, undefElse, isUndefExpr } from "./undef-values.js";
import { isLengthConstant } from "../tuple-length.js";

/** SEMANTICS.md S133 (l): `x instanceof C` against a declared class the
 * program only types against (its instances are the implementation's own
 * dynamic values) is refused by name rather than guessed. */
export function refuseDeclaredDynamicClassInstanceof(L: Lowerer, expr: ts.BinaryExpression): void {
  if (!L.sharedDynamic) return;
  let ctorT: ts.Type;
  try {
    ctorT = L.checker.getTypeAtLocation(expr.right);
  } catch {
    return;
  }
  const sig = L.checker.getConstructSignatures(ctorT)[0];
  const inst = sig !== undefined ? L.checker.getReturnTypeOfSignature(sig) : undefined;
  if (inst === undefined || !declaredClassOverDynamic(inst, L.typeCtx)) return;
  L.unsupported(
    "SC1090",
    expr,
    `'instanceof ${expr.right.getText()}' against a declared class the program never constructs, extends or implements (its values are the package's own dynamic objects, SEMANTICS.md S133 (l))`,
  );
}

/** Could the class (or an ancestor) carry a static `[Symbol.hasInstance]`?
 * Its `instanceof` answer is that member's, never the prototype walk's,
 * so the primitive fold below must not decide it. Conservatively: any
 * static member — method, accessor or property — whose key is computed
 * and not a string or numeric literal (`[Symbol.hasInstance]`,
 * `[Symbol["hasInstance"]]`, `get [Symbol.hasInstance]()`, ...). */
function declaresHasInstance(info: ClassInfo | undefined | null): boolean {
  for (let c: ClassInfo | null = info ?? null; c; c = c.base) {
    const decl = c.decl;
    if (decl === null) continue;
    for (const m of decl.members) {
      if (!ts.isMethodDeclaration(m) && !ts.isPropertyDeclaration(m) && !ts.isGetAccessor(m) && !ts.isSetAccessor(m)) continue;
      const isStatic = (m.modifiers ?? []).some((x: ts.Node) => x.kind === ts.SyntaxKind.StaticKeyword);
      if (!isStatic || !ts.isComputedPropertyName(m.name)) continue;
      const k = m.name.expression;
      if (ts.isStringLiteral(k) || ts.isNumericLiteral(k) || ts.isNoSubstitutionTemplateLiteral(k)) continue;
      return true;
    }
  }
  return false;
}

/** `x instanceof C` over a left operand that can never be an instance: a
 * primitive-typed (string, number, boolean, undefined/null) value. Node
 * answers false without looking at the class; the operand still
 * evaluates (a pure read folds away). Null for any other operand. */
function primitiveInstanceofFalse(e: IrExpr, loc: SrcLoc): IrExpr | null {
  const k = e.type.kind;
  if (!(k === "string" || k === "f64" || k === "bool" || isUnitType(e.type))) return null;
  const no: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
  const pure = e.kind === "varRef" || e.kind === "strLit" || e.kind === "numLit" || e.kind === "boolLit" || e.kind === "unitLit" || isLengthConstant(e);
  return pure ? no : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: e, loc }], result: no, type: BOOL, loc };
}

/** `x instanceof C` for a program-declared class C. When x's static
   * class and C are both in extends-hierarchies the test is dynamic — the
   * O(1) preorder-interval check against the vtable (`instanceOf` node).
   * Everything else is decided by the static class graph alone and folds
   * to the honest constant: `x instanceof C` is always true when x's
   * static class IS C or descends from it, and always false when the
   * classes are unrelated (a standalone class has no other relatives).
   * Folding is limited to side-effect-free operands — dropping a computed
   * operand would skip its effects, so those are rejected instead. */
  /** The standard-library classes whose values are known not to be a
   * DataView (a DataView shares the u8 bytes representation, so a
   * static-kind `instanceof Uint8Array` answer must know it is not one). */
  const NOT_DATAVIEW_CLASSES = new Set([...BYTES_ELEMS.map(bytesElemCtorName), "ArrayBuffer", "SharedArrayBuffer", "Buffer"]);

  /** Is the dynamic value `left` (dyn or jsval) an instance of the program
 * class `target`, subclasses included — the runtime test `v instanceof C`
 * and `#x in v` (C declaring `#x`) share on the one-world lanes; null
 * where no runtime test answers (the caller keeps its fence). A program
 * Error subclass answers through the error's class (errors cross as
 * errors, never as views); any other viewable class asks whether the
 * value is a view of an instance of it (class-views.ts). Everything else
 * is no instance. */
export function dynInstanceOfProgramClass(L: Lowerer, left: IrExpr, target: ClassInfo, loc: SrcLoc): IrExpr | null {
  if ((left.type.kind !== "dyn" && left.type.kind !== "jsval") || !L.sharedDynamic) return null;
  const errorClass = target.decl !== null && (() => { for (let b = target.base; b; b = b.base) if (b.builtinError) return true; return false; })();
  if (errorClass) {
    const d: IrExpr = left.type.kind === "dyn" ? left : { kind: "dynFromJsval", value: left, type: DYN, loc } as IrExpr;
    return { kind: "libCall", fn: "dyn.errInstanceofClass", args: [d, { kind: "strLit", value: target.def.name, type: STRING, loc }], type: BOOL, loc };
  }
  if (viewableClass(L, { kind: "object", className: target.def.name })) {
    const v: IrExpr = left.type.kind === "dyn" ? { kind: "jsMarshal", value: left, type: JSVAL, loc } : left;
    return { kind: "jsViewOfClass", value: v, className: target.def.name, type: BOOL, loc };
  }
  return null;
}

/** Whether every value of `t` is known not to be a DataView: each union
   * part a primitive or one of NOT_DATAVIEW_CLASSES (stdlib provenance); a
   * type parameter by its declared constraint (none: unknown). Anything
   * else — DataView, ArrayBufferView, an intersection, a user type — is
   * not known. */
  function knownNotDataView(L: Lowerer, t: ts.Type, depth = 0): boolean {
    if (depth > 8) return false;
    if (t.flags & ts.TypeFlags.TypeParameter) {
      const tpSym = t.getSymbol();
      const decl = (tpSym ? L.checker.declarationsOf(tpSym) : []).find((d) => d.kind === ts.SyntaxKind.TypeParameter) as
        | (ts.Node & { constraint?: ts.TypeNode })
        | undefined;
      if (decl?.constraint === undefined) return false;
      return knownNotDataView(L, L.checker.getTypeFromTypeNode(decl.constraint), depth + 1);
    }
    if (t.isUnionType()) return t.getTypes().every((p) => knownNotDataView(L, p, depth + 1));
    const primitive =
      ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike |
      ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void;
    if (t.flags & primitive) return true;
    const sym = t.getSymbol();
    if (sym === undefined || !NOT_DATAVIEW_CLASSES.has(sym.name)) return false;
    return L.checker.declarationsOf(sym).every((d) => L.isStdlibFile(d.getSourceFile()));
  }

  export function lowerInstanceOf(L: Lowerer, expr: ts.BinaryExpression, loc: SrcLoc): IrExpr {
    {
      // Unit U4: a dynamic constructor on the right (objmodel/operators.ts).
      const io = lowerObjModelInstanceof(L, expr);
      if (io !== null) return io;
    }
    // GH #109 (S125): `instanceof` asks for the operand's CLASS — a fold
    // may answer it from the static type alone, without the value, so a
    // width copy into that type must know it is asked.
    try {
      const lt = L.mapTypeOf(L.typeOf(expr.left));
      if (lt) L.classObservedTypes.push(lt);
    } catch (e) {
      if (!(e instanceof PoisonError)) throw e;
    }
    // `x instanceof net.Socket` over a union with a netSocket arm — the
    // h2 compat 'connect' narrowing (server/http-req.ts): a union tag test.
    const sockTest = lowerSocketInstanceOf(L, expr, loc);
    if (sockTest !== null) return sockTest;
    // An ISLAND class as the RHS (`v instanceof Boom` on a package-
    // exported class — the safeParse-style error narrowing): the spec's
    // InstanceofOperator runs in the engine (Symbol.hasInstance included;
    // a non-object RHS throws the engine's own TypeError, catchably).
    // The LHS marshals in — island handles pass through, static
    // primitives answer false exactly like the spec's non-object rule,
    // and unmarshalable statics (class instances, catch bindings — the
    // payload is a name/message snapshot, never the engine object) keep
    // jsvalIn's honest fences.
    if (L.isIslandExpr(expr.right) && !L.caughtLocalOf(expr.left)) {
      const left = L.jsvalIn(L.lowerExpr(expr.left), expr.left);
      // Units U3 + U4: `Error` here is its dynamic value (objmodel/builtin-box.ts).
      const right = builtinBoxOperand(L, expr.right) ?? L.lowerExpr(expr.right);
      return { kind: "jsOp", op: "instanceOf", args: [left, right], type: BOOL, loc };
    }
    const rhsSymbol = ts.isIdentifier(expr.right) ? L.resolveValueSymbol(expr.right) : null;
    // `x instanceof events.EventEmitter` — the namespace-member spelling
    // resolves to the same ambient class as the named import.
    const rhsMemberSymbol = (() => {
      if (!ts.isPropertyAccessExpression(expr.right) || !ts.isIdentifier(expr.right.name)) return null;
      const sym = L.checker.getSymbolAtLocation(expr.right.name);
      return sym && sym.flags & ts.SymbolFlags.Alias ? L.checker.getAliasedSymbol(sym) : (sym ?? null);
    })();
    // `x instanceof N.C` — the USER-namespace-qualified spelling: the
    // member resolves to the registered program class, with the
    // source-order guard (an init-position test above the class's block
    // would read an uninitialized member in Node).
    const rhsNsClass = (() => {
      if (!ts.isPropertyAccessExpression(expr.right)) return undefined;
      const nsMember = nsMemberIdentOf(L, expr.right);
      if (!nsMember) return undefined;
      const memberSym = L.checker.getSymbolAtLocation(nsMember);
      if (memberSym) fenceEarlyNsMemberRef(L, expr.right, memberSym);
      const classSym = L.resolveValueSymbol(nsMember);
      const nsInfo = classSym ? L.classBySymbol.get(classSym) : undefined;
      // Qualified spellings of a rebindable decorated class (import=
      // alias chains) must not fold against the declaration — the
      // decoration result decides at runtime.
      return nsInfo?.classDecorators?.valueGlobalId !== undefined ? undefined : nsInfo;
    })();
    // A rebindable decorated name as the RHS: the runtime target is the
    // decoration result — fall to the class-VALUE path below, whose
    // instanceOfValue reads the interval off the bound class object.
    const directRhs = rhsSymbol ? L.classBySymbol.get(rhsSymbol) : undefined;
    const target =
      (directRhs?.classDecorators?.valueGlobalId !== undefined ? undefined : directRhs) ??
      rhsNsClass ??
      L.builtinErrorInfoOf(rhsSymbol) ??
      L.builtinEmitterInfoOf(rhsSymbol) ??
      L.builtinEmitterInfoOf(rhsMemberSymbol) ??
      L.builtinStreamInfoOf(rhsSymbol) ??
      L.builtinStreamInfoOf(rhsMemberSymbol) ??
      undefined;
    if (!target) {
      // Item 10: on the one-world lanes a dynamic value against a
      // typed-array constructor asks the constructor box, which tells a
      // DataView from a Uint8Array (typed-ctor-value.ts).
      if (!L.caughtLocalOf(expr.left)) {
        const t = typedInstanceOfDyn(L, expr);
        if (t) return t;
      }
      // `u instanceof Uint8Array` on an `unknown` value: the checked-dynamic tree carries a
      // bytes kind — one runtime tag test, and tsc's narrowing types the
      // true branch (reads bridge through maybeNarrow's validated
      // extraction, like the typeof tests). Node's Buffer IS a Uint8Array
      // subclass and rides the same bytes kind, so both worlds answer true
      // for Buffer payloads — Node-exact (the bytes kind's other
      // divergences are SEMANTICS.md 45). Catch bindings stay out (their
      // payload is a typed snapshot, not a dyn).
      if (
        ts.isIdentifier(expr.right) &&
        L.isStdlibGlobal(expr.right, "Uint8Array") &&
        !L.caughtLocalOf(expr.left)
      ) {
        const left = asDynOperand(L.lowerExpr(expr.left));
        if (left.type.kind === "dyn") {
          return { kind: "dynTest", test: "bytes", value: left, type: BOOL, loc };
        }
      }
      // `x instanceof ArrayBuffer` / `x instanceof Uint8Array` (and the
      // other typed-array classes) on the WasmGC lanes, over static
      // ArrayBuffer/typed-array kinds: the static kind or the union tag
      // answers (docs/design/arraybuffer.md step 2). A Buffer IS a
      // Uint8Array, as in Node; a DataView rides the u8 bytes kind and is
      // fenced out of the Uint8Array answer by its own static type below.
      if (ts.isIdentifier(expr.right) && L.sharedDynamic && !L.caughtLocalOf(expr.left)) {
        const ctor = ["ArrayBuffer", ...BYTES_ELEMS.map(bytesElemCtorName)]
          .find((n) => L.isStdlibGlobal(expr.right as ts.Identifier, n));
        if (ctor) {
          const leftTs = L.typeOf(expr.left);
          const leftIr = L.mapTypeOf(leftTs);
          const relevant = (t: IrType | null | undefined): boolean =>
            t?.kind === "arraybuffer" || t?.kind === "bytes" ||
            (t?.kind === "union" && (L.unions.get(t.unionId)?.arms.some((a) => a.kind === "arraybuffer" || a.kind === "bytes") ?? false));
          if (relevant(leftIr) && ctor === "Uint8Array" && !knownNotDataView(L, leftTs)) {
            L.unsupported(
              "SC1090",
              expr,
              `'instanceof Uint8Array' on a '${L.checker.typeToString(leftTs)}' value (a DataView shares the Uint8Array representation, so the answer has no static test — narrow with ArrayBuffer.isView or a typed parameter first)`,
            );
          }
          if (relevant(leftIr)) {
            const elem = bytesElemOfCtorName(ctor);
            const pred = (t: IrType): boolean =>
              ctor === "ArrayBuffer" ? t.kind === "arraybuffer" : t.kind === "bytes" && t.elem === elem;
            return staticKindTest(L, L.lowerExpr(expr.left), expr.left, pred, `'instanceof ${ctor}'`, loc);
          }
        }
      }
      // `x instanceof RegExp` over a union with a regex arm (the
      // skip-utility `string | RegExp` dispatch): a union tag test — the
      // socket-narrowing shape; the checker types the branches and
      // maybeNarrow bridges the reads. A plain regex-typed LHS folds
      // true; the fold keeps the operand-purity rule of the class folds
      // (identifier reads only).
      if (
        ts.isIdentifier(expr.right) &&
        L.isStdlibGlobal(expr.right, "RegExp") &&
        !L.caughtLocalOf(expr.left)
      ) {
        const left = L.lowerExpr(expr.left);
        if (left.type.kind === "union") {
          const def = L.unions.get(left.type.unionId);
          const tag = def ? def.arms.findIndex((a) => a.kind === "regex") : -1;
          if (tag >= 0) {
            return { kind: "unionIsTag", unionId: left.type.unionId, tag, negated: false, value: left, type: BOOL, loc };
          }
        }
        if (left.type.kind === "regex" && left.kind === "varRef" && ts.isIdentifier(expr.left)) {
          if (mayHoldSlotUndef(left)) return isUndefExpr(left, true, loc);
          return { kind: "boolLit", value: true, type: BOOL, loc };
        }
        // A dynamic value on the one-world lanes: a run-time test for an
        // island RegExp (commander's `fn instanceof RegExp`, command.js:742,
        // over its `any` parser argument — a function, a RegExp or a value).
        if (L.sharedDynamic && (left.type.kind === "dyn" || left.type.kind === "jsval")) {
          const value: IrExpr = left.type.kind === "dyn" ? left : { kind: "dynFromJsval", value: left, type: DYN, loc };
          return { kind: "dynTest", test: "regex", value, type: BOOL, loc };
        }
      }
      // `x instanceof X` where X is a class VALUE (a classval-typed
      // binding): the target is DYNAMIC — a hierarchy target reads its
      // interval from the class object at runtime (instanceOfValue); a
      // STANDALONE target class has exactly one possible runtime value
      // (itself — no descendants can flow into the slot), so the answer
      // folds statically exactly like the named-target folds below.
      const rhsClassval = L.mapTypeOf(L.typeOf(expr.right));
      if (rhsClassval?.kind === "classval" && !L.caughtLocalOf(expr.left)) {
        const targetInfo = L.classes.get(rhsClassval.className);
        if (!targetInfo) {
          // The type world names a class the lowering never registered
          // (a fenced class expression, a deferred declaration): flush
          // its diagnostics and poison the test site, never an ICE.
          L.flushDeferredClass(rhsClassval.className);
          L.unsupported(
            "SC1090",
            expr,
            "'instanceof' against a class value whose class has no lowering (the class declaration itself was rejected — see its own diagnostic)",
          );
        }
        const left = L.lowerExpr(expr.left);
        const primFalse = declaresHasInstance(targetInfo) ? null : primitiveInstanceofFalse(left, loc);
        if (primFalse !== null) return primFalse;
        if (left.type.kind !== "object") {
          L.unsupported(
            "SC1090",
            expr,
            "'instanceof' on values other than class instances (narrow union-typed values first)",
          );
        }
        const lhsInfo = L.classes.get(left.type.className);
        if (!lhsInfo) throw new Error(`lowerer bug: unknown class ${left.type.className}`);
        if (L.inHierarchy(targetInfo) && L.inHierarchy(lhsInfo)) {
          const classValue = L.lowerExpr(expr.right);
          if (classValue.type.kind !== "classval") L.badType(expr.right, L.typeOf(expr.right));
          // GH #101: a slot holding undefined is no instance (the class
          // value is a pure read, so evaluating it on one arm only is
          // unobservable).
          // A missing class is a TypeError whatever `left` is.
          if (!mayHoldSlotUndef(left)) return { kind: "instanceOfValue", value: left, classValue, type: BOOL, loc };
          const { stmts, values } = pureReemittable(classValue) ? { stmts: [], values: [left, classValue] } : holdOperands(L, [left, classValue], "%inst", loc);
          const target = values[1]!;
          const isNot: IrExpr = { kind: "boolLit", value: false, type: BOOL, loc };
          const tested = present(L, target, { text: INSTANCEOF_MSG });
          const result = undefElse(L, values[0]!, loc,
            () => (tested === target ? isNot : { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: tested, loc }], result: isNot, type: BOOL, loc }),
            (read) => ({ kind: "instanceOfValue", value: read, classValue: target, type: BOOL, loc }));
          return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: BOOL, loc };
        }
        // A standalone side: the answer is static (the target slot can
        // only hold the named class; a standalone operand's runtime class
        // IS its static class). Folding discards the operands' evaluation,
        // so only side-effect-free shapes fold — the named-target rule.
        const value =
          left.type.className === targetInfo.def.name ||
          L.isSubclassOf(left.type.className, targetInfo.def.name);
        if (value && mayHoldSlotUndef(left) && (ts.isIdentifier(expr.right) || expr.right.kind === ts.SyntaxKind.ThisKeyword)) {
          return afterClassTest(L, left, expr.right, loc, (l) => isUndefExpr(l, true, loc));
        }
        if (left.kind === "varRef" && (ts.isIdentifier(expr.right) || expr.right.kind === ts.SyntaxKind.ThisKeyword)) {
          return afterClassTest(L, left, expr.right, loc, () => ({ kind: "boolLit", value, type: BOOL, loc }));
        }
        L.unsupported(
          "SC1090",
          expr,
          "statically-decided 'instanceof' on computed operands (bind the values to variables first)",
        );
      }
      L.unsupported(
        "SC1090",
        expr.right,
        "'instanceof' right-hand sides other than classes declared in the program",
      );
    }
    // A catch binding on the left: the runtime test against the class's
    // preorder interval (false for non-hierarchy-object payloads). tsc's
    // narrowing then types the branches; reads bridge through caughtRead.
    const caughtLocal = L.caughtLocalOf(expr.left);
    if (caughtLocal) {
      if (!L.inHierarchy(target)) {
        L.unsupported(
          "SC1090",
          expr,
          `'instanceof' on a catch binding against the standalone class '${target.def.name}' ` +
            `(only classes in extends hierarchies carry the vtable the payload test needs)`,
        );
      }
      return {
        kind: "caughtTest",
        value: { kind: "varRef", localId: caughtLocal.id, type: CAUGHT, loc },
        test: "instanceof",
        className: target.def.name,
        type: BOOL,
        loc,
      };
    }
    const left = asDynOperand(L.lowerExpr(expr.left));
    // `u instanceof Error` on an `unknown` value: the checked-dynamic tree's error encoding
    // (the shape caughtToDyn builds for Error payloads — the reserved
    // "%error" marker) answers the test, so a caught Error passed through
    // an unknown slot narrows like Node (`error instanceof Error ?
    // error.message : String(error)` — the LAN-monitor handler). ROOT
    // only: the marker cannot honestly answer subclass prototype chains
    // (name strings are user-writable), so `u instanceof TypeError` keeps
    // the fence. Reads past the narrow bridge through maybeNarrow's
    // validated %Error extraction. SEMANTICS.md 67.
    if (left.type.kind === "dyn" && target.def.name === "%Error") {
      return { kind: "dynTest", test: "error", inherited: true, value: left, type: BOOL, loc };
    }
    // `u instanceof TypeError` (and the other BUILTIN error classes) on a
    // dyn value: the from_error cache holds the checked-dynamic tree↔error identity edge,
    // so the runtime resolves the encoding back to its error and asks the
    // vtable's stamped interval — exact for every error that crossed the
    // boundary (a hand-built {%error} literal answers false: subclass
    // identity is unknowable there). User subclasses keep the fence.
    if (left.type.kind === "dyn" && RUNTIME_ERROR_CLASSES.has(target.def.name)) {
      const rec = RUNTIME_ERROR_CLASSES.get(target.def.name)!;
      return {
        kind: "libCall",
        fn: "dyn.errInstanceof",
        args: [left, { kind: "numLit", value: rec.kind, type: F64, loc }],
        inherited: true,
        type: BOOL,
        loc,
      };
    }
    const dynTest = dynInstanceOfProgramClass(L, left, target, loc);
    if (dynTest !== null) return dynTest.kind === "libCall" || dynTest.kind === "jsViewOfClass" ? { ...dynTest, inherited: true } : dynTest;
    if (left.type.kind === "dyn") {
      L.unsupported(
        "SC1090",
        expr,
        `'instanceof ${target.def.name.replace(/^%/, "")}' on 'unknown' values (only the Error classes answer — test 'instanceof Error' and read '.name')`,
      );
    }
    // A primitive is never an instance of any class (Node answers false
    // without looking at the class): a string/number/boolean/unit operand
    // that is a pure read folds — commander's `typeof flags === 'object'
    // && flags instanceof Option` on its string-flags instance.
    const primFalse = declaresHasInstance(target) ? null : primitiveInstanceofFalse(left, loc);
    if (primFalse !== null) return primFalse;
    // GH #171: a union's tags (and one ancestor arm's run-time test) answer;
    // a record is no instance.
    const overUnion = declaresHasInstance(target) ? null : classUnionInstanceOf(L, left, target, loc);
    if (overUnion !== null) return overUnion;
    if (left.type.kind !== "object") {
      L.unsupported(
        "SC1090",
        expr,
        "'instanceof' on values other than class instances (narrow union-typed values first)",
      );
    }
    const lhsInfo = L.classes.get(left.type.className);
    if (!lhsInfo) throw new Error(`lowerer bug: unknown class ${left.type.className}`);
    const value =
      left.type.className === target.def.name ||
      L.isSubclassOf(left.type.className, target.def.name);
    // GH #101 (SEMANTICS.md S119): a class slot holding undefined is no
    // instance — tested on the value, evaluated once (the read handed on
    // is a pure one, so the static answer folds over it).
    if (mayHoldSlotUndef(left)) {
      const hier = L.inHierarchy(lhsInfo) && L.inHierarchy(target);
      return undefElse(L, left, loc, () => ({ kind: "boolLit", value: false, type: BOOL, loc }), (read) =>
        hier ? { kind: "instanceOf", value: read, className: target.def.name, type: BOOL, loc } : { kind: "boolLit", value, type: BOOL, loc },
      );
    }
    if (L.inHierarchy(lhsInfo) && L.inHierarchy(target)) {
      return { kind: "instanceOf", value: left, className: target.def.name, type: BOOL, loc };
    }
    if (left.kind === "varRef") {
      return { kind: "boolLit", value, type: BOOL, loc };
    }
    L.unsupported(
      "SC1090",
      expr,
      "statically-decided 'instanceof' on computed operands (bind the value to a variable first)",
    );
  }
