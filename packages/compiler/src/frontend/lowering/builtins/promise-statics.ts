/* lowerPromiseStaticCall: calls of the `Promise` statics. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { PoisonError } from "../lower-errors.js";
import { refuseThenableValue } from "../thenables/settle.js";
import { locOf } from "../../program.js";
import {
  IrExpr,
  IrFunction,
  IrLocal,
  IrStmt,
  IrType,
  JSVAL,
  VOID,
  arrayOf,
  isUnitType,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";

/** `Promise.race([...])` on THE Promise global: the entries lower
   * individually (the array never materializes — promise-element arrays
   * have no representation) into a promise.race intrinsic; the result
   * type is the checker's combined promise, and each entry's inner type
   * must be that inner type, one of its union arms, or a sub-union of it
   * (the backend's interned adapters wrap/re-tag fulfillments; a wider
   * entry would need machinery that doesn't exist and fences).
   * Promise.all/allSettled/any fence with the sequential-await hint;
   * resolve/reject and the rest fall to the member fence. Null for
   * non-Promise receivers. */
  export function lowerPromiseStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    const member = L.stdlibGlobalMember(access, "Promise");
    if (member === null) return null;
    const loc = locOf(call);
    if (member === "race") {
      const argNode = call.arguments.length === 1 ? call.arguments[0]! : null;
      if (
        !argNode ||
        !ts.isArrayLiteralExpression(argNode) ||
        argNode.elements.some(ts.isSpreadElement) ||
        argNode.elements.length === 0
      ) {
        L.noLowering(
          "Promise.race over this argument shape",
          call,
          "a non-empty array LITERAL of promises is the supported form: Promise.race([p, q])",
        );
      }
      const resultT = L.mapTypeOf(L.typeOf(call));
      if (resultT?.kind !== "promise") {
        L.noLowering(
          "Promise.race with this combined result type",
          call,
          "the entries' value types must combine into a representable union",
        );
      }
      const resultArms =
        resultT.inner.kind === "union" ? (L.unions.get(resultT.inner.unionId)?.arms ?? []) : null;
      const compatible = (inner: IrType): boolean => {
        if (typeEquals(inner, resultT.inner)) return true;
        if (!resultArms) return false;
        if (inner.kind === "union") {
          const arms = L.unions.get(inner.unionId)?.arms ?? [];
          return arms.every((a) => resultArms.some((b) => typeEquals(a, b)));
        }
        return resultArms.some((a) => typeEquals(a, inner));
      };
      const entries = argNode.elements.map((el) => {
        const entry = L.lowerExpr(el);
        if (entry.type.kind !== "promise") {
          L.noLowering(
            "Promise.race over non-promise entries",
            el,
            "JS would resolve plain values — wrap them: new Promise((r) => r(v))",
          );
        }
        if (!compatible(entry.type.inner)) {
          L.unsupported(
            "SC1090",
            el,
            `Promise.race entries of inner type '${L.fmt(entry.type.inner)}' under a ` +
              `'${L.fmt(resultT.inner)}' result (every entry must be the result type, one ` +
              `of its arms, or a sub-union of it)`,
          );
        }
        return entry;
      });
      return { kind: "intrinsic", name: "promise.race", args: entries, type: resultT, loc };
    }
    // `Promise.all(ps)` over ONE promise type: the argument is any
    // expression of type Promise<T>[] (promise-element arrays are real —
    // `refs.map(loadAsync)`, an annotated literal) and the result is the
    // checker's Promise<T[]>. Node-exact through the runtime's countdown
    // combinator: the values array is filled per INPUT index regardless of
    // settlement order, the first rejection (in settlement order) wins and
    // later ones count as handled, the empty array resolves immediately,
    // and already-settled entries settle inline. Promise<void> entries
    // collapse to a `Promise<void>` result (a void[] value has no
    // representation; `await Promise.all(voids)` is the supported shape).
    // Heterogeneous ARRAY LITERALS land on the tuple overload
    // (Promise<[A, B]>) and fence here — one promise type is the bound.
    if (member === "all") {
      const argNode = call.arguments.length === 1 ? call.arguments[0]! : null;
      if (!argNode) {
        L.noLowering(
          "Promise.all with this argument shape",
          call,
          "one array of promises is the supported form: Promise.all(ps) with ps: Promise<T>[]",
        );
      }
      // A UNIFORM array literal — `Promise.all([readFile(a), readFile(b)])`
      // where every entry is the SAME Promise<T> (the portless
      // generateHostCertAsync pair): the checker's tuple overload types
      // the literal as [Promise<T>, Promise<T>], but with one shared T
      // the tuple IS an array — the entries lower into a Promise<T>[]
      // and the result is Promise<T[]> (destructuring reads it exactly
      // like the tuple; the elements are the same T either way).
      if (
        ts.isArrayLiteralExpression(argNode) &&
        !argNode.elements.some(ts.isSpreadElement) &&
        argNode.elements.length > 0
      ) {
        const elems = argNode.elements.map((el) => L.lowerExpr(el));
        const first = elems[0]!.type;
        if (
          first.kind === "promise" &&
          first.inner.kind !== "jsval" &&
          elems.every((e) => e.type.kind === "promise" && typeEquals(e.type, first))
        ) {
          const entriesArr: IrExpr = { kind: "arrayLit", elems, type: arrayOf(first), loc };
          const resultT: IrType = {
            kind: "promise",
            inner: first.inner.kind === "void" ? VOID : arrayOf(first.inner),
          };
          return { kind: "intrinsic", name: "promise.all", args: [entriesArr], type: resultT, loc };
        }
        // MIXED entries where some entry is already an ISLAND value (the
        // withPlugins shape: Promise.all([loadBuiltinPlugins(),
        // loadPlugins(plugins)]) with an 'any'-typed loader): the
        // ENGINE's own Promise.all runs — island entries pass through,
        // STATIC promises cross as real engine thenables (the reverse
        // bridge, payload-domain gated), plain values marshal per the
        // boundary — and the combined result stays an island value
        // (awaiting it rides the island→static promise bridge; element
        // reads are the routed keyed ops). All-static tuples keep the
        // typed fence hint below. --dynamic only by construction: jsval
        // entries exist only there.
        // Static promises of ISLAND values (`Promise.all([Promise.resolve
        // (x), ...])` with x: any) take the same engine route: the result
        // `any[]` IS the island array (SEMANTICS.md S014's unit-H
        // amendment), so the engine builds it.
        if (elems.some((e) => e.type.kind === "jsval" || (e.type.kind === "promise" && e.type.inner.kind === "jsval"))) {
          const diagsBefore = L.diags.length;
          try {
            const marshaled = argNode.elements.map((el, i) => L.jsvalIn(elems[i]!, el));
            return {
              kind: "jsOp",
              op: "callMethod",
              name: "all",
              args: [
                { kind: "jsOp", op: "globalGet", name: "Promise", args: [], type: JSVAL, loc },
                { kind: "jsOp", op: "arrLit", args: marshaled, type: JSVAL, loc },
              ],
              type: JSVAL,
              loc,
            };
          } catch (err) {
            // An entry outside every crossing domain: drop the boundary
            // diagnostics and let the shape fence below name the fix.
            if (!(err instanceof PoisonError)) throw err;
            L.diags.splice(diagsBefore);
          }
        }
        L.noLowering(
          "Promise.all over this argument shape",
          argNode,
          "the entries must share ONE promise type — Promise.all([p, q]) lowers when p and q are the same Promise<T>",
        );
      }
      const entries = L.lowerExpr(argNode);
      // A NON-literal island argument (`Promise.all(plugins.map((p) =>
      // loadPlugin(p)))` — the loadPlugins shape, where the checker
      // spells `any[]`): the ENGINE's own Promise.all runs over the
      // marshaled array (an 'any' value passes through; an `any[]` value
      // lifts per element by reference), the result staying an island
      // value the static side awaits through the island→static bridge.
      if (
        entries.type.kind === "jsval" ||
        (entries.type.kind === "array" && entries.type.elem.kind === "jsval")
      ) {
        const diagsBefore = L.diags.length;
        try {
          const arg = L.jsvalIn(entries, argNode);
          return {
            kind: "jsOp",
            op: "callMethod",
            name: "all",
            args: [{ kind: "jsOp", op: "globalGet", name: "Promise", args: [], type: JSVAL, loc }, arg],
            type: JSVAL,
            loc,
          };
        } catch (err) {
          if (!(err instanceof PoisonError)) throw err;
          L.diags.splice(diagsBefore);
        }
      }
      if (entries.type.kind !== "array" || entries.type.elem.kind !== "promise") {
        // The heterogeneous-literal case: the checker's tuple overload
        // types the literal as a TUPLE of promises (a tuple-flagged record
        // here), or a union-of-promises element survives as the array's
        // elem — either way the fix is one shared promise type, so say
        // that.
        const tupleFields =
          entries.type.kind === "record" ? L.shapes.get(entries.type.shapeId) : undefined;
        const mixedPromises =
          (entries.type.kind === "array" &&
            entries.type.elem.kind === "union" &&
            (L.unions.get(entries.type.elem.unionId)?.arms ?? []).every(
              (a) => a.kind === "promise",
            )) ||
          (tupleFields?.tuple === true &&
            tupleFields.fields.every((f) => f.type.kind === "promise"));
        L.noLowering(
          "Promise.all over this argument shape",
          argNode,
          mixedPromises
            ? "the entries must share ONE promise type — annotate the array (const ps: Promise<T>[] = [...]) " +
              "so the result is Promise<T[]>, not a tuple"
            : "an array of promises (Promise<T>[]) is the supported form",
        );
      }
      const inner = entries.type.elem.inner;
      // Promises of ISLAND values: the checker's `Promise<any[]>` maps to a
      // promise of the island array, but the countdown combinator fills a
      // fresh STATIC array of the handles — the result keeps that static
      // spine (a fresh value nothing else holds; a slot expecting the
      // island array lifts it there, which nothing can observe).
      const resultT: IrType | null =
        inner.kind === "void"
          ? { kind: "promise", inner: VOID }
          : inner.kind === "jsval"
            ? { kind: "promise", inner: arrayOf(JSVAL) }
            : L.mapTypeOf(L.typeOf(call));
      if (
        resultT?.kind !== "promise" ||
        (inner.kind !== "void" &&
          (resultT.inner.kind !== "array" || !typeEquals(resultT.inner.elem, inner)))
      ) {
        L.noLowering(
          "Promise.all with this combined result type",
          call,
          "the entries must share ONE promise type — annotate the array (const ps: Promise<T>[] = [...]) " +
            "so the result is Promise<T[]>, not a tuple",
        );
      }
      return { kind: "intrinsic", name: "promise.all", args: [entries], type: resultT, loc };
    }
    // `Promise.allSettled(ps)` over one promise type: Promise.all's
    // countdown with the settled reactions (the emitter's
    // allSettledReactionFor), microtask-exact against Node: one reaction
    // per entry subscribed in input order, each storing a fresh
    // `{ status, value }` / `{ status, reason }` record at its index, the
    // last to settle fulfilling the result. A result the program never
    // reads (`await Promise.allSettled([...])` as a barrier) settles void,
    // so Promise<void> entries need no result record.
    if (member === "allSettled") {
      const argNode = call.arguments.length === 1 ? call.arguments[0]! : null;
      if (!argNode || ts.isSpreadElement(argNode)) {
        L.noLowering(
          "Promise.allSettled with this argument shape",
          call,
          "one array of promises is the supported form: Promise.allSettled(ps) with ps: Promise<T>[]",
        );
      }
      let entries: IrExpr;
      if (ts.isArrayLiteralExpression(argNode) && !argNode.elements.some(ts.isSpreadElement) && argNode.elements.length > 0) {
        const elems = argNode.elements.map((el) => L.lowerExpr(el));
        const first = elems[0]!.type;
        if (first.kind !== "promise" || first.inner.kind === "jsval" || !elems.every((e) => typeEquals(e.type, first))) {
          L.noLowering(
            "Promise.allSettled over this argument shape",
            argNode,
            "the entries must share ONE promise type — Promise.allSettled([p, q]) lowers when p and q are the same Promise<T>",
          );
        }
        entries = { kind: "arrayLit", elems, type: arrayOf(first), loc };
      } else {
        entries = L.lowerExpr(argNode);
      }
      if (entries.type.kind !== "array" || entries.type.elem.kind !== "promise" || entries.type.elem.inner.kind === "jsval") {
        L.noLowering(
          "Promise.allSettled over this argument shape",
          argNode,
          "an array of promises of one static type (Promise<T>[]) is the supported form",
        );
      }
      // Discarded: an expression statement, or the operand of an awaited
      // expression statement.
      let up: ts.Node = call.parent;
      while (ts.isParenthesizedExpression(up)) up = up.parent;
      if (ts.isAwaitExpression(up)) {
        up = up.parent;
        while (ts.isParenthesizedExpression(up)) up = up.parent;
      }
      if (ts.isExpressionStatement(up) || (ts.isVoidExpression(up) && ts.isExpressionStatement(up.parent))) {
        return { kind: "intrinsic", name: "promise.allSettled", args: [entries], type: { kind: "promise", inner: VOID }, loc };
      }
      const mapped = L.mapTypeOf(L.typeOf(call));
      const inner = entries.type.elem.inner;
      // A uniform array LITERAL lands on the checker's tuple overload
      // (Promise<[PromiseSettledResult<T>, ...]>): with one shared T the
      // tuple IS an array of that one element record union (the
      // Promise.all literal stance).
      let resultT = mapped;
      if (mapped?.kind === "promise" && mapped.inner.kind === "record") {
        const tupleShape = L.shapes.get(mapped.inner.shapeId);
        const f0 = tupleShape?.tuple === true ? tupleShape.fields[0]?.type : undefined;
        if (f0 !== undefined && tupleShape!.fields.every((f) => typeEquals(f.type, f0))) {
          resultT = { kind: "promise", inner: arrayOf(f0) };
        }
      }
      const elemT = resultT?.kind === "promise" && resultT.inner.kind === "array" ? resultT.inner.elem : null;
      const arms = elemT?.kind === "union" ? (L.unions.get(elemT.unionId)?.arms ?? []) : [];
      const valueOk = arms.some(
        (a) => a.kind === "record" && L.shapes.get(a.shapeId)?.fields.some((f) => f.name === "value" && typeEquals(f.type, inner)),
      );
      if (resultT?.kind !== "promise" || elemT === null || arms.length !== 2 || !valueOk) {
        L.noLowering(
          "Promise.allSettled with this result type",
          call,
          inner.kind === "void"
            ? "the results of Promise<void> entries have no representation — use it as a barrier: await Promise.allSettled(ps);"
            : "the entries must share ONE promise type — annotate the array (const ps: Promise<T>[] = [...])",
        );
      }
      return { kind: "intrinsic", name: "promise.allSettled", args: [entries], type: resultT, loc };
    }
    if (member === "any") {
      L.noLowering(
        "Promise.any",
        call,
        "await each element in a loop (Promise.all compiles over a Promise<T>[] array, " +
          "Promise.race over an array literal)",
      );
    }
    // Promise.withResolvers<T>(): the executor pieces without an
    // executor — a pending promise plus its runtime resolve/reject
    // closures in the `{ promise, resolve, reject }` record. The
    // overrides declaration shapes the record so its fields map exactly
    // (plain-value resolve, Error-pinned reject); the emitter assembles
    // the record from the newPromise machinery.
    if (member === "withResolvers") {
      if (call.arguments.length !== 0) {
        L.noLowering(`Promise.withResolvers with arguments`, call);
      }
      // The type mapper owns the record shape (its withResolvers
      // special-case — the anonymous ambient literal fails the record
      // provenance gate, so the mapper interns the shape manually).
      const resultT = L.mapTypeOf(L.typeOf(call));
      if (resultT?.kind !== "record") {
        L.noLowering(
          "Promise.withResolvers at this type",
          call,
          "the promised value's type must be representable — annotate it: Promise.withResolvers<T>()",
        );
      }
      const promiseField = L.shapes.get(resultT.shapeId)?.fields.find((f) => f.name === "promise");
      if (promiseField?.type.kind === "promise") refuseThenableValue(L, call, promiseField.type.inner);
      return { kind: "promiseWithResolvers", type: resultT, loc };
    }
    // Promise.try(f) — call f SYNCHRONOUSLY, fulfill with its plain
    // result, adopt a returned promise, and turn a synchronous throw
    // into a rejection. That is observably `(async () => f())()` —
    // tick-for-tick in Node for plain results (probed), with the
    // promise-returning form riding the async return-adoption machinery
    // (its one-tick residue is SEMANTICS.md 358) — so the lowering IS
    // that wrapper: one interned async helper per callback type. The
    // ...args form fences (close over the values instead).
    if (member === "try") {
      const fNode = call.arguments[0];
      if (call.arguments.length !== 1 || fNode === undefined || ts.isSpreadElement(fNode)) {
        L.noLowering(
          `Promise.try with ${call.arguments.length} arguments`,
          call,
          "the ...args form has no lowering — close over the values: Promise.try(() => f(a, b))",
        );
      }
      const f = L.lowerExpr(fNode);
      if (f.type.kind !== "func" || f.type.params.length !== 0) {
        L.noLowering(
          `Promise.try over a callback of type '${L.checker.typeToString(L.typeOf(fNode))}'`,
          fNode,
          "a zero-parameter function is the supported form",
        );
      }
      const resultT = L.mapTypeOf(L.typeOf(call));
      if (resultT?.kind !== "promise") {
        L.noLowering(
          "Promise.try at this type",
          call,
          "the promised value's type must be representable — annotate it: Promise.try<T>(f)",
        );
      }
      const inner = resultT.inner;
      const ret = f.type.ret;
      // The helper's return must BE the callback's result (fulfillment)
      // or its adopted settlement (promise results) — anything the
      // checker widened past that has no adapter here.
      const settled = ret.kind === "promise" ? ret.inner : ret;
      if (!typeEquals(settled, inner) && !(isUnitType(settled) && inner.kind === "void") && !(settled.kind === "void" && inner.kind === "void")) {
        L.noLowering(
          "Promise.try where the callback's result type differs from the promised type",
          call,
          "annotate both to one T: Promise.try<T>(f) with f returning T or Promise<T>",
        );
      }
      const key = `promise.try:${typeKey(f.type)}`;
      let helper = L.arrHofHelpers.get(key);
      if (!helper) {
        helper = `%promise.try.${L.arrHofHelpers.size}`;
        L.arrHofHelpers.set(key, helper);
        const fRef: IrExpr = { kind: "varRef", localId: "f.0", type: f.type, loc };
        const callF: IrExpr = { kind: "callValue", callee: fRef, args: [], type: ret, loc };
        // A promise result RESOLVES the helper's promise: adopted (board
        // #170, Lowerer.adoptPromise) through this hidden slot.
        const adoptLocal: IrLocal = { id: "%adopt.0", name: "%adopt", type: ret, mutable: false };
        const body: IrStmt[] = [];
        if (inner.kind === "void") {
          // Void settlements: evaluate (awaiting a promise result) and
          // complete — the async machinery fulfills the void promise.
          const effect: IrExpr =
            ret.kind === "promise" ? L.adoptPromise(callF, adoptLocal) : callF;
          if (ret.kind === "void") body.push({ kind: "return", value: callF, loc });
          else body.push({ kind: "exprStmt", expr: effect, loc }, { kind: "return", value: null, loc });
        } else {
          // lowerReturnValue's async rule, mirrored: a promise result is
          // adopted, a plain result returns directly.
          const value: IrExpr =
            ret.kind === "promise" ? L.adoptPromise(callF, adoptLocal) : callF;
          body.push({ kind: "return", value, loc });
        }
        const lifted: IrFunction = {
          name: helper,
          params: [{ localId: "f.0", name: "f", type: f.type }],
          returnType: inner,
          locals: [{ id: "f.0", name: "f", type: f.type, mutable: true }, ...(ret.kind === "promise" ? [adoptLocal] : [])],
          body,
          loc,
          async: true,
        };
        L.liftedFns.push(lifted);
      }
      return { kind: "call", callee: helper, args: [f], type: resultT, loc };
    }
    // Promise.resolve — the already-settled promise. Zero arguments is
    // Promise<void>; a PROMISE argument is returned as-is (the spec's
    // native-promise identity — every scriptc promise is native, so
    // Promise.resolve(p) === p exactly; a slot that holds undefined gives
    // a promise fulfilled with it); a plain representable value
    // fulfills a fresh promise immediately. Thenables (a `then`-carrying
    // object would be ADOPTED in JS, not wrapped) and promise-armed
    // unions (wrap-or-identity depends on the runtime arm) fence.
    if (member === "resolve") {
      if (call.arguments.length > 1 || call.arguments.some((a) => ts.isSpreadElement(a))) {
        L.noLowering(`Promise.resolve with ${call.arguments.length} arguments`, call);
      }
      const argNode = call.arguments[0];
      if (argNode !== undefined) {
        const argT = L.typeOf(argNode);
        const argIr = L.mapTypeOf(argT);
        if (argIr?.kind === "promise") {
          const v = L.lowerExpr(argNode);
          if (v.type.kind !== "promise") L.badType(argNode, argT);
          return { kind: "intrinsic", name: "promise.resolve", args: [v], type: v.type, loc };
        }
        if (argIr?.kind === "union" &&
            (L.unions.get(argIr.unionId)?.arms ?? []).some((a) => a.kind === "promise")) {
          L.noLowering(
            "Promise.resolve over a value that may already be a promise",
            argNode,
            "narrow first: a plain value wraps, a promise passes through identically — the union hides which",
          );
        }
        if (argIr?.kind === "record" || argIr?.kind === "object") {
          const thenSym = L.checker.getPropertyOfType(argT, "then");
          if (thenSym !== undefined) {
            L.noLowering(
              "Promise.resolve of a thenable",
              argNode,
              "JS would ADOPT the then method, not wrap the object — await the thenable's settlement explicitly",
            );
          }
        }
      }
      const resultT = L.mapTypeOf(L.typeOf(call));
      if (resultT?.kind !== "promise") {
        L.noLowering(
          "Promise.resolve at this type",
          call,
          "the promised value's type must be representable — annotate it: Promise.resolve<T>(v)",
        );
      }
      if (argNode === undefined) {
        return { kind: "intrinsic", name: "promise.resolve", args: [], type: { kind: "promise", inner: VOID }, loc };
      }
      if (resultT.inner.kind === "void") {
        // Promise.resolve(expr) at a void-promise type: the argument's
        // effects must still run — no statement slot exists here for
        // them, so only effect-free spellings could drop it honestly;
        // fence rather than model that corner.
        L.noLowering("Promise.resolve with an argument at a void-promise type", call);
      }
      if (isUnitType(resultT.inner)) {
        // A unit payload (Promise<undefined>/Promise<null>) has no
        // fulfill adapter — await it as the void promise instead.
        L.noLowering("Promise.resolve at a unit-typed promise", call);
      }
      const value = L.lowerExprExpecting(argNode, resultT.inner);
      return { kind: "intrinsic", name: "promise.resolve", args: [value], type: resultT, loc };
    }
    return null; // reject lands on lowerPromiseRejectCall / the member fence
  }
