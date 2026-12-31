/* Object.assign (calls/object-static.ts dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { lowerArrayExtrasAssign } from "../array-extras/members.js";
import { fenceNodeClassKeyWalk } from "../node-class-fence.js";
import {
  DYN,
  IrExpr,
  IrStmt,
  STRING,
  VOID,
  isUnitType,
  shapeHasAccessorSlots,
  typeEquals,
} from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { lowerObjectAssignIndexShape } from "../containers/index-capture.js";
import { evaluateArgsFirst, droppableStatic } from "../exprs/operands.js";
import { noteAssignedOrder } from "../exprs/object-literal-order.js";
import { undefToObjectGuard } from "../exprs/undef-guards.js";
import { probeLower } from "../exprs/probes.js";
import { asDynOperand } from "../exprs/unary.js";
import { intoParsedValue, lowerAssignIntoRecord } from "./object-static-assign-lift.js";
import { recordAssignHelper, lowerObjectAssignHybrid, assignSourceDyn } from "./object-static-helpers.js";
import { v8Source } from "./call-printer.js";
import { losesGenericMember } from "../exprs/object-literal-generic.js";

// Object.assign: the forms below, tried in order; null keeps the spread
// hint (stdlibMemberFence).
export function lowerObjectAssign(L: Lowerer, call: ts.CallExpression): IrExpr | null {
  // GH #870: the sources' generic functions reach a dynamic target, and not
  // the record that a typed result is read as.
  if (losesGenericMember(L, call)) L.generics.lost = true;
  // Named members onto an array or tuple (array-extras/).
  const xa = lowerArrayExtrasAssign(L, call);
  if (xa !== null) return xa;
  // `Object.assign(fn, { props })` whose RESULT type maps to the hybrid
  // (function-with-properties) record: the chalk-shape CONSTRUCTOR.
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
  // the explicit-undefined-is-absent stance). A source that may be
  // missing, a literal, fields that enter by a wrap and several sources
  // are the last form below; everything else keeps the spread hint.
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
        noteAssignedOrder(L, call);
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
    if (freshLiteralTarget || tKind === "dyn" || (tKind === "jsval" && intoParsedValue(L, call)) || tKind === "nullT" || tKind === "undefinedT") {
      const loc = locOf(call);
      const target = tKind === "jsval" ? asDynOperand(L.lowerExpr(call.arguments[0]!)) : L.lowerExprExpecting(call.arguments[0]!, DYN);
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
                    args: [pRef(), src, { kind: "strLit", value: v8Source(srcNode) ?? "", type: STRING, loc: argLoc }],
                    type: VOID,
                    loc: argLoc,
                  }
                : { kind: "libCall", fn: "dyn.packPushSpreadIter", args: [pRef(), src], type: VOID, loc: argLoc }
              : { kind: "libCall", fn: "dyn.packPush", args: [pRef(), src], type: VOID, loc: argLoc },
            loc: argLoc,
          });
        }
        if (ok) {
          noteAssignedOrder(L, call);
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
    // The other sources of a record, behind a refusal lift.
    if (tProbe?.type.kind === "record") return lowerAssignIntoRecord(L, call, tProbe.type);
  }
  return null;
}
