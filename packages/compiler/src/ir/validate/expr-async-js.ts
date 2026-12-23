/* checkExpr segment: JSON, dynamic checks, async, generators, promises, JS islands. */
import {
  type IrExpr,
  type IrType,
  BOOL,
  canAdaptDynFuncTo,
  canDynCheckTo,
  canExitIslandToType,
  canMarshalIntoIsland,
  canMarshalTypedFuncIntoIsland,
  DYN,
  DYN_HANDLE_KINDS,
  islandPromisePayloadTag,
  isJsonSafeType,
  isUnitType,
  jsOpResultKind,
  JSVAL,
  keyedReadRecv,
  typeEquals,
  typeKey,
} from "../nodes.js";
import { litHolesProblem } from "../lit-holes.js";
import type { SrcLoc } from "../nodes.js";
import type { CheckCx } from "./context.js";

/** The executor of a newPromise or an asyncDelegate settling with `inner`:
 * (resolve?, reject?) => void over closures of the settled type. */
function checkExecutor(cx: CheckCx, exec: IrType, inner: IrType, what: "newPromise" | "asyncDelegate" | "voidResolve", loc: SrcLoc): void {
  const { err } = cx;
  if (exec.kind !== "func" || exec.params.length > 2) {
    err(`${what} executor must be (resolve?, reject?) => void`, loc);
    return;
  }
  if (exec.params.length === 2) {
    // The reject closure's shapes: (reason: %Error) => void, what a
    // program's executor declares, and the synthesized thenable job's
    // (reason: unknown) => void.
    const rj = exec.params[1]!;
    const reason = rj.kind === "func" && rj.ret.kind === "void" && rj.params.length === 1 ? rj.params[0]! : null;
    if (reason === null || (reason.kind !== "dyn" && reason.kind !== "jsval" && !(reason.kind === "object" && reason.className === "%Error"))) {
      err(`${what} reject param must be (%Error) => void or (unknown) => void`, loc);
    }
  }
  if (exec.params.length >= 1) {
    const rp = exec.params[0]!;
    if (rp.kind !== "func" || rp.ret.kind !== "void") {
      err(`${what} resolve must be a void-returning function`, loc);
      return;
    }
    const expectsArg = inner.kind !== "void";
    if (expectsArg && (rp.params.length !== 1 || !typeEquals(rp.params[0]!, inner))) {
      err(`${what} resolve param must be (${inner.kind}) => void`, loc);
    }
    if (!expectsArg && rp.params.length !== 0) {
      err(`${what}<void> resolve takes no argument`, loc);
    }
  }
}

/** checkExpr's JSON, dynamic checks, async/generator expressions, promises
 * and JS-island bridges (jsonStringify … jsBridgePromise). */
export function checkAsyncJsExprs(cx: CheckCx, e: IrExpr): void {
  const { fn, records, unions, undefSlots, err, expectType, checkExpr } = cx;
  switch (e.kind) {
      case "jsonStringify": {
        checkExpr(e.value);
        if (e.type.kind !== "string") {
          err(`jsonStringify must be string, got ${e.type.kind}`, e.loc);
        }
        // The value's STATIC type drives the emitted serializer — it must be
        // JSON-safe (the frontend rejects the rest with a specific message).
        // A dyn ROOT is the one non-static shape allowed: the runtime's dyn
        // walker serializes it (scr_dyn_format_j), no emitted serializer.
        if (
          e.value.type.kind !== "dyn" &&
          !isJsonSafeType(e.value.type, (id) => records.get(id), (id) => unions.get(id))
        ) {
          err(`jsonStringify of non-JSON-safe type ${e.value.type.kind}`, e.loc);
        }
        break;
      }
      case "dynCheck": {
        checkExpr(e.value);
        expectType(e.value, DYN, "dynCheck operand");
        // The target drives the emitted validator/builder: non-dyn,
        // non-void, JSON-representable (closures/class instances can never
        // be found inside a JSON dyn — the frontend rejects those casts).
        // Bare undefined-armed unions of JSON-safe arms are additionally
        // valid: the checked-dynamic tree holds a first-class undefined value (overflow
        // reads), which matches exactly the undefined arm.
        const jsonOk = (t: IrType): boolean =>
          isJsonSafeType(t, (id) => records.get(id), (id) => unions.get(id));
        const undefArmedOk =
          e.type.kind === "union" &&
          (unions.get(e.type.unionId)?.arms.every((a) => a.kind === "undefinedT" || jsonOk(a)) ??
            false);
        // bytes<u8> targets extract the checked-dynamic tree's bytes kind (a copy).
        // (On the WasmGC lanes every typed-array kind, by reference.)
        const bytesOk = e.type.kind === "bytes" && (e.type.elem === "u8" || undefSlots);
        // The %Error root extracts the checked-dynamic tree's error encoding (the "%error"
        // marker object caughtToDyn builds) as a fresh runtime error.
        const errorOk = e.type.kind === "object" && e.type.className === "%Error";
        // ADAPTABLE function targets unwrap or wrap the checked-dynamic tree's function
        // kind (the checked-dynamic function boundary, nodes.ts).
        const funcOk =
          e.type.kind === "func" &&
          canAdaptDynFuncTo(e.type, (id) => records.get(id), (id) => unions.get(id), undefSlots);
        // Runtime HANDLE targets unwrap the checked-dynamic tree's handle kind by tag (a
        // retained reference, no copy — DYN_HANDLE_KINDS).
        const handleOk = DYN_HANDLE_KINDS.has(e.type.kind);
        // The WasmGC lanes box a symbol by reference (DK.SYMBOL, dynFrom's
        // wasmSymbol arm): the extractor answers the same symbol.
        const symbolOk = undefSlots && e.type.kind === "symbol";
        // Data with `unknown` leaves (canDynCheckTo's records/tuples/arrays
        // holding dyn): the leaves pass through as dynamic values.
        const dynLeafOk = (e.type.kind === "record" || e.type.kind === "array" || e.type.kind === "union") &&
          canDynCheckTo(e.type, (id) => records.get(id), (id) => unions.get(id), undefSlots);
        if (!jsonOk(e.type) && !undefArmedOk && !bytesOk && !errorOk && !funcOk && !handleOk && !symbolOk && !dynLeafOk) {
          err(`dynCheck against non-JSON-representable type ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "awaitExpr": {
        checkExpr(e.value);
        if (e.value.type.kind !== "promise") {
          err(`await of non-promise ${e.value.type.kind}`, e.loc);
        } else if (!typeEquals(e.type, e.value.type.inner)) {
          err(`await type ${e.type.kind} != promise inner ${e.value.type.inner.kind}`, e.loc);
        }
        if (!fn.async) err("await outside an async function", e.loc);
        break;
      }
      case "yieldExpr": {
        if (fn.generator === undefined) {
          err("yield outside a generator function", e.loc);
          break;
        }
        if (e.value === null) {
          err("yieldExpr with no operand (the frontend fills undefined)", e.loc);
          break;
        }
        checkExpr(e.value);
        if (!typeEquals(e.value.type, fn.generator.yieldT)) {
          err(`yield operand ${typeKey(e.value.type)} != yield channel ${typeKey(fn.generator.yieldT)}`, e.loc);
        }
        // The undefined next-channel has no C value form: such yields are
        // void-typed (statement position only — the frontend fences reads).
        if (fn.generator.nextT.kind === "undefinedT") {
          if (e.type.kind !== "void") err("yield result must be void on an undefined next-channel", e.loc);
        } else if (!typeEquals(e.type, fn.generator.nextT)) {
          err(`yield result ${typeKey(e.type)} != next channel ${typeKey(fn.generator.nextT)}`, e.loc);
        }
        break;
      }
      case "genResume": {
        checkExpr(e.gen);
        if (e.gen.type.kind !== "generator") {
          err(`genResume on ${e.gen.type.kind}`, e.loc);
          break;
        }
        const genT = e.gen.type;
        if (e.arg !== null) checkExpr(e.arg);
        if (e.mode === "next") {
          if (e.arg === null) {
            if (genT.nextT.kind !== "undefinedT" && genT.nextT.kind !== "dyn") {
              err(`valueless next() on a ${typeKey(genT.nextT)} next-channel`, e.loc);
            }
          } else if (!typeEquals(e.arg.type, genT.nextT)) {
            err(`next argument ${typeKey(e.arg.type)} != next channel ${typeKey(genT.nextT)}`, e.loc);
          }
        } else if (e.mode === "return") {
          if (e.arg !== null && !typeEquals(e.arg.type, genT.retT)) {
            err(`return argument ${typeKey(e.arg.type)} != return channel ${typeKey(genT.retT)}`, e.loc);
          }
        } else {
          // throw: any throwable payload (the throw statement's rule).
          if (e.arg === null) {
            err("genResume throw with no payload", e.loc);
          } else if (e.arg.type.kind === "void" || e.arg.type.kind === "caught") {
            err(`genResume throw of a ${e.arg.type.kind} value`, e.loc);
          }
        }
        // The result is the IteratorResult record { done: bool, value: V }
        // with V dyn (the any/unknown channel) or an undefined-armed union.
        if (e.type.kind !== "record") {
          err(`genResume result is ${e.type.kind}, not a record`, e.loc);
          break;
        }
        const rec = records.get(e.type.shapeId);
        const doneF = rec?.fields.find((f) => f.name === "done");
        const valueF = rec?.fields.find((f) => f.name === "value");
        if (!rec || rec.fields.length !== 2 || doneF?.type.kind !== "bool" || valueF === undefined) {
          err(`genResume result record ${e.type.shapeId} is not { done: bool, value: V }`, e.loc);
          break;
        }
        if (valueF.type.kind === "dyn") break;
        const vdef = valueF.type.kind === "union" ? unions.get(valueF.type.unionId) : undefined;
        if (!vdef || !vdef.arms.some((a) => a.kind === "undefinedT")) {
          err(`genResume value slot ${typeKey(valueF.type)} is neither dyn nor an undefined-armed union`, e.loc);
        }
        break;
      }
      case "awaitUnionExpr": {
        checkExpr(e.value);
        const def = e.value.type.kind === "union" ? unions.get(e.value.type.unionId) : undefined;
        const promiseArm = def?.arms[e.promiseTag];
        if (!def) {
          err(`awaitUnion of non-union ${e.value.type.kind}`, e.loc);
        } else if (promiseArm?.kind !== "promise") {
          err(`awaitUnion arm ${e.promiseTag} is not a promise`, e.loc);
        } else if (!def.arms.every((a, i) => i === e.promiseTag || isUnitType(a))) {
          err("awaitUnion union has non-unit arms beside the promise", e.loc);
        } else if (e.type.kind === "void") {
          if (promiseArm.inner.kind !== "void") {
            err("awaitUnion void result over a value-carrying promise", e.loc);
          }
        } else if (e.type.kind !== "union") {
          err(`awaitUnion result is ${e.type.kind}, not void or a union`, e.loc);
        } else {
          const res = unions.get(e.type.unionId);
          const covered =
            res &&
            res.arms.some((a) => typeEquals(a, promiseArm.inner)) &&
            def.arms.every(
              (a, i) => i === e.promiseTag || res.arms.some((b) => typeEquals(a, b)),
            );
          if (!covered) err("awaitUnion result union misses an arm", e.loc);
        }
        if (!fn.async) err("await outside an async function", e.loc);
        break;
      }
      case "newPromise":
        checkExpr(e.executor);
        if (e.type.kind !== "promise") {
          err("newPromise must have promise type", e.loc);
          break;
        }
        checkExecutor(cx, e.executor.type, e.type.inner, e.kind, e.loc);
        break;
      case "asyncDelegate":
        checkExpr(e.executor);
        checkExecutor(cx, e.executor.type, e.type, e.kind, e.loc);
        break;
      case "voidResolve": {
        checkExpr(e.fn);
        if (e.fn.type.kind !== "func" || e.fn.type.params.length !== 0 || e.fn.type.ret.kind !== "void") err(`voidResolve of a ${e.fn.type.kind}, not a () => void`, e.loc);
        const type = e.op === "is" ? "bool" : e.op === "promise" ? "promise" : "void";
        if (e.type.kind !== type) err(`voidResolve ${e.op} of type ${e.type.kind}`, e.loc);
        if ((e.op === "with") !== (e.executor !== undefined)) err(`voidResolve ${e.op}: only \`with\` has an executor`, e.loc);
        if (e.executor === undefined) break;
        checkExpr(e.executor);
        checkExecutor(cx, e.executor.type, e.type, e.kind, e.loc);
        break;
      }
      case "promiseWithResolvers": {
        // The record shape: promise: Promise<T>, resolve: (T) => void
        // (() => void when T is void), reject: (%Error) => void.
        if (e.type.kind !== "record") {
          err("promiseWithResolvers must have record type", e.loc);
          break;
        }
        const shape = records.get(e.type.shapeId);
        const fields = new Map(shape?.fields.map((f) => [f.name, f.type]) ?? []);
        const prom = fields.get("promise");
        const resolve = fields.get("resolve");
        const reject = fields.get("reject");
        if (!shape || shape.fields.length !== 3 || !prom || !resolve || !reject) {
          err("promiseWithResolvers record must be { promise, resolve, reject }", e.loc);
          break;
        }
        if (prom.kind !== "promise") {
          err("promiseWithResolvers promise field must be a promise", e.loc);
          break;
        }
        const inner = prom.inner;
        if (resolve.kind !== "func" || resolve.ret.kind !== "void") {
          err("promiseWithResolvers resolve must be a void-returning function", e.loc);
        } else if (inner.kind === "void" ? resolve.params.length !== 0
                 : resolve.params.length !== 1 || !typeEquals(resolve.params[0]!, inner)) {
          err(`promiseWithResolvers resolve param must match the promise's inner type`, e.loc);
        }
        if (
          reject.kind !== "func" ||
          reject.ret.kind !== "void" ||
          reject.params.length !== 1 ||
          reject.params[0]!.kind !== "object" ||
          reject.params[0]!.className !== "%Error"
        ) {
          err("promiseWithResolvers reject must be (%Error) => void", e.loc);
        }
        break;
      }
      case "jsMarshal": {
        checkExpr(e.value);
        if (e.type.kind !== "jsval") err(`jsMarshal must be jsval, got ${e.type.kind}`, e.loc);
        const src = e.value.type;
        // Unit H (SEMANTICS.md S115): a typed composite crosses as a VIEW
        // (jsView), never a marshal copy.
        if (
          src.kind === "array" || src.kind === "record" ||
          (src.kind === "union" && (unions.get(src.unionId)?.arms ?? []).some((a) => a.kind === "array" || a.kind === "record"))
        ) {
          err(`jsMarshal of a typed composite (${src.kind}) — it must cross as a view`, e.loc);
        }
        // The marshal direction admits qualifying closures (host-function
        // wrapping) on top of the JSON-safe set; jsExit does not. Typed
        // closures (per-param call-time conversion through the exit
        // machinery) are the wider func shape.
        // Typed arrays and URLs marshal IN (an engine typed-array copy /
        // an engine URL built from the components) without ever joining
        // the round-trip (JSON) set — the frontend's union lift narrows
        // union arms before marshaling, so bare bytes/url operands are
        // exactly what it produces.
        if (
          src.kind !== "bytes" &&
          src.kind !== "url" &&
          // A RegExp shares in by reference (the WasmGC lanes' island
          // RegExp box of the same value; jsvalLiftExpr emits it only
          // there — the engine lanes rebuild one instead).
          src.kind !== "regex" &&
          src.kind !== "dyn" && // dyn values deep-copy in (data kinds; the runtime throws on boxes)
          // A STATIC promise crosses as a real engine thenable when its
          // fulfillment is in the reverse bridge's payload domain
          // (scr_jsval_from_promise — the async-callback return bridge).
          !(src.kind === "promise" && islandPromisePayloadTag(src.inner) !== null) &&
          !canMarshalIntoIsland(src, (id) => records.get(id), (id) => unions.get(id)) &&
          !canMarshalTypedFuncIntoIsland(src, (id) => records.get(id), (id) => unions.get(id))
        ) {
          err(`jsMarshal of unmarshalable type ${src.kind}`, e.loc);
        }
        break;
      }
      case "jsOp": {
        for (const a of e.args) checkExpr(a);
        if (e.type.kind !== jsOpResultKind(e.op)) {
          err(`jsOp ${e.op} must be ${jsOpResultKind(e.op)}, got ${e.type.kind}`, e.loc);
        }
        const named =
          e.op === "getProp" || e.op === "setProp" || e.op === "callMethod" || e.op === "optCallMethod" || e.op === "globalGet" ||
          e.op === "callSpread"; // the spread expression's source spelling (V8's nullish text spells it)
        if (named !== (e.name !== undefined)) {
          err(`jsOp ${e.op} ${named ? "requires" : "forbids"} a name`, e.loc);
        }
        if (e.spelling !== undefined && e.op !== "callMethod" && e.op !== "callFn" && e.op !== "construct" && !(e.op === "callSpread" && e.args.length === 3)) {
          err(`jsOp ${e.op} forbids a callee spelling (callMethod, callFn, construct and callSpread's function form only)`, e.loc);
        }
        if (e.viewResult !== undefined && e.op !== "callMethod" && e.op !== "callFn") {
          err(`jsOp ${e.op} forbids viewResult (callMethod and callFn only)`, e.loc);
        }
        const jsHoles = e.op === "arrLit" ? litHolesProblem(e.holes, e.args.length, undefSlots) : e.holes === undefined ? null : "holes outside arrLit";
        if (jsHoles !== null) err(`jsOp ${e.op}: ${jsHoles}`, e.loc);
        if (e.recvThis !== undefined) {
          const callee = e.args[0];
          if (e.op !== "callFn" || callee === undefined || keyedReadRecv(callee) === null) {
            err(`jsOp ${e.op} recvThis requires callFn over a keyed-read callee`, e.loc);
          }
        }
        const arity: Record<string, number | null> = {
          add: 2, sub: 2, mul: 2, div: 2, mod: 2, pow: 2,
          lt: 2, le: 2, gt: 2, ge: 2, eq: 2, neq: 2, instanceOf: 2,
          neg: 1, plus: 1, truthy: 1, not: 1, typeof: 1, toStr: 1,
          getProp: 1, setProp: 2, getIdx: 2, setIdx: 3, globalGet: 0,
          undefLit: 0, nullLit: 0, iterNew: 1, defineGetter: 3, objSpread: 2,
          callSpread: null, // callee + pre array + spread source, or the METHOD form: receiver + pre + spread + method name + callee spelling (checked below)
          callMethod: null, optCallMethod: null, callFn: null, construct: null, // receiver/callee + any number of args
          objLit: null, arrLit: null, tplStrings: null, // variable length (objLit: key/value pairs; tplStrings: n cooked + n raw)
        };
        const want = arity[e.op];
        if (want !== null && want !== undefined && e.args.length !== want) {
          err(`jsOp ${e.op} takes ${want} arg(s), got ${e.args.length}`, e.loc);
        }
        if (want === null && e.op !== "objLit" && e.op !== "arrLit" && e.op !== "tplStrings" && e.args.length < 1) {
          err(`jsOp ${e.op} needs a receiver/callee arg`, e.loc);
        }
        if (e.op === "callSpread" && e.args.length !== 3 && e.args.length !== 5) {
          err(`jsOp callSpread takes 3 args (or 5, the method form), got ${e.args.length}`, e.loc);
        }
        if (e.op === "callSpread" && e.args.length === 5) {
          for (const a of e.args.slice(3)) {
            if (a.kind !== "jsMarshal" || a.value.kind !== "strLit") err("jsOp callSpread's method name and callee spelling must be marshaled string literals", e.loc);
          }
        }
        if (e.op === "objLit" && e.args.length % 2 !== 0) {
          err("jsOp objLit takes key/value pairs", e.loc);
        }
        if (e.op === "tplStrings" && e.args.length % 2 !== 0) {
          err("jsOp tplStrings takes n cooked + n raw strings", e.loc);
        }
        for (const a of e.args) {
          if (a.type.kind !== "jsval") err(`jsOp ${e.op} arg must be jsval, got ${a.type.kind}`, e.loc);
        }
        break;
      }
      case "jsExit": {
        checkExpr(e.value);
        expectType(e.value, JSVAL, "jsExit operand");
        if (!canExitIslandToType(e.type, (id) => records.get(id), (id) => unions.get(id))) {
          err(`jsExit to non-extractable type ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "jsView": {
        checkExpr(e.value);
        // An opaque view (a thrown value with no dynamic form, GH #683)
        // holds any reference.
        if (e.opaque !== true && e.value.type.kind !== "array" && e.value.type.kind !== "record" && !(e.record && e.value.type.kind === "object")) {
          err(`jsView of a ${e.value.type.kind} (arrays, tuples, records and class instances only)`, e.loc);
        }
        if (e.opaque === true && !e.record) err("an opaque jsView is a record view", e.loc);
        if (e.identity !== undefined && e.opaque !== true) err("only an opaque jsView has an unknown identity", e.loc);
        if (e.number !== undefined) {
          const fn = cx.functions.get(e.number);
          if (e.opaque !== true) err("only an opaque jsView names a function for its number", e.loc);
          if (fn === undefined) err(`jsView number of unknown function "${e.number}"`, e.loc);
          else if (fn.params.length !== 1 || !typeEquals(fn.params[0]!.type, e.value.type) || fn.returnType.kind !== "f64") err(`jsView number "${e.number}" is not (value) => f64`, e.loc);
        }
        expectType(e, JSVAL, "jsView result");
        // A class instance's record view adds a fourth: has(k), its
        // prototype's members (class-views.ts); so does an opaque view, and
        // a record standing for a built-in object with prototype methods
        // (matchAll's iterator, frontend regex/match-iterator.ts).
        const recordFns = e.value.type.kind === "object" || e.opaque === true ? 4 : 3;
        const ok = e.record ? e.fns.length === recordFns || (e.value.type.kind === "record" && e.fns.length === 4) : e.fns.length === 4;
        if (!ok) err("jsView takes 4 array / 3 or 4 record (4: with has(k)) / 4 class-instance / 4 opaque functions", e.loc);
        for (const f of e.fns) {
          checkExpr(f);
          expectType(f, JSVAL, "jsView function");
        }
        // The integrity accessor integ(q, k) (integrity-views.ts).
        if (e.integ !== undefined) {
          checkExpr(e.integ);
          expectType(e.integ, JSVAL, "jsView integrity accessor");
        }
        // A prototype literal's record view: its inherited keys inh()
        // (proto-literal/views.ts, SEMANTICS.md S161).
        if (e.inherited !== undefined) {
          if (!e.record) err("jsView inherited keys on a view that is not a record view", e.loc);
          checkExpr(e.inherited);
          expectType(e.inherited, JSVAL, "jsView inherited keys accessor");
        }
        break;
      }
      case "jsFits": {
        checkExpr(e.value);
        expectType(e.value, JSVAL, "jsFits operand");
        expectType(e, BOOL, "jsFits result");
        if (!canExitIslandToType(e.target, (id) => records.get(id), (id) => unions.get(id))) {
          err(`jsFits to non-extractable type ${e.target.kind}`, e.loc);
        }
        break;
      }
      case "jsUnview": {
        checkExpr(e.value);
        expectType(e.value, JSVAL, "jsUnview operand");
        if (e.classTest === true ? e.type.kind !== "object" : e.type.kind !== "array" && e.type.kind !== "record" && !(e.type.kind === "promise" && e.type.inner.kind === "void")) err(`jsUnview to a ${e.type.kind}`, e.loc);
        break;
      }
      case "jsHoldsPromise": {
        checkExpr(e.value);
        expectType(e.value, JSVAL, "jsHoldsPromise operand");
        expectType(e, BOOL, "jsHoldsPromise result");
        break;
      }
      case "jsViewOfClass": {
        checkExpr(e.value);
        expectType(e.value, JSVAL, "jsViewOfClass operand");
        expectType(e, BOOL, "jsViewOfClass result");
        break;
      }
      case "jsBridgePromise": {
        checkExpr(e.value);
        expectType(e.value, JSVAL, "jsBridgePromise operand");
        // The settled engine value crosses as a HANDLE (or not at all) —
        // plus the ONE converting payload: an `any[]`-declared
        // fulfillment exits Array.isArray-gated by reference AT THE
        // SETTLE (SCR_ISLP_JSVAL_ARR); every other typed use exits later.
        if (
          e.type.kind !== "promise" ||
          (e.type.inner.kind !== "jsval" &&
            e.type.inner.kind !== "void" &&
            !(e.type.inner.kind === "array" && e.type.inner.elem.kind === "jsval"))
        ) {
          err("jsBridgePromise must be a promise of jsval, void, or jsval-element array", e.loc);
        }
        break;
      }
  }
}
