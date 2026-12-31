/* lowerArrayMethodCall: the array method dispatch, and the indexOf and concat
 * helper functions it interns. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  JSVAL,
  STRING,
  SrcLoc,
  arrayOf,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { boxesPart } from "../width-uses.js";
import { ARRAY_METHODS } from "../surfaces/methods.js";
import { mayHoldSlotUndef, optionalArmOf, undefElse, undefinedAsAbsent } from "../exprs/undef-values.js";
import { asDynOperand } from "../exprs/unary.js";
import { bindOnce, droppableStatic } from "../exprs/operands.js";
import { ensureString } from "../exprs/to-string.js";
import { undefCallSpreadGuard, lowerMemberRecv } from "../exprs/undef-guards.js";
import { holeFencedCall } from "../exprs/holes.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { DYN_DISPATCH_METHODS } from "../calls/dyn-receiver.js";
import { islandPrimitiveExit } from "../calls/spread-args.js";
import { typeKey } from "../../../ir/nodes.js";
import { lowerOptionalDefaultArg } from "./default-args.js";
import { lowerArrayFindLikeCall } from "./find.js";
import { lowerArrayFlatMapCall, lowerArrayReduceCall } from "./flat-map-reduce.js";
import { lowerArrayHofCall } from "./hof.js";
import { lowerArrayAtCall } from "./indexed-reads.js";
import { noteLiteralMap } from "./map-fills.js";
import { lowerArraySortCall } from "./sort.js";
import { lowerDynNeedleSearch, mayTakeFromIndex, refuseFromIndex } from "./dyn-needle-search.js";
import { lowerUnionSearch } from "./union-search.js";
import { deferTupleRecvCopy, tupleArrayElem, tupleCopyMethod } from "./tuple-receivers.js";
import { inPlaceOf } from "../exprs/carried-tests.js";

  export function lowerArrayMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    const x = lowerArrayMethodCallOn(L, call, access);
    if (x === null) {
      L.tupleRecvCopies.delete(access);
      return null;
    }
    // A tuple receiver's array copy is read after the arguments run.
    return deferTupleRecvCopy(L, access, x);
  }

  function lowerArrayMethodCallOn(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (L.chainBlocked(access, call)) return null;
    const name = access.name.text;
    if (!ARRAY_METHODS.has(name) && name !== "sort" && name !== "shift" && name !== "splice") return null;
    let receiverIr = L.mapTypeOf(L.typeOf(access.expression));
    if (receiverIr?.kind === "record" && !call.questionDotToken && !access.questionDotToken) {
      const elem = tupleArrayElem(L, access, name);
      if (elem !== null) {
        receiverIr = arrayOf(elem);
        L.tupleArrayRecv.add(access);
      }
    } else if (receiverIr?.kind === "array" && tupleCopyMethod(name)) {
      // An array-typed receiver whose VALUE may still be a tuple (`(S as
      // readonly string[]).includes(s)` — the cast converts nothing):
      // lowerMemberRecv copies a tuple value into the expected array,
      // after the arguments run (GH #766).
      L.tupleArrayRecv.add(access);
    }
    // A checker-`any[]` receiver (the readonly-array Array.isArray quirk)
    // whose VALUE lowers to a real static array (maybeNarrow's isArray
    // bridge): ride the ordinary tables on the lowered element type — the
    // dyn-receiver string precedent (re-lowering is pure IR construction).
    // A checker-untyped receiver has no stdlib-declared member symbol, so
    // the isStdlibMember gate is skipped for probed receivers (nothing
    // user-declared can shadow a method on a value the checker calls any).
    let probedUntyped = false;
    if (
      !receiverIr &&
      (L.checkerAnyArray(access.expression) ||
        // A checker-`any` CHAIN whose value lowers to a real static array
        // (`context.stack.split('\n').slice(2)` — the dyn-receiver string
        // machinery answered string[]): same rule, any-typed spelling.
        ((L.typeOf(access.expression).flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 &&
          isJsSourceFile(access.getSourceFile())))
    ) {
      const probe = L.lowerExpr(access.expression);
      if (probe.type.kind === "array") {
        receiverIr = probe.type;
        probedUntyped = true;
      }
    }
    if (receiverIr?.kind !== "array") return null;
    if (!probedUntyped && !L.isStdlibMember(access)) return null;
    let elem = receiverIr.elem;
    const loc = locOf(call);
    // An island handle behind an array-typed .d.ts surface
    // (`parts().join("-")` — arrays never exit eagerly, so the value
    // stays jsval): the ENGINE's own Array.prototype method runs on the
    // engine array — every declared call form (fromIndex, comparators
    // and HOF callbacks as marshaled host functions), Node-exact by
    // construction, with the declared-primitive result exit. Never a
    // static arrIntrinsic over a jsval (the validator ICE).
    {
      const receiver = lowerMemberRecv(L, access);
      if (receiver.type.kind === "jsval") {
        // The receiver's elements are ENGINE values whatever the checker
        // spelled (an evolving-`any` array tsc retyped by its pushes —
        // `const fns = []; fns.push(() => 1); fns.map(fn => fn())` — is
        // the island array itself, SEMANTICS.md S014's unit-H amendment):
        // an unannotated callback parameter binds the engine value it is
        // handed (the then-handler rule, paramShape's island-handle
        // early-out), so the host function needs no exit per parameter.
        L.markIslandArrayCallbackParams(call, access.expression);
        const args = call.arguments.map((a) => L.jsvalIn(L.lowerExpr(a), a));
        const result: IrExpr = { kind: "jsOp", op: "callMethod", name, args: [receiver, ...args], type: JSVAL, loc };
        return islandPrimitiveExit(L, call, result);
      }
      // An array-mapped CHECKER type whose VALUE lives in the checked-dynamic tree
      // (`Object.keys(dynObj).sort()` — the key-walk answers a dyn array):
      // the record family's array sibling. Methods with a runtime
      // receiver-kind dispatch ride dynInvoke — the real method runs on
      // the dyn array, JS-exact; the rest keep an honest fence instead of
      // handing a static array intrinsic a dyn receiver (the validator
      // ICE). Consumers validate the dyn result where a static type is
      // required (dynCheck — the member-read discipline).
      if (receiver.type.kind === "dyn") {
        if (DYN_DISPATCH_METHODS.has(name) && !call.questionDotToken && !access.questionDotToken) {
          if (call.arguments.some((a) => ts.isSpreadElement(a))) {
            L.unsupported("SC1090", call, "spread arguments in calls through 'unknown' values");
          }
          const args = call.arguments.map((a) => L.lowerExprExpecting(a, DYN));
          return {
            kind: "dynInvoke",
            recv: receiver,
            method: name,
            calleeName: access.getText(),
            args,
            type: DYN,
            loc,
          };
        }
        L.noLowering(
          `.${name} on an array value held in a checked-dynamic binding`,
          call,
          "assign it to an array-typed binding first (the validated extraction), then call the method",
        );
      }
      // An evolving-`any` array binding under --dynamic whose flow type
      // EVOLVED past `any[]` (`const fns = []; fns.push(() => 1);
      // fns.map(...)` — the binding lowered array<jsval> at its `any[]`
      // declaration, while tsc's evolving-array analysis answers the
      // pushed element type at this site): the VALUE's element type is
      // the truth — ride the explicit-`any[]` handle-element lowering
      // (pushes marshal in, HOF callbacks bind the handle, results exit
      // per the checker type), never a typed intrinsic over a jsval-
      // element array (the validator ICE).
      if (receiver.type.kind === "array" && receiver.type.elem.kind === "jsval" && !typeEquals(receiverIr, receiver.type)) {
        receiverIr = receiver.type;
        elem = receiver.type.elem;
      }
    }
    if (name === "sort" || name === "toSorted") {
      return lowerArraySortCall(L, call, access, elem, receiverIr);
    }
    if (name === "toReversed") {
      if (call.arguments.length !== 0) {
        L.noLowering(`.toReversed with ${call.arguments.length} arguments`, call);
      }
      return {
        kind: "arrIntrinsic",
        method: "toReversed",
        receiver: lowerMemberRecv(L, access),
        args: [],
        type: receiverIr,
        loc,
      };
    }
    if (name === "with") {
      if (call.arguments.length !== 2 || call.arguments.some(ts.isSpreadElement)) {
        L.noLowering(`.with with ${call.arguments.length} arguments`, call);
      }
      const receiver = lowerMemberRecv(L, access);
      const index = L.lowerExprExpecting(call.arguments[0]!, F64);
      const value = L.coerceInto(
        call.arguments[1]!,
        L.lowerExpr(call.arguments[1]!),
        elem,
      );
      return {
        kind: "arrIntrinsic",
        method: "with",
        receiver,
        args: [index, value],
        type: receiverIr,
        loc,
      };
    }
    if (name === "toSpliced") {
      if (call.arguments.some(ts.isSpreadElement)) {
        L.unsupported("SC1090", call, "spread arguments to Array.toSpliced");
      }
      const receiver = lowerMemberRecv(L, access);
      const start = call.arguments[0]
        ? L.lowerExprExpecting(call.arguments[0], F64)
        : { kind: "numLit" as const, value: 0, type: F64, loc };
      const deleteCountDefault: IrExpr = {
        kind: "numLit",
        value: NaN,
        type: F64,
        loc,
      };
      const deleteCount =
        call.arguments.length === 0
          ? { kind: "numLit" as const, value: 0, type: F64, loc }
          : call.arguments[1]
            ? lowerOptionalDefaultArg(
                L,
                call.arguments[1],
                F64,
                deleteCountDefault,
              )
            : { kind: "numLit" as const, value: Infinity, type: F64, loc };
      const items: IrExpr = {
        kind: "arrayLit",
        elems: call.arguments.slice(2).map((arg) =>
          L.coerceInto(arg, L.lowerExpr(arg), elem)),
        type: receiverIr,
        loc,
      };
      return {
        kind: "arrIntrinsic",
        method: "toSpliced",
        receiver,
        args: [start, deleteCount, items],
        type: receiverIr,
        loc,
      };
    }

    // The lib declares wider call forms than the lowered surface —
    // indexOf/includes take a fromIndex, join's separator is optional, the
    // predicate/mapping HOFs take a thisArg. Each unlowered form is fenced
    // per site (SC2020), never silently truncated to the supported
    // arguments. push lowers every declared form (variadic, 0 args
    // included — Node returns the unchanged length); reduce/reduceRight
    // lower both declared forms (with and without an initial value).
    const arity = {
      push: [0, Number.MAX_SAFE_INTEGER], pop: [0, 0], indexOf: [1, 1], includes: [1, 1], join: [0, 1],
      concat: [0, Number.MAX_SAFE_INTEGER],
      slice: [0, 2], shift: [0, 0], splice: [1, 2], at: [1, 1],
      map: [1, 1], filter: [1, 1], forEach: [1, 1], find: [1, 1], findIndex: [1, 1], some: [1, 1],
      findLast: [1, 1], findLastIndex: [1, 1],
      every: [1, 1], flatMap: [1, 1], reduce: [1, 2], reduceRight: [1, 2],
    }[
      name as
        | "push" | "pop" | "concat" | "indexOf" | "includes" | "join" | "slice" | "shift" | "splice" | "at" | "map" | "filter"
        | "forEach" | "find" | "findIndex" | "findLast" | "findLastIndex" | "some" | "every" | "flatMap" | "reduce" | "reduceRight"
    ];
    if ((call.arguments.length < arity[0]! || call.arguments.length > arity[1]!) && !mayTakeFromIndex(L, call, name)) {
      if ((name === "indexOf" || name === "includes") && call.arguments.length > 1) refuseFromIndex(L, call, name);
      const hint =
        name === "splice"
          ? "the removal forms lower — splice(start, deleteCount?); to insert, build a new array with slice and push"
          : name === "join"
            ? 'pass the separator explicitly: join(",")'
            : name === "map" || name === "filter" || name === "forEach" ||
                  name === "find" || name === "some" || name === "every" || name === "flatMap"
              ? "the thisArg parameter has no lowering — use an arrow function"
              : undefined;
      L.noLowering(
        `.${name} with ${call.arguments.length} argument${call.arguments.length === 1 ? "" : "s"}`,
        call,
        hint,
      );
    }
    if (name === "push" || name === "pop") {
      const receiver = lowerMemberRecv(L, access);
      // `a.push(...src)`: append src's elements in order (count
      // snapshotted first, so `a.push(...a)` duplicates like JS) and
      // return the new length.
      const spreadArg = call.arguments.length === 1 && ts.isSpreadElement(call.arguments[0]!)
        ? call.arguments[0]!
        : null;
      if (name === "push" && spreadArg && ts.isSpreadElement(spreadArg)) {
        // GH #104 (SEMANTICS.md S119): V8's call-spread TypeError over a
        // slot holding undefined.
        let src = undefCallSpreadGuard(L, L.lowerExpr(spreadArg.expression), spreadArg.expression, locOf(spreadArg));
        // `a.push(...someSet)`: a same-element Set drains first
        // (setIntrinsic toArray — insertion order), then appends.
        if (src.type.kind === "set" && typeEquals(src.type.elem, elem)) {
          src = { kind: "setIntrinsic", method: "toArray", receiver: src, args: [], type: arrayOf(src.type.elem), loc };
        }
        // A list of another element type (GH #1142): all of it is read and
        // converted into a list of the receiver's type, which is then
        // appended. S125 judges its elements as those of a loop of pushes.
        if (src.type.kind === "array" && !typeEquals(src.type, receiverIr) && !boxesPart(L, src.type, receiverIr) && L.refusalLifts.takes("spread of a converted list", spreadArg)) {
          src = L.widthCoerce(src, receiverIr) ?? src;
        }
        if (!typeEquals(src.type, receiverIr)) {
          L.unsupported(
            "SC1090",
            spreadArg,
            `pushing a spread of '${L.fmt(src.type)}' onto a '${L.fmt(receiverIr)}' array (only a same-element-type array spreads)`,
          );
        }
        return { kind: "arrIntrinsic", method: "pushSpread", receiver, args: [src], type: F64, loc };
      }
      // Pushed values flow into the element slot like an assignment would:
      // union-element arrays wrap plain arm values (coerceInto is inert
      // when the types already agree).
      const args = call.arguments.map((a) =>
        name === "push" ? L.lowerExprExpecting(a, elem) : L.lowerExpr(a),
      );
      return {
        kind: "arrIntrinsic",
        method: name,
        receiver,
        args,
        type: name === "push" ? F64 : elem,
        loc,
      };
    }
    if (name === "indexOf" || name === "includes") {
      // Union elements: the runtime search compares ref elements by
      // pointer, and two boxes of one arm value are distinct pointers, so
      // a union search loops and compares by unionEq instead.
      if (elem.kind === "union") return lowerUnionSearch(L, call, name, lowerMemberRecv(L, access), elem, locOf(call));
      const receiver = lowerMemberRecv(L, access);
      let needle = L.lowerExpr(call.arguments[0]!);
      const search = (recv: IrExpr, x: IrExpr, missing: boolean): IrExpr => {
        // Unit U (SEMANTICS.md S119): indexOf skips holes in Node (includes
        // reads them as undefined) — fenced once the program made one.
        if (name === "indexOf" && missing && ["f64", "string", "bool", "record", "object", "array"].includes(x.type.kind)) {
          // (a helper call shape, so holeFencedCall can guard the receiver;
          // only an undefined needle can tell a hole from undefined)
          const helper = indexOfHelper(L, elem, receiverIr, loc);
          return holeFencedCall(L, { kind: "call", callee: helper, args: [recv, x], type: F64, loc }, "Array.prototype.indexOf", loc);
        }
        return { kind: "arrIntrinsic", method: name, receiver: recv, args: [x], type: name === "indexOf" ? F64 : BOOL, loc };
      };
      const dynamic = lowerDynNeedleSearch(L, call, name, receiver, elem, needle, search, loc);
      if (dynamic !== null) return dynamic;
      // A derived CLASS VALUE against a base-classval element widens (the
      // same pointer — identity search is exact); the coercion path owns
      // the ABI gate and its pointed fences.
      if (needle.type.kind === "classval" && elem.kind === "classval" && !typeEquals(needle.type, elem)) {
        needle = L.coerceInto(call.arguments[0]!, needle, elem);
      }
      if (!typeEquals(needle.type, elem)) {
        L.badType(call.arguments[0]!, L.typeOf(call.arguments[0]!));
      }
      return search(receiver, needle, mayHoldSlotUndef(needle));
    }
    if (name === "concat") {
      // `a.concat(x, ys, ...)` — a fresh array of a's elements followed by
      // each argument in order: JS spreads array arguments one level
      // (IsArray, never deeper) and appends plain values. Each argument is
      // either an ELEMENT (pushed) or a SAME-ELEMENT ARRAY (spread) —
      // decided by its static type, which matches IsArray exactly here
      // because the two kinds map differently. The one ambiguous corner —
      // an array-of-arrays receiver given a bare inner array, where TS
      // types it as an element but JS would SPREAD it — is fenced.
      const receiver = lowerMemberRecv(L, access);
      const shape: ("e" | "a")[] = [];
      const args: IrExpr[] = [];
      for (const argNode of call.arguments) {
        if (ts.isSpreadElement(argNode)) {
          L.unsupported("SC1090", argNode, "spread arguments to concat (pass the array itself — concat already spreads array arguments)");
        }
        const argIr = L.mapTypeOf(L.typeOf(argNode));
        if (argIr !== null && argIr.kind === "array" && typeEquals(argIr.elem, elem)) {
          if (elem.kind === "array" && typeEquals(argIr, elem)) {
            // number[][].concat(inner: number[]) — TS says element, JS's
            // IsArray says spread; no honest static answer exists.
            L.unsupported(
              "SC1090",
              argNode,
              "concat of a bare inner array onto an array-of-arrays (JS would SPREAD it one level — wrap it: a.concat([inner]))",
            );
          }
          const arg = L.lowerExpr(argNode);
          if (arg.type.kind !== "array") L.badType(argNode, L.typeOf(argNode));
          shape.push("a");
          // GH #104 (SEMANTICS.md S119): an array slot holding undefined is
          // no array to IsArray — it appends as one undefined element.
          args.push(undefinedAsAbsent(L, arg, { kind: "arrayLit", elems: [{ kind: "slotUndef", type: elem, loc }], type: arg.type, loc }));
          continue;
        }
        // A handle-element receiver given an argument whose CHECKER type
        // spells evolved elements while its VALUE is a jsval-element
        // array (`fns.concat(tail)` — both sides of the evolving-`any`
        // adoption): the value's array-ness decides, exactly JS's
        // IsArray — spread it. Non-array values fall through to the
        // element push (the jsvalIn coercion).
        if (elem.kind === "jsval") {
          const arg = L.lowerExpr(argNode);
          if (arg.type.kind === "array" && arg.type.elem.kind === "jsval") {
            shape.push("a");
            args.push(arg);
            continue;
          }
        }
        // An element value — union elements wrap exactly like a push.
        shape.push("e");
        args.push(L.lowerExprExpecting(argNode, elem));
      }
      const helper = arrayConcatHelper(L, elem, shape, loc);
      return { kind: "call", callee: helper, args: [receiver, ...args], type: receiverIr, loc };
    }
    if (name === "slice") {
      // `a.slice(start?, end?)` — a fresh shallow copy of the index range,
      // JS-exact index handling (ToIntegerOrInfinity, negatives from the
      // end, clamping; omitted args are omitted from the IR — the backend
      // fills 0 / +Infinity, the string-slice convention). Ref elements
      // are RETAINED into the copy: the same references, exactly JS's
      // shallow copy. Every element kind slices — the receiver's own type
      // is the result type.
      const receiver = lowerMemberRecv(L, access);
      const args = call.arguments.map((a) => L.lowerExpr(a));
      // GH #632: a `number | undefined` start's undefined arm is an absent
      // start (0). (A plain number's slot undefined is NaN to the
      // backend's ToIntegerOrInfinity, which is 0 already.)
      if (args.length >= 1 && optionalArmOf(L, args[0]!.type) !== null) {
        args[0] = undefinedAsAbsent(L, args[0]!, { kind: "numLit", value: 0, type: F64, loc });
      }
      // Unit U (SEMANTICS.md S119): an undefined end is an absent one,
      // as is a `number | undefined` end's undefined arm (GH #632).
      if (args.length === 2) args[1] = undefinedAsAbsent(L, args[1]!, { kind: "numLit", value: Infinity, type: F64, loc });
      for (let i = 0; i < args.length; i++) {
        if (args[i]!.type.kind !== "f64") L.badType(call.arguments[i]!, L.typeOf(call.arguments[i]!));
      }
      return { kind: "arrIntrinsic", method: "slice", receiver, args, type: receiverIr, loc };
    }
    if (name === "splice") {
      // The REMOVAL forms: splice(start) and splice(start, deleteCount) —
      // Node-exact relative/clamped indices, the removed elements back in
      // order (their ownership moves out of the receiver). Insertion
      // (3+ args) fenced by arity above.
      const receiver = lowerMemberRecv(L, access);
      const args = call.arguments.map((a) => L.lowerExpr(a));
      for (let i = 0; i < args.length; i++) {
        if (args[i]!.type.kind !== "f64") L.badType(call.arguments[i]!, L.typeOf(call.arguments[i]!));
      }
      return { kind: "arrIntrinsic", method: "splice", receiver, args, type: receiverIr, loc };
    }
    if (name === "shift") {
      // JS shift exactly: undefined on an empty array, else the first
      // element with the tail sliding down — the result is the interned
      // `elem | undefined` union, the env-read convention. Union-element
      // arrays are fenced: their shift result would collapse arms
      // (`(string | undefined)[]`'s shift is `string | undefined` too, and
      // the box can't say which world the undefined came from).
      if (elem.kind === "union") {
        L.unsupported(
          "SC1090",
          call,
          "'.shift()' on union-element arrays (read [0] and splice(0, 1) with the narrowed value instead)",
        );
      }
      const receiver = lowerMemberRecv(L, access);
      return { kind: "arrIntrinsic", method: "shift", receiver, args: [], type: L.withUndefinedArm(elem), loc };
    }
    if (name === "join") {
      // The ambient declares join on every Array<T> (a per-element-type
      // interface split isn't expressible there), so string-convertible
      // elements are enforced here: nested arrays would need JS's recursive
      // Array#toString. UNIONS of the convertible kinds join too —
      // undefined/null arms print EMPTY per Array.prototype.join (the
      // `.filter(Boolean)` idiom keeps its checker type `(string |
      // undefined)[]`, and JS joins the units silently) — via a per-union
      // interned walker in the backend.
      const joinableUnion =
        elem.kind === "union" &&
        (L.unions
          .get(elem.unionId)
          ?.arms.every(
            (a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || a.kind === "bigint" || isUnitType(a),
          ) ??
          false);
      if (elem.kind !== "f64" && elem.kind !== "string" && elem.kind !== "bool" && elem.kind !== "bigint" && !joinableUnion) {
        L.unsupported(
          "SC1090",
          call,
          "'.join()' on arrays of this element type (number, string, and boolean arrays join — unions of those with undefined/null arms too, the units printing empty like JS)",
        );
      }
      const receiver = lowerMemberRecv(L, access);
      // Unit U (SEMANTICS.md S119): join(undefined) joins with ",".
      // join() (Step 2B): an omitted separator is ","
      const sep = call.arguments.length === 0
        ? { kind: "strLit" as const, value: ",", type: STRING, loc }
        : joinSeparator(L, L.lowerExpr(call.arguments[0]!), call.arguments[0]!, loc);
      return { kind: "arrIntrinsic", method: "join", receiver, args: [sep], type: STRING, loc };
    }
    // Unit U (SEMANTICS.md S119): the callbacks that SKIP holes in Node
    // fence an array that may hold one (holeFencedCall).
    if (name === "map" || name === "filter" || name === "forEach") {
      const walked = holeFencedCall(L, lowerArrayHofCall(L, call, access, name, elem), `Array.prototype.${name}`, loc);
      return name === "map" ? noteLiteralMap(L, call, access, walked) : walked;
    }
    if (
      name === "find" || name === "findIndex" || name === "findLast" ||
      name === "findLastIndex" || name === "some" || name === "every"
    ) {
      const r = lowerArrayFindLikeCall(L, call, access, name, elem);
      return name === "some" || name === "every" ? holeFencedCall(L, r, `Array.prototype.${name}`, loc) : r;
    }
    if (name === "at") return lowerArrayAtCall(L, call, access, elem);
    if (name === "flatMap") return holeFencedCall(L, lowerArrayFlatMapCall(L, call, access, elem), "Array.prototype.flatMap", loc);
    // reduce / reduceRight
    return holeFencedCall(L, lowerArrayReduceCall(L, call, access, name as "reduce" | "reduceRight", elem), `Array.prototype.${name}`, loc);
  }

/** Interned synthetic function for one (elem, argument-shape) concat —
   * `%arr.concat.<n>(a, x0, x1, ...)`: a fresh array takes a's elements
   * (pushSpread), then each argument pushes (element) or spreads (array)
   * in order; the receiver and array arguments are only READ. Rides
   * liftedFns like the HOF helpers (a plain function — no captures). */
  export function arrayConcatHelper(L: Lowerer, elem: IrType, shape: ("e" | "a")[], loc: SrcLoc): string {
    const key = `concat:${typeKey(elem)}:${shape.join("")}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.concat.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    const arrT = arrayOf(elem);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const locals: IrLocal[] = [
      { id: "a.0", name: "a", type: arrT, mutable: false },
      ...shape.map((s, i): IrLocal => ({ id: `x.${i}`, name: `x${i}`, type: s === "a" ? arrT : elem, mutable: false })),
      { id: "out.0", name: "out", type: arrT, mutable: false },
    ];
    const params: IrParam[] = [
      { localId: "a.0", name: "a", type: arrT },
      ...shape.map((s, i): IrParam => ({ localId: `x.${i}`, name: `x${i}`, type: s === "a" ? arrT : elem })),
    ];
    const append = (s: "e" | "a", src: IrExpr): IrStmt => ({
      kind: "exprStmt",
      expr: {
        kind: "arrIntrinsic",
        method: s === "a" ? "pushSpread" : "push",
        receiver: ref("out.0", arrT),
        args: [src],
        type: F64,
        loc,
      },
      loc,
    });
    const body: IrStmt[] = [
      { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: arrT, loc }, loc },
      append("a", ref("a.0", arrT)),
      ...shape.map((s, i) => append(s, ref(`x.${i}`, s === "a" ? arrT : elem))),
      { kind: "return", value: ref("out.0", arrT), loc },
    ];
    L.liftedFns.push({ name, params, returnType: arrT, locals, body, loc });
    return name;
  }

/** Unit U: `%arr.indexOf.<n>(a, x)` — the indexOf intrinsic as a helper
 * call, so the hole fence can guard it as an expression. */
function indexOfHelper(L: Lowerer, elem: IrType, arrT: IrType, loc: SrcLoc): string {
  const key = `indexOf:${typeKey(elem)}`;
  const existing = L.arrHofHelpers.get(key);
  if (existing) return existing;
  const name = `%arr.indexOf.${L.arrHofHelpers.size}`;
  L.arrHofHelpers.set(key, name);
  const a: IrExpr = { kind: "varRef", localId: "a.0", type: arrT, loc };
  const x: IrExpr = { kind: "varRef", localId: "x.0", type: elem, loc };
  L.liftedFns.push({
    name,
    params: [
      { localId: "a.0", name: "a", type: arrT },
      { localId: "x.0", name: "x", type: elem },
    ],
    returnType: F64,
    locals: [
      { id: "a.0", name: "a", type: arrT, mutable: false },
      { id: "x.0", name: "x", type: elem, mutable: false },
    ],
    body: [{ kind: "return", value: { kind: "arrIntrinsic", method: "indexOf", receiver: a, args: [x], type: F64, loc }, loc }],
    loc,
  });
  return name;
}

/** Array.prototype.join's separator (ECMA-262 23.1.3.18 steps 3-4),
 * evaluated once: undefined is ",", anything else is ToString(separator).
 *
 * Every static kind (SEMANTICS.md S119) can hold undefined at run time
 * whatever TypeScript says — an array read past the end, a Map.get miss,
 * an absent optional field: the scalar slot's own pattern, a string's
 * null, a union's reserved tag (the SAME tag as its undefined arm, so one
 * `isUndef` sees both). So every separator that may hold it is tested
 * (undefElse) and only the rest converts by ensureString — `null` is
 * "null", 5 is "5", true is "true"; a kind with no text (a class instance)
 * stops at ensureString's own named fence. The unit literals are
 * constants after their operand's effects. A dynamic (`any`) separator
 * converts at run time: a number or object to its text (an object's own
 * toString first, ToPrimitive's string hint), a symbol to Node's "Cannot
 * convert a Symbol value to a string" TypeError (GH #623). The receiver
 * is already evaluated, and the static elements' own conversions have no
 * effects, so converting here keeps Node's order. */
function joinSeparator(L: Lowerer, e: IrExpr, node: ts.Node, loc: SrcLoc): IrExpr {
  const comma: IrExpr = { kind: "strLit", value: ",", type: STRING, loc };
  const d = asDynOperand(e);
  if (d.type.kind !== "dyn") {
    const k = e.type.kind;
    if (k === "undefinedT" || k === "void" || k === "nullT") {
      const text: IrExpr = k === "nullT" ? { kind: "strLit", value: "null", type: STRING, loc } : comma;
      if (droppableStatic(e)) return inPlaceOf(e, text);
      return { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: e, loc }], result: text, type: STRING, loc };
    }
    // A string, or `string | undefined` narrowed to its string arm.
    const sep = undefinedAsAbsent(L, e, comma);
    if (sep.type.kind === "string") return sep;
    return undefElse(L, e, loc, () => comma, (read) => ensureString(L, read, node));
  }
  return bindOnce(L, d, loc, (read) => ({
    kind: "ternary",
    cond: { kind: "dynTest", test: "undefined", value: read, type: BOOL, loc },
    then: comma,
    else_: ensureString(L, read, node),
    type: STRING,
    loc,
  }));
}
