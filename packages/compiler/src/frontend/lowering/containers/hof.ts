/* Array higher-order calls: adapting the callback (arity, variadic and
 * composite uses), and the map/filter/forEach helper functions. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { noteDropped } from "../thenables/dropped-arguments.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrFunction,
  IrLocal,
  IrParam,
  IrStmt,
  IrType,
  JSVAL,
  SrcLoc,
  VOID,
  arrayOf,
  funcOf,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { undefFnArgGuard, lowerMemberRecv } from "../exprs/undef-guards.js";
import { locOf } from "../../program.js";
import { carriesFields } from "../calls/filter-narrow.js";
import { castsParam, paramWrittenInBody } from "../calls/implicit-instances.js";
import { typeKey } from "../../../ir/nodes.js";
import { dynUndefinedExpr, isPrimitiveArgType } from "../binding-types.js";
import { presentAt } from "./loop-builders.js";
import { restPackAdapter } from "../rest-pack-adapter.js";

/** A VARIADIC JS callback (`function () { ... arguments ... }`, `(...a)
   * => ...` — the dyn-rest func ABI) handed to a builtin that calls it with
   * exactly `params`: it takes that FULL arity through the rest adapter
   * (funcCoerceAdapter → restFuncAdapter), so `arguments` / the rest array
   * holds every argument Node passes — never the declared-prefix arity,
   * which would leave it empty, nor a rest-typed value in a fixed-arity
   * helper slot (the SC9001 this replaced; GH #22). Any other value passes
   * through untouched. */
  export function adaptVariadicCallback(L: Lowerer, argNode: ts.Node, fnArg: IrExpr, params: IrType[]): IrExpr {
    if (fnArg.type.kind !== "func" || fnArg.type.rest !== true) return fnArg;
    const fullT: IrType & { kind: "func" } = { kind: "func", params, ret: fnArg.type.ret };
    // A TYPED rest (GH #725) packs the builtin's arguments into its own
    // rest array by reference (restPackAdapter) — no dynamic crossing, so
    // no copy to vet; arguments its elements cannot take refuse by name.
    if (fnArg.type.restAbi === "array") {
      const packed = restPackAdapter(L, fnArg.type, fullT, locOf(argNode), true);
      if (packed === null) {
        L.unsupported(
          "SC1090",
          argNode,
          "callbacks with a typed rest parameter whose elements cannot take every argument the builtin passes",
        );
      }
      return { kind: "call", callee: packed, args: [fnArg], type: fullT, loc: locOf(argNode) };
    }
    // A composite argument (the element object, the array itself) reaches
    // the callback as a COPY (S014), where Node hands over the object: a
    // write, a method call, an identity test or any onward flow would
    // observe the copy. Admitted only when the callback's body provably
    // reads the copied positions not at all — `arguments.length`, and
    // `arguments[k]` / `rest[k]` at scalar positions; anything else
    // refuses by name (GH #22).
    const bad = variadicCompositeUse(L, argNode, params);
    if (bad !== null) {
      L.unsupported(
        "SC1090",
        bad,
        "a variadic callback (a rest parameter or 'arguments') using an object or array argument (it would be a copy here, where Node passes the object itself — declare the parameter instead)",
      );
    }
    const name = L.restFuncAdapter(fnArg.type as IrType & { kind: "func" }, fullT, locOf(argNode));
    const adapted: IrExpr = name
      ? { kind: "call", callee: name, args: [fnArg], type: fullT, loc: locOf(argNode) }
      : fnArg;
    if (adapted.type.kind !== "func" || adapted.type.rest === true) {
      L.unsupported(
        "SC1090",
        argNode,
        "variadic callbacks (a rest parameter or 'arguments') whose arguments or result cannot cross into dynamically-typed code",
      );
    }
    return adapted;
  }

/** The first use in a variadic callback's body that could observe a
   * COMPOSITE argument's copy, or null when none can (adaptVariadicCallback).
   * Every position `params` marks composite must stay unread: a declared
   * leading parameter at such a position, or any use of the rest array /
   * `arguments` other than `.length` and a literal-index read of a scalar
   * position, is a use. A callback whose body is not in view (anything but
   * a function expression, an arrow or a function declaration's name)
   * counts as using everything. */
  function variadicCompositeUse(L: Lowerer, argNode: ts.Node, params: IrType[]): ts.Node | null {
    const composite = params.map((t) => !isPrimitiveArgType(L, t));
    if (!composite.some((c) => c)) return null;
    let fn: ts.Node | undefined = argNode;
    while (fn !== undefined && ts.isParenthesizedExpression(fn)) fn = fn.expression;
    if (fn !== undefined && ts.isIdentifier(fn)) {
      const sym = L.checker.getSymbolAtLocation(fn);
      fn = sym ? L.checker.valueDeclarationOf(sym) : undefined;
    }
    if (fn === undefined || !(ts.isFunctionExpression(fn) || ts.isArrowFunction(fn) || ts.isFunctionDeclaration(fn)) || fn.body === undefined) {
      return argNode;
    }
    const f = fn;
    const params0 = f.parameters;
    const restParam = params0.length > 0 && params0[params0.length - 1]!.dotDotDotToken ? params0[params0.length - 1]! : undefined;
    const offset = restParam ? params0.length - 1 : 0;
    for (let i = 0; i < offset; i++) {
      if (composite[i]) return params0[i]!;
    }
    const restSym = restParam && ts.isIdentifier(restParam.name) ? L.checker.getSymbolAtLocation(restParam.name) : undefined;
    if (restParam && !restSym) return restParam;
    let bad: ts.Node | null = null;
    const okUse = (ref: ts.Node): boolean => {
      const p = ref.parent;
      if (p === undefined) return false;
      const isTarget = (n: ts.Node): boolean => {
        const q = n.parent;
        return q !== undefined && (
          (ts.isBinaryExpression(q) && q.left === n && q.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && q.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
          ts.isPrefixUnaryExpression(q) && (q.operator === ts.SyntaxKind.PlusPlusToken || q.operator === ts.SyntaxKind.MinusMinusToken) ||
          ts.isPostfixUnaryExpression(q) || ts.isDeleteExpression(q));
      };
      if (ts.isPropertyAccessExpression(p) && p.expression === ref) return p.name.text === "length" && !isTarget(p);
      if (ts.isElementAccessExpression(p) && p.expression === ref && ts.isNumericLiteral(p.argumentExpression)) {
        const k = offset + Number(p.argumentExpression.text);
        return !isTarget(p) && (k >= composite.length || !composite[k]!);
      }
      return false;
    };
    ts.walkPreorder(f.body!, (n) => {
      if (bad !== null) return "stop";
      if (restSym === undefined && n !== f && (ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isAccessor(n) || ts.isConstructorDeclaration(n))) {
        return "skip"; // their own `arguments`
      }
      if (ts.isIdentifier(n)) {
        const hit = restSym !== undefined
          ? n.text === restSym.name && L.checker.getSymbolAtLocation(n) === restSym
          : n.text === "arguments" && !(ts.isPropertyAccessExpression(n.parent) && n.parent.name === n);
        if (hit && !okUse(n)) bad = n;
      }
      return undefined;
    });
    return bad;
  }

/** The builtins whose desugared loop cannot hand a callback EVERY argument
   * Node passes (Map/Set forEach pass (value, key) but not the collection
   * itself): a variadic callback there would see a short `arguments`, so
   * it refuses by name instead (GH #22). */
  export function refuseVariadicCallback(L: Lowerer, argNode: ts.Node, fnArg: IrExpr, what: string): void {
    if (fnArg.type.kind === "func" && fnArg.type.rest === true) {
      L.unsupported(
        "SC1090",
        argNode,
        `variadic callbacks (a rest parameter or 'arguments') passed to ${what} (the collection argument Node passes third is not modeled)`,
      );
    }
  }

/** Lowers and validates a HOF callback argument. The lib declares optional
   * trailing (index, array) parameters after `lead` (the element for the
   * map family, accumulator + element for reduce); a callback may declare
   * any PREFIX of [...lead, index, array] — ordinary TS — and the desugared
   * loop passes exactly what it declares (JS passes everything; a callback
   * only sees the parameters it names). Returns the lowered callback and
   * its declared arity. */
  export function hofCallbackArg(L: Lowerer, argNode: ts.Expression, lead: IrType[], arrT: IrType, guard = true):
    { fnArg: IrExpr & { type: IrType & { kind: "func" } }; arity: number } {
    // A DYN-receiver HOF's callback (`parsed.flatMap((value) => ...)`):
    // the contextual signature types the unannotated param `any` (the
    // receiver is checker-`any[]`), while the VALUE each call receives is
    // the dyn element `unknown` code sees — narrow the param declaration
    // to `unknown` so it lowers as the dyn it carries (typeof tests and
    // validated extractions ride as usual) instead of fencing on `any`.
    const overridden: ts.Node[] = [];
    if (lead[0]?.kind === "dyn" && (ts.isArrowFunction(argNode) || ts.isFunctionExpression(argNode))) {
      for (const p of argNode.parameters) {
        if (!ts.isIdentifier(p.name) || p.type || p.initializer || p.dotDotDotToken) continue;
        const t = L.checker.getTypeAtLocation(p.name);
        if ((t.flags & ts.TypeFlags.Any) !== 0 && !L.chainNarrowedType.has(p.name)) {
          L.chainNarrowedType.set(p.name, L.checker.getUnknownType());
          overridden.push(p.name);
        }
      }
    }
    // A JSVAL-element receiver behind an EVOLVED contextual type (the
    // evolving-`any` array under --dynamic — lowerArrayMethodCall adopted
    // the value's handle element while tsc's evolving analysis types the
    // callback's params by the pushed elements): the lead params BIND the
    // handles the loop passes, whatever the contextual type spelled —
    // paramShape's island-handle early-out, the then-handler rule.
    // The one-world lanes: a dyn-receiver HOF hands the dyn element to a
    // parameter whose checker type (`unknown`, or `any` narrowed to it
    // above) maps to the island type — the same value; the parameter binds
    // it as dyn, so the body reads it through the checked-dynamic arms.
    if (L.sharedDynamic && (ts.isArrowFunction(argNode) || ts.isFunctionExpression(argNode))) {
      argNode.parameters.forEach((p, i) => {
        if (i >= lead.length || lead[i]!.kind !== "dyn") return;
        // An unannotated ARRAY pattern over the dynamic element (`([, value])
        // =>` on `Object.entries` of a dynamic record) binds the element
        // as the dynamic value and destructures it at run time.
        if (ts.isArrayBindingPattern(p.name) && !p.type && !p.initializer && !p.dotDotDotToken && !p.questionToken) {
          L.dynParamOverrides.add(p);
          return;
        }
        if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken) return;
        const declared = L.chainNarrowedType.get(p.name) ?? L.checker.getTypeAtLocation(p.name);
        if (L.mapTypeOf(declared)?.kind === "jsval") L.dynParamOverrides.add(p);
      });
    }
    if (ts.isArrowFunction(argNode) || ts.isFunctionExpression(argNode)) {
      argNode.parameters.forEach((p, i) => {
        if (i >= lead.length || lead[i]!.kind !== "jsval") return;
        if (!ts.isIdentifier(p.name) || p.type || p.initializer || p.dotDotDotToken) return;
        L.jsvalParamOverrides.add(p);
      });
    }
    // S125 (a): inside a per-call-site instance whose array-of-record
    // parameter is bound to the caller's wider elements (paperclip's
    // summarizePlanCounts), an unannotated callback's element parameter is
    // the caller's element too — bound like the instance's own parameter.
    if (L.implicitParamTypes !== null && lead[0]?.kind === "record" && (ts.isArrowFunction(argNode) || ts.isFunctionExpression(argNode)) &&
        ts.isCallExpression(argNode.parent) && ts.isPropertyAccessExpression(argNode.parent.expression)) {
      const p = argNode.parameters[0];
      const recvT = L.typeOf(argNode.parent.expression.expression);
      const elemT = L.checker.isArrayType(recvT) ? L.checker.getTypeArguments(recvT as ts.TypeReference)[0] : undefined;
      const psym = p !== undefined && ts.isIdentifier(p.name) ? L.checker.getSymbolAtLocation(p.name) : undefined;
      if (p !== undefined && elemT !== undefined && psym !== undefined && ts.isIdentifier(p.name) && !p.type && !p.initializer && !p.dotDotDotToken &&
          !L.implicitParamTypes.has(psym) && !paramWrittenInBody(L, argNode.body, psym, p.name.text) && !castsParam(L, argNode.body, psym, p.name.text)) {
        const declared = L.mapTypeOf(L.checker.getTypeAtLocation(p.name));
        if (declared?.kind === "record" && !typeEquals(declared, lead[0]) && carriesFields(L, lead[0], declared.shapeId)) {
          L.implicitParamTypes.set(psym, elemT);
          L.widthBoundParams.add(psym);
        }
      }
    }
    let fnArg: IrExpr;
    try {
      fnArg = L.lowerExpr(argNode);
    } finally {
      for (const n of overridden) L.chainNarrowedType.delete(n);
    }
    const full = [...lead, F64, arrT];
    // GH #104 (SEMANTICS.md S119): a function slot holding undefined is
    // V8's IsCallable failure, before any element is visited.
    if (guard) fnArg = undefFnArgGuard(L, fnArg, locOf(argNode));
    // A VARIADIC JS callback: Node passes it every argument — element,
    // index, array (the accumulator first for reduce).
    fnArg = adaptVariadicCallback(L, argNode, fnArg, full);
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > full.length ||
      !fnArg.type.params.every((p, i) => typeEquals(p, full[i]!))
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    return {
      fnArg: fnArg as IrExpr & { type: IrType & { kind: "func" } },
      arity: fnArg.type.params.length,
    };
  }

/** `a.map(fn)` / `a.filter(fn)` / `a.forEach(fn)` desugar to a direct
   * call of a synthetic module function — one per method + element/result
   * type + callback-arity combination, interned — whose body is a plain
   * loop over EXISTING IR nodes (varDecl/for/arrayGet/callValue/push/
   * return). No new IR kinds, no backend or runtime involvement. JS
   * semantics: the length is read ONCE up front (Array.prototype.map/
   * filter/forEach cache it — elements appended by the callback are not
   * visited), elements are read fresh each iteration, callbacks run
   * left-to-right and receive whatever prefix of (element, index, array)
   * they declare. */
  export function lowerArrayHofCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,
    method: "map" | "filter" | "forEach",
    elem: IrType,): IrExpr {
    const loc = locOf(call);
    const receiver = lowerMemberRecv(L, access);
    const argNode = call.arguments[0];
    if (!argNode) L.unsupported("SC1090", call, "this call form"); // tsc-guarded
    const { fnArg, arity } = hofCallbackArg(L, argNode, [elem], arrayOf(elem));
    const fnRet = fnArg.type.ret;
    if (method === "map" && (fnRet.kind === "void" || fnRet.kind === "func")) {
      // The result array U[] is unrepresentable here (no void elements;
      // the map helper's closure-returning form has no fixture-backed
      // story yet).
      L.badType(call, L.typeOf(call));
    }
    if (
      method === "map" &&
      (((fnRet.kind === "map" || fnRet.kind === "set") && L.typeCtx.listOfCollections?.() !== true) || fnRet.kind === "url" ||
        fnRet.kind === "searchParams" || fnRet.kind === "generator" || fnRet.kind === "caught" ||
        fnRet.kind === "stats" || fnRet.kind === "spawnRes" || fnRet.kind === "netSocket" ||
        fnRet.kind === "dgramSocket" || fnRet.kind === "testCtx" || fnRet.kind === "httpReq" ||
        fnRet.kind === "httpRes" || fnRet.kind === "httpClientReq" || fnRet.kind === "secureCtx" ||
        fnRet.kind === "fsWatcher" || fnRet.kind === "fileHandle" || fnRet.kind === "childStream" || fnRet.kind === "procStream" ||
        isUnitType(fnRet))
    ) {
      // The result would be an array of an element kind ScrArr has no
      // home for (mapTypeOf's own array exclusions) — the callback return
      // type bypasses that gate, so it is enforced here: a named fence,
      // never a mistyped array into the backends.
      L.unsupported(
        "SC1090",
        call,
        `'.map()' with a callback returning '${L.fmt(fnRet)}' values (arrays of this element kind have no representation — store the values individually)`,
      );
    }
    if (method === "map" && fnRet.kind === "dyn") {
      // A checked-dynamic callback return would make the result a
      // dyn-element STATIC array, which has no backend representation
      // (dynFallbackType's rule: an unmappable element makes the WHOLE
      // value dyn — but map's fresh array is built here, not by a
      // declaration, so the honest answer is the fence).
      L.unsupported(
        "SC1090",
        call,
        "'.map()' with a callback returning 'unknown'-typed values (the result array has no static element type — annotate the callback's return)",
      );
    }
    // A predicate's result is tested for truthiness: a boolean as is, a
    // dynamic value (a JavaScript predicate whose `&&` chain ends in an
    // untyped read — commander's _prepareForParse filter) by JS's ToBoolean.
    if (method === "filter" && fnRet.kind !== "bool" && fnRet.kind !== "dyn" && fnRet.kind !== "jsval") L.badType(argNode, L.typeOf(argNode));
    const helper = arrayHofHelper(L, method, elem, fnRet, arity, loc);
    const resultType: IrType =
      method === "map" ? arrayOf(fnRet) : method === "filter" ? arrayOf(elem) : VOID;
    return { kind: "call", callee: helper, args: [receiver, fnArg], type: resultType, loc };
  }

/** Interned synthetic loop function for one (method, elem, fnRet, arity)
   * combo. Named `%arr.<method>.<n>` ('%' keeps it out of the user
   * namespace); rides `liftedFns` into the module like a lifted lambda (it
   * is a plain function — no captures). */
  export function arrayHofHelper(L: Lowerer, method: "map" | "filter" | "forEach",
    elem: IrType,
    fnRet: IrType,
    arity: number,
    loc: SrcLoc,): string {
    const key = `${method}:${typeKey(elem)}:${typeKey(fnRet)}:${arity}`;
    const existing = L.arrHofHelpers.get(key);
    if (existing) return existing;
    const name = `%arr.${method}.${L.arrHofHelpers.size}`;
    L.arrHofHelpers.set(key, name);
    L.liftedFns.push(buildArrayHofFn(name, method, elem, fnRet, arity, loc));
    return name;
  }

/** The loop body of one synthetic array HOF, from existing IR nodes:
   *
   *   map:     out = []; n = a.length; for (i = 0; i < n; i++) out.push(f(a[i])); return out;
   *   filter:  out = []; n = a.length; for (...) { v = a[i]; if (f(v)) out.push(v); } return out;
   *   forEach: n = a.length; for (...) f(a[i]);
   *
   * `filter` reads the element once into `v` so the callback and the push
   * see the same value even if the callback mutates `a[i]` (JS-exact).
   * `arity` is the callback's declared parameter count (1–3): the loop
   * passes the index and the receiver itself after the element when the
   * callback names them, exactly the arguments JS supplies. */
  export function buildArrayHofFn(name: string,
    method: "map" | "filter" | "forEach",
    elem: IrType,
    fnRet: IrType,
    arity: number,
    loc: SrcLoc,): IrFunction {
    const arrT = arrayOf(elem);
    const fnT = funcOf([elem, F64, arrT].slice(0, arity), fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const locals: IrLocal[] = [
      { id: "a.0", name: "a", type: arrT, mutable: true },
      { id: "f.0", name: "f", type: fnT, mutable: true },
      { id: "n.0", name: "n", type: F64, mutable: false },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ];
    const params: IrParam[] = [
      { localId: "a.0", name: "a", type: arrT },
      { localId: "f.0", name: "f", type: fnT },
    ];
    const callF = (arg: IrExpr): IrExpr => noteDropped({
      kind: "callValue",
      callee: ref("f.0", fnT),
      args: [arg, ref("i.0", F64), ref("a.0", arrT)].slice(0, arity),
      type: fnRet,
      loc,
    }, arg);
    const getElem: IrExpr = {
      kind: "arrayGet",
      arr: ref("a.0", arrT),
      index: ref("i.0", F64),
      type: elem,
      loc,
    };
    const push = (outT: IrType, value: IrExpr): IrStmt => ({
      kind: "exprStmt",
      expr: {
        kind: "arrIntrinsic",
        method: "push",
        receiver: ref("out.0", outT),
        args: [value],
        type: F64,
        loc,
      },
      loc,
    });
    const readLen: IrStmt = {
      kind: "varDecl",
      localId: "n.0",
      init: { kind: "arrIntrinsic", method: "length", receiver: ref("a.0", arrT), args: [], type: F64, loc },
      loc,
    };
    const forLoop = (body: IrStmt[]): IrStmt => ({
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: ref("n.0", F64), type: BOOL, loc },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
        loc,
      },
      body,
      loc,
    });

    let returnType: IrType;
    let body: IrStmt[];
    if (method === "map") {
      const outT = arrayOf(fnRet);
      locals.push({ id: "out.0", name: "out", type: outT, mutable: false });
      returnType = outT;
      // An index the callback removed is a HOLE in Node's result (its
      // length is the walk's): this tier stores the hole as the element's
      // undefined and raises the module's holes flag, so every observer
      // that tells a hole from undefined keeps its fence (SEMANTICS.md
      // S119).
      const absent: IrStmt[] = [
        { kind: "exprStmt", expr: { kind: "arrayLit", elems: [], holes: true, type: outT, loc }, loc },
        push(outT, fnRet.kind === "jsval" ? { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc } : fnRet.kind === "dyn" ? dynUndefinedExpr(loc) : { kind: "slotUndef", type: fnRet, loc }),
      ];
      body = [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: outT, loc }, loc },
        readLen,
        forLoop([presentAt(arrT, loc, ref("i.0", F64), [push(outT, callF(getElem))], absent)]),
        { kind: "return", value: ref("out.0", outT), loc },
      ];
    } else if (method === "filter") {
      locals.push(
        { id: "out.0", name: "out", type: arrT, mutable: false },
        { id: "v.0", name: "v", type: elem, mutable: false },
      );
      returnType = arrT;
      body = [
        { kind: "varDecl", localId: "out.0", init: { kind: "arrayLit", elems: [], type: arrT, loc }, loc },
        readLen,
        forLoop([
          presentAt(arrT, loc, ref("i.0", F64), [
            { kind: "varDecl", localId: "v.0", init: getElem, loc },
            {
              kind: "if",
              cond: fnRet.kind === "bool"
                ? callF(ref("v.0", elem))
                : {
                  kind: "dynTest",
                  test: "truthy",
                  value: fnRet.kind === "jsval" ? { kind: "dynFromJsval", value: callF(ref("v.0", elem)), type: DYN, loc } : callF(ref("v.0", elem)),
                  type: BOOL,
                  loc,
                },
              then: [push(arrT, ref("v.0", elem))],
              else_: null,
              loc,
            },
          ]),
        ]),
        { kind: "return", value: ref("out.0", arrT), loc },
      ];
    } else {
      returnType = VOID;
      body = [readLen, forLoop([presentAt(arrT, loc, ref("i.0", F64), [{ kind: "exprStmt", expr: callF(getElem), loc }])])];
    }
    return { name, params, returnType, locals, body, loc };
  }
