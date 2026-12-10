/* lowerObjectStaticCall: the Object.* static calls. */
import { lowerObjectIntegrity } from "../lower-integrity.js";
import { lowerArrayExtrasAssign } from "../array-extras/members.js";
import { lowerArrayExtrasDefine } from "../array-extras/define.js";
import { lowerRecordAttrsDefine } from "../record-attrs/define.js";
import { lowerArrayExtrasKeys } from "../array-extras/keys.js";
import { lowerArrayExtrasValues } from "../array-extras/values.js";
import * as ts from "../../ts7/adapter.js";
import { lowerObjModelStatic } from "../objmodel/statics.js";
import type { Lowerer } from "../lowerer.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrStmt,
  IrType,
  JSVAL,
  STRING,
  UNDEFINED_T,
  VOID,
  canBoxFuncIntoDyn,
  isUnitType,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { lowerObjectAssignIndexShape } from "../containers/index-capture.js";
import { lowerObjectIterOverIndexShape } from "../containers/object-iter.js";
import { orderedFieldStmts } from "../record-order/key-walk.js";
import { evaluateArgsFirst, droppableStatic } from "../exprs/operands.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { probeLower, probeLowerDyn } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { typedErrorAsDyn } from "../typed-error-dyn.js";
import { lowerHasOwnCall } from "./has-own.js";
import {
  guardPlainField,
  recordKeysArrayCall,
  recordAssignHelper,
  objectIsDisjointFalse,
  lowerObjectAssignHybrid,
  assignSourceDyn,
} from "./object-static-helpers.js";
import { v8SpreadSpelling } from "./v8-spelling.js";

  export function lowerObjectStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibGlobal(access.expression, "Object")) return null;
    const member = access.name.text;
    {
      // Units U3 + U4: the object model over a dynamic operand.
      const om = lowerObjModelStatic(L, call, member);
      if (om !== null) return om;
    }
    {
      // SEMANTICS.md S156: the integrity statics over a typed operand.
      const ti = lowerObjectIntegrity(L, call, member);
      if (ti !== null) return ti;
    }
    {
      // Object.defineProperty onto an array or tuple (array-extras/).
      const xd = lowerArrayExtrasDefine(L, call, member);
      if (xd !== null) return xd;
    }
    {
      // Object.defineProperty onto an index-signature record (record-attrs/).
      const rd = lowerRecordAttrsDefine(L, call, member);
      if (rd !== null) return rd;
    }
    // Object.is — the spec's SameValue over the static kinds. Number
    // pairs take the runtime SameValue (NaN equals NaN, +0 differs from
    // -0 — the two divergences from ===); every other supported pair
    // rides exactly the strict-equality machinery, whose answers
    // SameValue shares: strings by bytes, bools by value, unit literals
    // by tag, unions per arm (a number arm's payload compare upgrades to
    // SameValue via unionEq's flag), and the reference kinds by pointer
    // identity. Statically DISJOINT kind pairs answer the constant false
    // with the operands still evaluated (tsc admits any pair — Object.is
    // is (any, any) — and JS evaluates the arguments either way).
    // dyn/jsval operands keep strict equality's stance: validate first.
    if (member === "is") {
      if (call.arguments.length !== 2 || call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.noLowering(
          `Object.is with ${call.arguments.length} arguments`,
          call,
          "exactly two arguments are the lowered form (JS treats a missing one as undefined — pass it explicitly)",
        );
      }
      const loc = locOf(call);
      const leftNode = call.arguments[0]!;
      const rightNode = call.arguments[1]!;
      const left = L.lowerExpr(leftNode);
      const right = L.lowerExpr(rightNode);
      const lk = left.type.kind;
      const rk = right.type.kind;
      if (lk === "f64" && rk === "f64") {
        return { kind: "libCall", fn: "num.sameValue", args: [left, right], type: BOOL, loc };
      }
      if (left.type.kind === "string" && right.type.kind === "string") {
        return { kind: "strEq", negated: false, left, right, type: BOOL, loc };
      }
      if (lk === "bool" && rk === "bool") {
        return { kind: "bin", op: "===", left, right, type: BOOL, loc };
      }
      const unitTest = L.lowerUnitComparison(left, right, false, loc);
      if (unitTest) return unitTest;
      if (lk === "dyn" || rk === "dyn" || lk === "jsval" || rk === "jsval") {
        L.noLowering(
          "Object.is over a dynamic operand",
          call,
          "validate/narrow the value first (strict equality's rule) — SameValue only differs from === on numbers (NaN, ±0)",
        );
      }
      if (left.type.kind === "union" || right.type.kind === "union") {
        const ut = left.type.kind === "union" ? left.type : (right.type as IrType & { kind: "union" });
        const bothUnion = left.type.kind === "union" && right.type.kind === "union";
        const sameUnion = bothUnion && typeEquals(left.type, right.type);
        if ((sameUnion || !bothUnion) && L.eqComparableUnion(ut.unionId)) {
          const plain = left.type.kind === "union" ? right : left;
          const arms = L.unions.get(ut.unionId)?.arms ?? [];
          // The plain side wraps into the union exactly like === when the
          // union holds its type; a plain PRIMITIVE the union has no arm
          // for is the disjoint constant false (coercing it would strand).
          if (bothUnion || arms.some((a) => typeEquals(a, plain.type))) {
            const sameValue = arms.some((a) => a.kind === "f64");
            return {
              kind: "unionEq",
              unionId: ut.unionId,
              negated: false,
              sameValue,
              left: L.coerceInto(leftNode, left, ut),
              right: L.coerceInto(rightNode, right, ut),
              type: BOOL,
              loc,
            };
          }
          if (
            plain.type.kind === "f64" || plain.type.kind === "string" ||
            plain.type.kind === "bool" || isUnitType(plain.type)
          ) {
            return objectIsDisjointFalse(left, right, loc);
          }
        }
        L.noLowering(
          "Object.is over these union operands",
          call,
          `union-typed comparisons need one comparable shape (${NARROW_FIRST})`,
        );
      }
      // Reference kinds: pointer identity — exactly strict equality
      // (hierarchy-related classes widen the derived side first).
      let idLeft = left;
      let idRight = right;
      if (left.type.kind === "object" && right.type.kind === "object") {
        if (L.isSubclassOf(left.type.className, right.type.className)) {
          idLeft = L.upcastTo(left, right.type.className);
        } else if (L.isSubclassOf(right.type.className, left.type.className)) {
          idRight = L.upcastTo(right, left.type.className);
        }
      }
      // SameValue on bigints is mathematical equality (Object.is(0n, -0n))
      if (idLeft.type.kind === "bigint" && idRight.type.kind === "bigint") {
        return { kind: "libCall", fn: "big.eq", args: [idLeft, idRight], type: BOOL, loc };
      }
      if (
        (idLeft.type.kind === "func" && idRight.type.kind === "func") ||
        (idLeft.type.kind === "classval" && idRight.type.kind === "classval")
      ) {
        return { kind: "bin", op: "===", left: idLeft, right: idRight, type: BOOL, loc };
      }
      if (
        (idLeft.type.kind === "array" || idLeft.type.kind === "map" ||
          idLeft.type.kind === "set" || idLeft.type.kind === "object" ||
          idLeft.type.kind === "record" || idLeft.type.kind === "symbol" ||
          idLeft.type.kind === "bytes" || idLeft.type.kind === "promise") &&
        typeEquals(idLeft.type, idRight.type)
      ) {
        return { kind: "bin", op: "===", left: idLeft, right: idRight, type: BOOL, loc };
      }
      // Statically disjoint pairs with a primitive/unit side: SameValue
      // never crosses kinds, so the answer is the constant false.
      const disjoint = new Set(["f64", "string", "bool", "undefinedT", "nullT"]);
      if (lk !== rk && (disjoint.has(lk) || disjoint.has(rk))) {
        return objectIsDisjointFalse(left, right, loc);
      }
      L.noLowering(
        `Object.is over '${L.fmt(left.type)}' and '${L.fmt(right.type)}' operands`,
        call,
        "the operands must share one comparable kind (numbers, strings, booleans, units, one union shape, or one reference type)",
      );
    }
    // Object.create — the null-prototype DICTIONARY (`Object.create(null)`
    // then keyed assignment, the memo-table idiom prettier's index/
    // group-mode maps spell) and, under --dynamic, the engine's own
    // Object.create for engine-held prototypes. Everything else is a
    // NAMED fence: the compiled representations have no prototype chain,
    // and the own-copy stand-in would answer WRONG observably — Node's
    // Object.keys/inspect/JSON of the created object list NO own keys,
    // and mutating the prototype afterwards is visible through the
    // created object (live delegation), which no copy can honor.
    if (member === "create") {
      if (call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.noLowering("Object.create with spread arguments", call);
      }
      if (call.arguments.length >= 2) {
        L.noLowering(
          "Object.create with a properties-descriptor argument",
          call,
          "create first, then assign: const o = Object.create(null); o.k = v",
        );
      }
      if (call.arguments.length !== 1) {
        L.noLowering(`Object.create with ${call.arguments.length} arguments`, call);
      }
      const loc = locOf(call);
      let protoNode: ts.Expression = call.arguments[0]!;
      while (ts.isParenthesizedExpression(protoNode)) protoNode = protoNode.expression;
      const nullProto = protoNode.kind === ts.SyntaxKind.NullKeyword;
      if (L.dynamic) {
        // The checker types the result `any` — an ENGINE value under
        // --dynamic — and the engine's own Object.create answers with
        // REAL prototype semantics: reads delegate LIVE, writes shadow,
        // and inspect renders Node's exact shapes ("[Object: null
        // prototype]" included). null and engine-held (jsval) prototypes
        // route; checked-dynamic (dyn) prototypes keep the named fence —
        // their marshal into the engine is a DEEP COPY, so a later
        // prototype mutation would be invisible through the created
        // object where Node delegates live.
        const objectGlobal = (): IrExpr => ({ kind: "jsOp", op: "globalGet", name: "Object", args: [], type: JSVAL, loc });
        if (nullProto) {
          const nullIn: IrExpr = { kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc };
          return { kind: "jsOp", op: "callMethod", name: "create", args: [objectGlobal(), nullIn], type: JSVAL, loc };
        }
        const proto = L.lowerExpr(protoNode);
        if (proto.type.kind === "jsval") {
          return { kind: "jsOp", op: "callMethod", name: "create", args: [objectGlobal(), proto], type: JSVAL, loc };
        }
        L.noLowering(
          `Object.create over '${L.fmt(proto.type)}' prototypes`,
          call,
          "prototype reads delegate LIVE in Node (mutating the prototype shows through the created object), which the boundary's deep copy cannot honor — only null and engine-held ('any') prototypes lower",
        );
      }
      if (nullProto) {
        return { kind: "libCall", fn: "dyn.objCreateNullProto", args: [], type: DYN, loc };
      }
      const proto = L.lowerExpr(protoNode);
      L.noLowering(
        `Object.create over '${L.fmt(proto.type)}' prototypes`,
        call,
        "the compiled representations have no prototype chain, and an own-copy would answer wrong observably (Node lists NO own keys on the created object, and prototype mutations show through it live) — only Object.create(null) lowers",
      );
    }
    // `Object.assign(fn, { props })` whose RESULT type maps to the hybrid
    // (function-with-properties) record: the chalk-shape CONSTRUCTOR.
    if (member === "assign") {
      // Named members onto an array or tuple (array-extras/).
      const xa = lowerArrayExtrasAssign(L, call);
      if (xa !== null) return xa;
      const hybrid = lowerObjectAssignHybrid(L, call);
      if (hybrid) return hybrid;
      // `Object.assign({}, lit)` — an EMPTY fresh-literal target and one
      // object-literal source: the result is a fresh object carrying
      // exactly the source literal's properties, which IS the source
      // literal evaluated (both fresh, no alias can tell them apart).
      // Everything else keeps the spread hint (stdlibMemberFence).
      if (call.arguments.length === 2 && !call.arguments.some((a) => ts.isSpreadElement(a))) {
        let target: ts.Expression = call.arguments[0]!;
        while (ts.isParenthesizedExpression(target)) target = target.expression;
        let source: ts.Expression = call.arguments[1]!;
        while (ts.isParenthesizedExpression(source)) source = source.expression;
        if (
          ts.isObjectLiteralExpression(target) && target.properties.length === 0 &&
          ts.isObjectLiteralExpression(source)
        ) {
          return L.lowerExpr(source);
        }
      }
      // `Object.assign(target, ...sources)` into an INDEX-SIGNATURE record
      // (the init-config merge pattern): the keyed-write walk over each
      // source, returning the target — containers/index-capture.ts owns the matrix.
      const merged = lowerObjectAssignIndexShape(L, call);
      if (merged) return merged;
      // `Object.assign(target, source)` over signature-free RECORDS whose
      // source fields all land on same-named, same-typed target fields
      // (the mockable-clock restore: `Object.assign(mocked,
      // implementations)` over one shape): the per-field copy helper,
      // returning the TARGET — JS's aliasing, the target mutates in
      // place. Undefined-armed source fields copy behind the
      // not-undefined guard (an omitted optional field holds the
      // undefined arm and must not erase the target's value — Node
      // copies own keys only; an EXPLICIT `k: undefined` source diverges,
      // the explicit-undefined-is-absent stance). Everything else keeps
      // the spread hint.
      if (call.arguments.length === 2 && !call.arguments.some((a) => ts.isSpreadElement(a))) {
        const tProbe = probeLower(L, call.arguments[0]!);
        const sProbe = probeLower(L, call.arguments[1]!);
        // CHECKED-DYNAMIC target and source (the JS file-scope
        // object-literal identity story): the runtime dyn copy — own
        // members of the source land on the target, which returns.
        if (tProbe?.type.kind === "dyn" || (L.sharedDynamic && tProbe?.type.kind === "jsval")) {
          const loc = locOf(call);
          const target = asDynOperand(L.lowerExpr(call.arguments[0]!));
          const source = assignSourceDyn(L, asDynOperand(L.lowerExpr(call.arguments[1]!)), call.arguments[1]!);
          if (target.type.kind === "dyn" && source.type.kind === "dyn") {
            return { kind: "libCall", fn: "dyn.assign", args: [target, source], type: DYN, loc };
          }
        }
        fenceNodeClassKeyWalk(L, tProbe?.type, call.arguments[0]!, "Object.assign");
        fenceNodeClassKeyWalk(L, sProbe?.type, call.arguments[1]!, "Object.assign");
        if (tProbe?.type.kind === "record" && sProbe?.type.kind === "record") {
          const tShape = L.shapes.get(tProbe.type.shapeId);
          const sShape = L.shapes.get(sProbe.type.shapeId);
          const ok =
            tShape && sShape &&
            !tShape.tuple && !sShape.tuple &&
            !tShape.indexValue && !sShape.indexValue &&
            !shapeHasAccessorSlots(tShape) && !shapeHasAccessorSlots(sShape) &&
            sShape.fields.every((sf) => {
              const tf = tShape.fields.find((x) => x.name === sf.name);
              return tf !== undefined && typeEquals(tf.type, sf.type);
            });
          if (ok) {
            const loc = locOf(call);
            const target = undefToObjectGuard(L, L.lowerExpr(call.arguments[0]!), loc);
            const source = L.lowerExpr(call.arguments[1]!);
            if (target.type.kind === "record" && source.type.kind === "record") {
              const helper = recordAssignHelper(L, target.type.shapeId, source.type.shapeId, loc);
              return { kind: "call", callee: helper, args: [target, source], type: target.type, loc };
            }
          }
        }
      }
      // `Object.assign(target, ...sources)` over a CHECKED-DYNAMIC target
      // — the n-ary/spread form (`Object.assign({}, ...plugins.map(p =>
      // p.options), coreOptions)`, support.js's option-table merge). The
      // sources pack into one fresh dyn array FIRST — plain sources
      // retain in, spread sources flatten through the spread-call walk
      // (V8's exact TypeError texts, the source spelling carried for the
      // nullish form) — so every source evaluates and flattens before any
      // copying (JS's ArgumentListEvaluation: a throwing spread leaves
      // the target untouched), then one runtime walk copies each source's
      // own enumerable keys left to right and answers the TARGET
      // (identity, like JS). Each source must enter the dyn world (dyn
      // already, or dynFrom's JSON-safe conversion — a STATIC array
      // spread copies in at the boundary, the documented aliasing
      // stance); anything else keeps the fence. Targets: dyn values, a
      // FRESH object-literal target (`Object.assign({}, ...)` — no alias
      // exists, so building it as a dyn object instead of a record is
      // unobservable), or a nullish unit (Node's ToObject TypeError
      // throws at the call, catchably); aliased record targets keep the
      // fence — their identity could not survive the conversion.
      if (call.arguments.length >= 1 && !ts.isSpreadElement(call.arguments[0]!)) {
        let targetNode: ts.Expression = call.arguments[0]!;
        while (ts.isParenthesizedExpression(targetNode)) targetNode = targetNode.expression;
        const freshLiteralTarget = ts.isObjectLiteralExpression(targetNode);
        const tProbe = freshLiteralTarget ? null : probeLower(L, call.arguments[0]!);
        const tKind = tProbe?.type.kind;
        if (freshLiteralTarget || tKind === "dyn" || tKind === "nullT" || tKind === "undefinedT") {
          const loc = locOf(call);
          const target = L.lowerExprExpecting(call.arguments[0]!, DYN);
          if (target.type.kind === "dyn") {
            const t = L.declareHiddenLocal("%oat", DYN);
            const p = L.declareHiddenLocal("%oap", DYN);
            const tRef = (): IrExpr => ({ kind: "varRef", localId: t.id, type: DYN, loc });
            const pRef = (): IrExpr => ({ kind: "varRef", localId: p.id, type: DYN, loc });
            const stmts: IrStmt[] = [
              { kind: "varDecl", localId: t.id, init: target, loc },
              { kind: "varDecl", localId: p.id, init: { kind: "dynArrLit", elems: [], type: DYN, loc }, loc },
            ];
            // V8 spells the optimized apply-path texts (the expression
            // named for a nullish source) only when the spread is the
            // SINGLE LAST argument; every other spread position drives
            // the real iterator protocol, whose failure describes the
            // value — the two runtime variants, picked here by position.
            const sources = call.arguments.slice(1);
            const spreadCount = sources.filter((a) => ts.isSpreadElement(a)).length;
            // GH #117 sweep: Node evaluates every argument before it
            // copies any source, so a later argument that writes an
            // earlier source is seen; a static source converts (copies)
            // into the dyn world only after the last argument with an
            // effect. A spread flattens where it stands (Node iterates it
            // there): GH #122 — a spread before the last argument with an
            // effect takes its spine where it stands (a static array's
            // shallow slice, a dyn iterable drained into a fresh dyn
            // array), so a later argument's push/pop/element store is not
            // seen while a write INTO an element still is (the elements
            // keep their identity and convert after the last argument).
            // Any other spread kind there keeps the refusal.
            const srcNodes = sources.map((a) => (ts.isSpreadElement(a) ? a.expression : a));
            const lowered = srcNodes.map((n) => L.lowerExpr(n));
            let lastEffect = -1;
            for (let i = lowered.length - 1; i >= 0; i--) {
              if (!droppableStatic(lowered[i]!)) {
                lastEffect = i;
                break;
              }
            }
            for (let i = 0; i < lastEffect; i++) {
              if (!ts.isSpreadElement(sources[i]!)) continue;
              // (One world, U1a: an island spread source is the dyn value.)
              if (L.sharedDynamic && lowered[i]!.type.kind === "jsval") lowered[i] = asDynOperand(lowered[i]!);
              const v = lowered[i]!;
              const sloc = locOf(sources[i]!);
              if (v.type.kind === "array") {
                lowered[i] = { kind: "arrIntrinsic", method: "slice", receiver: v, args: [], type: v.type, loc: sloc };
              } else if (v.type.kind === "dyn") {
                const snap = L.declareHiddenLocal("%oaspread", DYN);
                const sRef: IrExpr = { kind: "varRef", localId: snap.id, type: DYN, loc: sloc };
                lowered[i] = {
                  kind: "seqExpr",
                  stmts: [
                    { kind: "varDecl", localId: snap.id, init: { kind: "dynArrLit", elems: [], type: DYN, loc: sloc }, loc: sloc },
                    { kind: "exprStmt", expr: { kind: "libCall", fn: "dyn.packPushSpreadIter", args: [sRef, v], type: VOID, loc: sloc }, loc: sloc },
                  ],
                  result: sRef,
                  type: DYN,
                  loc: sloc,
                };
              } else if (v.type.kind !== "string") {
                L.noLowering(
                  "Object.assign with spread sources and a later argument that may write",
                  call,
                  "Node evaluates every argument before it copies — compute the sources into consts first",
                );
              }
            }
            // Only a STATIC source copies when it enters the pack; a dyn or
            // island source rides by reference, as Node's does.
            const bound = evaluateArgsFirst(
              L,
              lowered,
              loc,
              false,
              (t) => !(t.kind === "f64" || t.kind === "string" || t.kind === "bool" || t.kind === "void" || t.kind === "dyn" || t.kind === "jsval" || isUnitType(t)),
            );
            stmts.push(...bound.stmts);
            let ok = true;
            for (let i = 0; i < sources.length; i++) {
              const argNode = sources[i]!;
              const spread = ts.isSpreadElement(argNode);
              const srcNode = srcNodes[i]!;
              const src = assignSourceDyn(L, bound.values[i]!, srcNode);
              if (src.type.kind !== "dyn") {
                ok = false;
                break;
              }
              const argLoc = locOf(argNode);
              const optimized = spreadCount === 1 && i === sources.length - 1;
              stmts.push({
                kind: "exprStmt",
                expr: spread
                  ? optimized
                    ? {
                        kind: "libCall",
                        fn: "dyn.packPushSpread",
                        args: [pRef(), src, { kind: "strLit", value: v8SpreadSpelling(srcNode.getText()), type: STRING, loc: argLoc }],
                        type: VOID,
                        loc: argLoc,
                      }
                    : { kind: "libCall", fn: "dyn.packPushSpreadIter", args: [pRef(), src], type: VOID, loc: argLoc }
                  : { kind: "libCall", fn: "dyn.packPush", args: [pRef(), src], type: VOID, loc: argLoc },
                loc: argLoc,
              });
            }
            if (ok) {
              return {
                kind: "seqExpr",
                stmts,
                result: { kind: "libCall", fn: "dyn.assignAll", args: [tRef(), pRef()], type: DYN, loc },
                type: DYN,
                loc,
              };
            }
          }
        }
      }
      return null;
    }
    // Object.defineProperties over a CHECKED-DYNAMIC target (test/common's
    // _mustCallInner copying name/length onto the mustCall wrapper): the
    // runtime turns each descriptor's `value` into a plain own property on
    // the dyn node (OBJ members; FUNC nodes carry an own-property table,
    // increment 23 P4/board #98) — accessors throw loudly on BOTH lanes
    // (SEMANTICS.md S061, C's own behavior, ported verbatim). `enumerable`
    // is a CROSS-LANE SPLIT, not a shared answer: the C lane still stores
    // every descriptor visibly regardless of the flag ("accepted and
    // ignored", unchanged); the wasm lane HONOURS it on a FUNC target (a
    // two-table split keyed on closure identity) and instead REFUSES a
    // non-enumerable write on an OBJ target by name (SEMANTICS.md S062 —
    // corpus-unreachable; every claimed consumer targets a FUNC). The
    // result is the target, like JS. Typed targets keep the fence:
    // static shapes have no property table to extend.
    if (member === "defineProperties" && call.arguments.length === 2 &&
        !call.arguments.some((a) => ts.isSpreadElement(a))) {
      // (One world, U1a: an island target is the same \$dyn value.)
      let target = probeLowerDyn(L, call.arguments[0]!);
      // A FUNCTION-typed target boxes through the dyn boundary: the
      // property table lives on the CLOSURE (shared by every box of this
      // function value), so defining through a fresh box sticks — the
      // wrapper returned later reads the same table.
      if (
        target && target.type.kind === "func" &&
        canBoxFuncIntoDyn(target.type, (id) => L.shapes.get(id), (id) => L.unions.get(id))
      ) {
        target = { kind: "dynFrom", value: target, type: DYN, loc: locOf(call.arguments[0]!) };
      }
      if (target?.type.kind === "dyn") {
        const descs = L.lowerExprExpecting(call.arguments[1]!, DYN);
        if (descs.type.kind === "dyn") {
          return { kind: "libCall", fn: "dyn.defineProps", args: [target, descs], type: DYN, loc: locOf(call) };
        }
      }
      return null;
    }
    // `Object.hasOwn(r, k)` over a RECORD receiver: a record's own-key set
    // is its declared field list, so membership is a compare chain against
    // the field names (interned per shape). Undefined-armed (optional)
    // fields answer by their runtime tag — the explicit-undefined-is-absent
    // stance: an omitted optional field holds the undefined arm and reads
    // as NOT own, exactly Node's absent key (an EXPLICIT `k: undefined`
    // diverges — documented next to the child-env/JSON rule). Tuple,
    // index-signature (overflow membership lives in the runtime map), and
    // accessor-carrying shapes keep the SC2020 fence; non-record receivers
    // do too.
    if (member === "hasOwn" && call.arguments.length === 2 && !call.arguments.some((a) => ts.isSpreadElement(a))) {
      return lowerHasOwnCall(L, call, call.arguments[0]!, call.arguments[1]!);
    }
    if (member !== "keys" && member !== "values" && member !== "entries") return null;
    if (call.arguments.length !== 1 || ts.isSpreadElement(call.arguments[0]!)) return null;
    const argNode = call.arguments[0]!;
    {
      // A value that may carry named members (array-extras/).
      const xk = member === "keys" ? lowerArrayExtrasKeys(L, argNode) : lowerArrayExtrasValues(L, call, member, argNode);
      if (xk !== null) return xk;
    }
    // A CHECKED-DYNAMIC argument — the checker may still spell a record
    // type (the JS file-scope object-literal identity story stores the
    // dyn object), so the LOWERED value's kind is the dispatch: the
    // runtime walks the dyn node's own keys (integer-like keys first,
    // JS's own-key order) and answers a dyn array.
    {
      const probed = probeLower(L, argNode);
      // The one-world lanes: an island argument is the same \$dyn value.
      const isDyn = probed?.type.kind === "dyn" || (L.sharedDynamic && probed?.type.kind === "jsval");
      // Unit-typed arguments (Object.keys(null)) ride the same runtime
      // walk: it throws Node's catchable TypeError.
      const isUnit = probed !== null && probed !== undefined && isUnitType(probed.type);
      if (isDyn || isUnit) {
        const fn = member === "keys" ? "dyn.objKeys" : member === "values" ? "dyn.objValues" : "dyn.objEntries";
        let v = asDynOperand(L.lowerExpr(argNode));
        if (v.type.kind !== "dyn") v = { kind: "dynFrom", value: v, type: DYN, loc: locOf(call) };
        return { kind: "libCall", fn, args: [v], type: DYN, loc: locOf(call) };
      }
      // A typed error lists its encoding's user view, Node's own
      // enumerable keys (GH #193, typed-error-dyn.ts).
      const errDyn = typedErrorAsDyn(L, argNode);
      if (errDyn !== null) {
        const fn = member === "keys" ? "dyn.objKeys" : member === "values" ? "dyn.objValues" : "dyn.objEntries";
        return { kind: "libCall", fn, args: [errDyn], type: DYN, loc: locOf(call) };
      }
    }
    let argIr = L.mapTypeOf(L.typeOf(argNode));
    // JS: an unmappable CHECKER type over a value that lowered to a real
    // record (the narrowed export-table literal) — the lowered value's
    // shape is the honest dispatch key, exactly the identity-Set stance.
    if (argIr === null && isJsSourceFile(argNode.getSourceFile())) {
      const probed = probeLower(L, argNode);
      if (probed?.type.kind === "record") argIr = probed.type;
    }
    if (argIr?.kind !== "record") return null; // Maps, classes, arrays → the SC2020 fence
    const shape = L.shapes.get(argIr.shapeId);
    if (!shape || shape.tuple) return null; // tuple → the fence
    fenceNodeClassKeyWalk(L, argIr, argNode, `Object.${member}`);
    // Accessor-carrying shapes: Node's answer includes the accessor NAMES
    // (own enumerable properties) and — for values/entries — the getter
    // RESULTS, invoked in key order. The static field walk models neither
    // (accessor slots live outside declaredOrder), so the surface fences.
    if (shapeHasAccessorSlots(shape)) {
      L.unsupported(
        "SC1090",
        call,
        `Object.${member} over a shape carrying get/set accessor properties (Node lists the accessor names${member === "keys" ? "" : " and invokes the getters"} — the static key walk cannot; read the properties explicitly)`,
      );
    }
    if (shape.indexValue) {
      // Index-signature (overflow-carrying) shapes: the runtime walk —
      // declared fields first, then the overflow in JS own-key order
      // (lowerObjectIterOverIndexShape in containers/object-iter.ts).
      return lowerObjectIterOverIndexShape(L, call, member, argIr, shape);
    }
    const loc = locOf(call);
    const resultT = L.irTypeOf(call);
    if (resultT.kind !== "array") L.badType(call, L.typeOf(call)); // defensive
    const receiver = undefToObjectGuard(L, L.lowerExpr(argNode), loc);
    if (member === "keys") {
      // The keys walk is shared with for-in (which iterates exactly the
      // keys Object.keys answers — one construction, one intern key).
      return recordKeysArrayCall(L, receiver, argIr, shape, loc);
    }

    // The result-element type each field's value flows into: string for
    // keys, the checker's value union for values, the [string, V] tuple's
    // "1" field for entries.
    let valueT: IrType | null = null;
    let tupleT: (IrType & { kind: "record" }) | null = null;
    if (member === "values") valueT = resultT.elem;
    if (member === "entries") {
      if (resultT.elem.kind !== "record") L.badType(call, L.typeOf(call));
      tupleT = resultT.elem;
      const tupleShape = L.shapes.get(resultT.elem.shapeId);
      if (!tupleShape?.tuple || tupleShape.fields.length !== 2) L.badType(call, L.typeOf(call));
      valueT = tupleShape.fields.find((f) => f.name === "1")!.type;
    }

    const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
    const key = `obj.${member}:${argIr.shapeId}:${typeKey(resultT)}`;
    let helper = L.arrHofHelpers.get(key);
    if (!helper) {
      helper = `%obj.${member}.${L.arrHofHelpers.size}`;
      const recT = argIr;
      const ref: IrExpr = { kind: "varRef", localId: "r.0", type: recT, loc };
      const body: IrStmt[] = [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: resultT, loc }, loc },
      ];
      const outRef: IrExpr = { kind: "varRef", localId: "out.0", type: resultT, loc };
      const fast: IrStmt[] = [];
      const slowOf = new Map<string, IrStmt[]>();
      for (const name of order) {
        const f = shape.fields.find((x) => x.name === name)!;
        const raw: IrExpr = { kind: "recordGet", obj: ref, shapeId: argIr.shapeId, field: f.name, type: f.type, loc };
        // The pushed element per member; null when the field's value
        // cannot flow into the result element type.
        const elemOf = (value: IrExpr, vt: IrType): IrExpr | null => {
          if (!valueT) return null;
          if (typeEquals(vt, valueT)) return value;
          if (valueT.kind === "union" && vt.kind !== "union") {
            const tag = L.armTag(valueT.unionId, vt);
            if (tag >= 0) {
              return { kind: "unionWrap", unionId: valueT.unionId, tag, value, type: valueT, loc };
            }
          }
          return null;
        };
        // Undefined-armed fields: the push is guarded by a tag test, and
        // the pushed value is the narrowed non-undefined arm.
        let guardUndefTag: number | null = null;
        let value: IrExpr = raw;
        let vt: IrType = f.type;
        if (f.type.kind === "union") {
          const undefTag = L.armTag(f.type.unionId, UNDEFINED_T);
          if (undefTag >= 0) {
            guardUndefTag = undefTag;
            const arms = L.unions.get(f.type.unionId)?.arms ?? [];
            const others = arms.filter((a) => a.kind !== "undefinedT");
            if (typeEquals(f.type, valueT ?? f.type)) {
              // The field union IS the result union (single-field shapes):
              // push the raw box — but then the undefined skip must NOT
              // narrow. Handled below via vt === valueT.
              value = raw;
              vt = f.type;
            } else if (others.length === 1) {
              vt = others[0]!;
              // A UNIT other arm (`null | undefined` fields — the mixed-
              // defaults spread idiom; undefined was filtered above, so
              // the unit is null): units carry no payload, so the guarded
              // push writes the unit LITERAL — unionNarrow to a unit arm
              // (and unionWrap of a narrowed unit) is malformed IR; the
              // literal is the one legal unit spelling.
              value = isUnitType(vt)
                ? { kind: "unitLit", unit: "null", type: vt, loc }
                : { kind: "unionNarrow", unionId: f.type.unionId, tag: L.armTag(f.type.unionId, vt), value: raw, type: vt, loc };
            } else {
              L.unsupported(
                "SC1090",
                call,
                `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' is a multi-arm union that ` +
                  "cannot re-tag into the result element type — read the fields directly)",
              );
            }
          } else if (!typeEquals(f.type, valueT ?? f.type)) {
            L.unsupported(
              "SC1090",
              call,
              `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' is a union that cannot ` +
                "re-tag into the result element type — read the fields directly)",
            );
          }
        }
        const coerced = elemOf(value, vt);
        if (!coerced) {
          L.unsupported(
            "SC1090",
            call,
            `Object.${member} over '${L.fmt(argIr)}' (field '${f.name}' of type '${L.fmt(f.type)}' ` +
              `cannot flow into the '${L.fmt(valueT!)}' result element — read the fields directly)`,
          );
        }
        const pushed: IrExpr =
          member === "values"
            ? coerced
            : {
                kind: "recordLit",
                fields: [
                  { name: "0", value: { kind: "strLit", value: f.name, type: STRING, loc } },
                  { name: "1", value: coerced },
                ],
                type: tupleT!,
                loc,
              };
        const pushStmt: IrStmt = {
          kind: "exprStmt",
          expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [pushed], type: F64, loc },
          loc,
        };
        // Board #178: a REQUIRED field holding undefined is still an own
        // key — its value is pushed as undefined in the else branch, which
        // the required flag enables once the shape's flags are final.
        let elseUndef: IrStmt[] | null = null;
        let undefPush: IrStmt | null = null;
        if (guardUndefTag !== null && valueT) {
          const undefLit: IrExpr = { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
          const undefElem =
            valueT.kind === "union" && L.armTag(valueT.unionId, UNDEFINED_T) >= 0 ? L.coerceToExpected(undefLit, valueT) : null;
          if (undefElem !== null) {
            const undefPushed: IrExpr =
              member === "values"
                ? undefElem
                : {
                    kind: "recordLit",
                    fields: [
                      { name: "0", value: { kind: "strLit", value: f.name, type: STRING, loc } },
                      { name: "1", value: undefElem },
                    ],
                    type: tupleT!,
                    loc,
                  };
            undefPush = {
              kind: "exprStmt",
              expr: { kind: "arrIntrinsic", method: "push", receiver: outRef, args: [undefPushed], type: F64, loc },
              loc,
            };
            elseUndef = [{
              kind: "if",
              cond: L.requiredFieldFlag(argIr.shapeId, f.name, loc),
              then: [undefPush],
              else_: null,
              loc,
            }];
          }
        }
        // GH #132: off the fast path a listed key is present, holding
        // undefined or not.
        slowOf.set(
          f.name,
          guardUndefTag !== null && f.type.kind === "union"
            ? [{ kind: "if", cond: { kind: "unionIsTag", unionId: f.type.unionId, tag: guardUndefTag, negated: true, value: raw, type: BOOL, loc }, then: [pushStmt], else_: undefPush === null ? null : [undefPush], loc }]
            : [pushStmt],
        );
        fast.push(
          guardUndefTag !== null && f.type.kind === "union"
            ? {
                kind: "if",
                cond: { kind: "unionIsTag", unionId: f.type.unionId, tag: guardUndefTag, negated: true, value: raw, type: BOOL, loc },
                then: [pushStmt],
                else_: elseUndef,
                loc,
              }
            : guardPlainField(L, raw, pushStmt, loc),
        );
      }
      const extra: IrLocal[] = [];
      body.push(...orderedFieldStmts(L, ref, argIr.shapeId, fast, (f) => slowOf.get(f.name) ?? [], (name, type) => {
        const id = `${name.slice(1)}.0`;
        extra.push({ id, name: name.slice(1), type, mutable: true });
        return id;
      }, loc));
      body.push({ kind: "return", value: outRef, loc });
      L.arrHofHelpers.set(key, helper);
      L.liftedFns.push({
        name: helper,
        params: [{ localId: "r.0", name: "r", type: recT }],
        returnType: resultT,
        locals: [
          { id: "r.0", name: "r", type: recT, mutable: true },
          { id: "out.0", name: "out", type: resultT, mutable: false },
          ...extra,
        ],
        body,
        loc,
      });
    }
    return { kind: "call", callee: helper, args: [receiver], type: resultT, loc };
  }
