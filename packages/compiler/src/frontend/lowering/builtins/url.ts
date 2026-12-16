/* URL methods and base arguments, and URLSearchParams construction and methods. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { own } from "../own.js";
import { locOf } from "../../program.js";
import { bindOnce } from "../exprs/operands.js";
import { asDynOperand } from "../exprs/unary.js";
import { ensureString } from "../exprs/to-string.js";
import { isUndefExpr, mayHoldSlotUndef, undefinedAsText } from "../exprs/undef-values.js";
import { lowerDynObjectLiteral } from "../exprs/dyn-object-literal.js";
import {
  BOOL,
  DYN,
  F64,
  IrExpr,
  IrFunction,
  IrLocal,
  IrStmt,
  IrType,
  JSVAL,
  NULL_T,
  SEARCH_PARAMS_T,
  STRING,
  SrcLoc,
  UNDEFINED_T,
  VOID,
  arrayOf,
  funcOf,
  typeKey,
} from "../../../ir/nodes.js";

/** Does a value of IR type `t` render a u8 view's text when ToString
 * converts it? The view itself, an array's elements (join), or a union's
 * arms. Other containers never print their contents (a record or a Map
 * is "[object ...]", a function its source). */
function holdsU8View(L: Lowerer, t: IrType, depth: number): boolean {
  // Too deep to tell: answer yes, so the caller stops by name.
  if (depth > 8) return true;
  if (t.kind === "bytes") return t.elem === "u8";
  if (t.kind === "array") return holdsU8View(L, t.elem, depth + 1);
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).some((a) => holdsU8View(L, a, depth + 1));
  return false;
}

/** holdsU8View over the checker's type: a type that maps to a u8 view,
 * or an array's, a tuple's or a union's member that does. The checker's
 * type still shows what a JavaScript file's array literal holds after it
 * lowers to a dynamic value (a JSDoc tuple, `[b]` with a `let` Buffer). */
function checkerHoldsU8View(L: Lowerer, t: ts.Type, depth: number): boolean {
  if (depth > 8) return true;
  const m = L.mapTypeOf(t);
  if (m?.kind === "bytes") return m.elem === "u8";
  if (t.isUnionType()) return t.getTypes().some((a) => checkerHoldsU8View(L, a, depth + 1));
  if (L.checker.isArrayType(t) || L.checker.isTupleType(t)) {
    return L.checker.getTypeArguments(t as ts.TypeReference).some((a) => checkerHoldsU8View(L, a, depth + 1));
  }
  return false;
}

/** Method calls on URL-typed receivers: `u.toString()` is Node's href
   * serialization (the href getter's libCall). Everything else the lib
   * declares fences member-qualified. Null for non-URL receivers. */
  export function lowerUrlMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "url") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    if (name === "toString" && call.arguments.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      return { kind: "libCall", fn: "url.href", args: [receiver], type: STRING, loc: locOf(call) };
    }
    L.noLowering(
      `URL.${name}`,
      call,
      "protocol, pathname, href, and toString() are the supported URL members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** The `(input, base?)` argument pair of `new URL`, `URL.parse` and
   * `URL.canParse`. Node converts the input with `${input}`, then — only
   * when `base !== undefined` — the base with `${base}`, and parses the
   * base first. The input takes the one-argument constructor's string
   * route. The base routes: omitted, the literal `undefined` or an
   * undefined-typed variable -> the base-less op; a string -> the base
   * op; a URL -> its href (what `${base}` answers); a base read from a
   * variable that may be undefined at run time — a `string | undefined`
   * or `URL | undefined` union, or a dynamic (dyn or jsval) value -> a
   * run-time undefined test choosing between the two, the base then
   * converted: a dyn with ToString (dyn.toStringCoerce, the one
   * ToPrimitive), a jsval by the engine. Any other base type,
   * such a base that is not a plain variable read (or whose input is not
   * a side-effect-free read), and a third argument are fenced by name. */
  export function lowerUrlBaseArgs(
    L: Lowerer,
    what: string,
    call: ts.CallExpression | ts.NewExpression,
    noBase: (input: IrExpr) => IrExpr,
    withBase: (input: IrExpr, base: IrExpr) => IrExpr,
  ): IrExpr {
    const args = call.arguments ?? [];
    const loc = locOf(call);
    if (args.length === 0 || args.length > 2) {
      L.noLowering(
        `${what} with ${args.length} argument${args.length === 1 ? "" : "s"}`,
        call,
        "an input string and an optional base are the lowered form",
      );
    }
    // GH #86 review: Node ToString's the input (new URL(5) is ERR_INVALID_URL)
    const input0 = L.lowerExpr(args[0]!);
    const input: IrExpr = input0.type.kind === "dyn"
      ? { kind: "libCall", fn: "dyn.toStringCoerce", args: [input0], type: STRING, loc }
      : undefinedAsText(L.lowerExprExpecting(args[0]!, STRING), loc);
    const baseNode = args[1];
    if (!baseNode) return noBase(input);
    const baseT = L.mapTypeOf(L.typeOf(baseNode));
    if (baseT?.kind === "string") {
      const base = L.lowerExpr(baseNode);
      // GH #104 (SEMANTICS.md S119): a base holding undefined is an absent
      // base — both arguments evaluate first, in order.
      if (mayHoldSlotUndef(base)) {
        return bindOnce(L, input, loc, (inRead) => bindOnce(L, base, loc, (bRead) => {
          const yes = noBase(inRead);
          return { kind: "ternary", cond: isUndefExpr(bRead, false, loc), then: yes, else_: withBase(inRead, bRead), type: yes.type, loc };
        }));
      }
      return withBase(input, base);
    }
    if (baseT?.kind === "url") {
      return withBase(input, { kind: "libCall", fn: "url.href", args: [L.lowerExpr(baseNode)], type: STRING, loc });
    }
    const read = L.lowerExpr(baseNode);
    // Statically undefined (the literal, or a variable whose type is
    // `undefined`): the base-less op, the read itself unobservable.
    if ((L.typeOf(baseNode).flags & ts.TypeFlags.Undefined) !== 0 && (read.kind === "unitLit" || read.kind === "varRef")) {
      return noBase(input);
    }
    // A base that may be undefined at run time: test it, then convert.
    let isUndef: IrExpr | null = null;
    let conv: IrExpr | null = null;
    if (read.type.kind === "dyn") {
      // `${base}` over the checked-dynamic tree: ToString, ToPrimitive's
      // string hint with a toString / valueOf member called
      // (dyn.toStringCoerce, the one ToPrimitive in dynb/to-primitive.ts).
      isUndef = { kind: "dynTest", test: "undefined", value: read, type: BOOL, loc };
      conv = { kind: "libCall", fn: "dyn.toStringCoerce", args: [structuredClone(read)], type: STRING, loc };
    } else if (read.type.kind === "jsval") {
      // The engine's own `=== undefined` (the default-parameter prologue's
      // test) and its own string conversion.
      isUndef = { kind: "jsOp", op: "eq", args: [read, { kind: "jsOp", op: "undefLit", args: [], type: JSVAL, loc }], type: BOOL, loc };
      conv = ensureString(L, structuredClone(read), baseNode);
    } else if (read.type.kind === "union") {
      // `string | undefined` / `URL | undefined` (an optional parameter).
      const def = L.unions.get(read.type.unionId);
      const uTag = L.armTag(read.type.unionId, UNDEFINED_T);
      const sTag = L.armTag(read.type.unionId, STRING);
      const urlTag = L.armTag(read.type.unionId, { kind: "url" });
      const vTag = sTag >= 0 ? sTag : urlTag;
      if (def && def.arms.length === 2 && uTag >= 0 && vTag >= 0) {
        isUndef = { kind: "unionIsTag", unionId: read.type.unionId, tag: uTag, negated: false, value: read, type: BOOL, loc };
        const narrow: IrExpr = { kind: "unionNarrow", unionId: read.type.unionId, tag: vTag, value: structuredClone(read), type: sTag >= 0 ? STRING : { kind: "url" }, loc };
        conv = sTag >= 0 ? narrow : { kind: "libCall", fn: "url.href", args: [narrow], type: STRING, loc };
      }
    }
    if (isUndef !== null && conv !== null) {
      // The input is lowered once and appears in both arms, so it must be
      // a read (re-evaluating it is unobservable); the base is tested and
      // then converted, so it must be a plain variable read too.
      const pureKinds = new Set(["strLit", "varRef", "dynCheck", "dynKeyGet", "jsExit"]);
      const pure = (x: unknown): boolean => {
        if (Array.isArray(x)) return x.every(pure);
        if (x === null || typeof x !== "object") return true;
        const o = x as Record<string, unknown>;
        // (one arm runs, so the input's ToString happens once)
        // ToString of a string slot (its undefined's text) reads and calls nothing
        if (o.kind === "toString" && (o.operand as { type?: { kind?: string } } | undefined)?.type?.kind === "string") return pure(o.operand);
        if (typeof o.kind === "string" && "type" in o && !pureKinds.has(o.kind) && o.fn !== "dyn.toStringCoerce") return false;
        return Object.entries(o).every(([k, v]) => k === "type" || k === "loc" || pure(v));
      };
      if (read.kind !== "varRef" || !pure(input)) {
        L.noLowering(
          `${what} with a base that may be undefined and is not a variable read`,
          baseNode,
          "bind the input and the base to variables first (the base is tested for undefined, then converted)",
        );
      }
      const absent = noBase(input);
      const present = withBase(structuredClone(input), conv);
      return { kind: "ternary", cond: isUndef, then: absent, else_: present, type: absent.type, loc };
    }
    L.noLowering(
      `${what} with a '${L.checker.typeToString(L.typeOf(baseNode))}' base`,
      baseNode,
      "a string or URL base is the lowered form (narrow a union to one of them first)",
    );
  }

/** `new URLSearchParams(init?)` — the WHATWG constructor's lowered init
   * shapes: omitted / literal `undefined` (empty list), a string (parsed,
   * one leading '?' strips), another URLSearchParams (snapshot copy — a
   * `u.searchParams` argument included), a string[][] value (pairs;
   * Node's ERR_INVALID_TUPLE TypeError on a non-pair row, thrown by the
   * runtime), and an OBJECT LITERAL (each property appends in source
   * order — folded to a sp.with chain at compile time; keys are the
   * record-literal key forms, values coerce as strings). Tuple-typed pair
   * arrays and unions keep named fences. */
  export function lowerSearchParamsNew(L: Lowerer, expr: ts.NewExpression, loc: SrcLoc): IrExpr {
    const args = expr.arguments ?? [];
    if (args.length > 1) {
      L.noLowering(`new URLSearchParams with ${args.length} arguments`, expr, "one init argument is the WHATWG surface");
    }
    const arg = args[0];
    if (arg === undefined || (ts.isIdentifier(arg) && arg.text === "undefined")) {
      return { kind: "libCall", fn: "sp.new", args: [], type: SEARCH_PARAMS_T, loc };
    }
    // The object-literal init: `{ a: "1", b: "2" }` appends pairs in
    // source order — fold to nested sp.with calls over the empty list.
    // Only plain property assignments (tsc's index-signature contextual
    // type already rejects spreads' surprises, but keep the fence tight).
    if (ts.isObjectLiteralExpression(arg)) {
      let acc: IrExpr = { kind: "libCall", fn: "sp.new", args: [], type: SEARCH_PARAMS_T, loc };
      for (const prop of arg.properties) {
        // A shorthand entry (`{ ref, path }`): the binding's value under
        // its own name, as `ref: ref`.
        if (ts.isShorthandPropertyAssignment(prop) && prop.objectAssignmentInitializer === undefined) {
          const value = L.coerceInto(prop, L.lowerShorthandValue(prop), STRING);
          if (value.type.kind !== "string") {
            L.unsupported("SC1090", prop, "a URLSearchParams record init entry whose value is not a string");
          }
          const keyExpr: IrExpr = { kind: "strLit", value: (prop.name as ts.Identifier).text, type: STRING, loc: locOf(prop.name) };
          acc = { kind: "libCall", fn: "sp.with", args: [acc, keyExpr, value], type: SEARCH_PARAMS_T, loc };
          continue;
        }
        if (!ts.isPropertyAssignment(prop) || prop.name === undefined) {
          L.unsupported("SC1090", prop, "URLSearchParams record inits with spreads or accessors");
        }
        let key: string;
        if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
          key = prop.name.text;
        } else {
          L.unsupported("SC1090", prop.name, "non-literal keys in a URLSearchParams record init");
        }
        const value = L.lowerExprExpecting(prop.initializer, STRING);
        const keyExpr: IrExpr = { kind: "strLit", value: key, type: STRING, loc: locOf(prop.name) };
        acc = { kind: "libCall", fn: "sp.with", args: [acc, keyExpr, value], type: SEARCH_PARAMS_T, loc };
      }
      return acc;
    }
    const init = L.lowerExpr(arg);
    if (init.type.kind === "string") {
      return { kind: "libCall", fn: "sp.parse", args: [init], type: SEARCH_PARAMS_T, loc };
    }
    if (init.type.kind === "searchParams") {
      // Node ITERATES the source list — the copy is a snapshot, not a
      // live alias (mutating the copy never touches the source or its
      // URL).
      return { kind: "libCall", fn: "sp.copy", args: [init], type: SEARCH_PARAMS_T, loc };
    }
    if (init.type.kind === "array" && init.type.elem.kind === "array" && init.type.elem.elem.kind === "string") {
      return { kind: "libCall", fn: "sp.fromPairs", args: [init], type: SEARCH_PARAMS_T, loc };
    }
    if (init.type.kind === "array" && init.type.elem.kind === "record") {
      L.unsupported(
        "SC1090",
        arg,
        "URLSearchParams from tuple-typed pairs (type the pairs as string[][] — the tuple rows have a different layout)",
      );
    }
    L.unsupported(
      "SC1090",
      arg,
      `URLSearchParams from '${L.fmt(init.type)}' inits (a string, a string[][], another URLSearchParams, or an inline { key: value } literal — narrow unions first)`,
    );
  }

/** Method calls on URLSearchParams-typed receivers — the WHATWG list
   * surface over the runtime's decoded pairs. get answers `string | null`
   * (the checker's own union; the runtime's +1-or-NULL builds the arms);
   * has/delete take the value-aware second argument (an explicitly
   * `undefined`-typed second argument means the name-only form, Node's
   * treatment); forEach desugars to a synthesized index loop over the
   * LIVE list (sp.size re-reads every pass — appends mid-walk are
   * visited, deletes shift, the spec's index-based iteration).
   * keys()/values()/entries() lower only in a for-of head (stmts/for-of.ts
   * routes them before this table) — stored iterator objects keep the
   * drain fence. Null for non-searchParams receivers. */
  export function lowerSearchParamsMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (L.mapTypeOf(L.typeOf(access.expression))?.kind !== "searchParams") return null;
    if (!L.isStdlibMember(access)) return null;
    const name = access.name.text;
    const loc = locOf(call);
    const args = call.arguments;
    // The WHATWG arity ladder: too few arguments throw Node's
    // ERR_MISSING_ARGS before any conversion (the invalid-input probes'
    // `params.get()`). Claimed for effect-free receivers only — the
    // throw replaces the whole call, so an effectful receiver expression
    // keeps the fence below.
    const required: Record<string, [number, string] | undefined> = {
      get: [1, 'The "name" argument must be specified'],
      getAll: [1, 'The "name" argument must be specified'],
      has: [1, 'The "name" argument must be specified'],
      delete: [1, 'The "name" argument must be specified'],
      append: [2, 'The "name" and "value" arguments must be specified'],
      set: [2, 'The "name" and "value" arguments must be specified'],
    };
    const req = own(required, name);
    if (req && args.length < req[0] && ts.isIdentifier(access.expression)) {
      // The present-but-short forms still convert nothing in Node — the
      // arity check runs first; present arguments are identifierish
      // probes ('a') whose evaluation is pure in every suite shape, and
      // effectful ones would land here too (statement-coarsening, the
      // runtimeFence precedent).
      return nodeThrowExpr(1, "ERR_MISSING_ARGS", req[1], L.mapTypeOf(L.typeOf(call)) ?? VOID, loc);
    }
    // One name/value slot, WHATWG USVString rules: statically-string
    // arguments lower directly; a symbol can never convert (V8's
    // TypeError, statically decided); everything else crosses into the
    // dyn and coerces at runtime with the object protocol (a user
    // toString/valueOf runs and its throw propagates).
    const strArg = (i: number): IrExpr => {
      const node = args[i]!;
      const t = L.mapTypeOf(L.typeOf(node));
      if (t?.kind === "string") return L.lowerExprExpecting(node, STRING);
      if (t?.kind === "symbol") {
        return nodeThrowExpr(1, "", "Cannot convert a Symbol value to a string", STRING, loc);
      }
      let v: IrExpr;
      if (ts.isObjectLiteralExpression(node)) {
        // Object literals take the dyn literal path directly (method
        // members box as dyn functions — the typed record fence never
        // applies to the coercion probes).
        v = lowerDynObjectLiteral(L, node);
      } else {
        const raw = L.lowerExpr(node);
        // bytes<u8> is one IR type for Buffer and Uint8Array, whose
        // ToStrings differ (a UTF-8 decode vs a comma join of the element
        // values). An expression that provably makes a Buffer crosses with
        // the Buffer flag, so the conversion is Buffer's own. Any other u8
        // view could be either (a `Uint8Array`-typed binding can hold a
        // Buffer, a `Buffer`-typed one a Uint8Array that came through a
        // cast), and one inside an array or a union crosses without the
        // flag, so those stop by name rather than guess (S089 (b)). The
        // checker's type is asked as well as the lowered one: in a
        // JavaScript file an array literal lowers to a dynamic value whose
        // IR type no longer shows the view inside it.
        if (checkerHoldsU8View(L, L.typeOf(node), 0) || holdsU8View(L, raw.type, 0)) {
          if (raw.type.kind !== "bytes" || !L.provablyBuffer(node, 0)) {
            L.noLowering(
              `URLSearchParams.${name} with a '${L.checker.typeToString(L.typeOf(node))}' argument that is not provably a Buffer`,
              node,
              "pass `buf.toString()` (a Buffer's text) or `Array.from(view).join()` (a plain view's), so the conversion is explicit",
            );
          }
          v = { kind: "dynFrom", value: raw, isBuffer: true, type: DYN, loc: raw.loc };
        } else if (raw.type.kind === "dyn") v = raw;
        // An 'any' value (the one dynamic world's jsval, paperclip's CLI
        // flags): the same box, coerced by the same runtime protocol.
        else if (raw.type.kind === "jsval" && L.sharedDynamic) v = asDynOperand(raw);
        else if (raw.kind === "unitLit" || L.dynConvertible(raw.type)) {
          v = { kind: "dynFrom", value: raw, type: DYN, loc: raw.loc };
        } else if (raw.type.kind === "record") {
          // A RECORD-represented value that cannot cross into the checked-dynamic tree (a
          // func-carrying shape — the throwing-toString probes): run
          // ToPrimitive's string hint STATICALLY. A zero-parameter
          // toString func member is called (its throw propagates); a
          // string answer is the conversion, and a void/never-typed one
          // (the always-throwing probe shape, or a bare undefined return)
          // stringifies as ToString(undefined). Other shapes keep the
          // fence — honesty over coverage.
          const shape = L.shapes.get(raw.type.shapeId);
          const tsMember = shape?.fields.find((f) => f.name === "toString");
          if (
            shape &&
            tsMember &&
            tsMember.type.kind === "func" &&
            tsMember.type.params.length === 0 &&
            L.dynConvertible(tsMember.type)
          ) {
            // Box just the toString member into a fresh dyn carrier and
            // run the protocol at runtime — the boxed call propagates its
            // throw, string answers convert, and a bare (void) return is
            // ToString(undefined), all through one path.
            const member: IrExpr = { kind: "recordGet", obj: raw, shapeId: raw.type.shapeId, field: "toString", type: tsMember.type, loc };
            v = {
              kind: "dynObjLit",
              fields: [{
                key: { kind: "strLit", value: "toString", type: STRING, loc },
                value: { kind: "dynFrom", value: member, type: DYN, loc },
              }],
              type: DYN,
              loc,
            };
          } else {
            L.noLowering(
              `URLSearchParams.${name} with a '${L.fmt(raw.type)}' argument`,
              node,
              "string arguments are the lowered shape (other values coerce through the checked-dynamic tree — narrow unions first)",
            );
          }
        } else {
          L.noLowering(
            `URLSearchParams.${name} with a '${L.fmt(raw.type)}' argument`,
            node,
            "string arguments are the lowered shape (other values coerce through the checked-dynamic tree — narrow unions first)",
          );
        }
      }
      return { kind: "libCall", fn: "dyn.toStringCoerce", args: [v], type: STRING, loc };
    };
    // has/delete's OPTIONAL value argument: absent, or an explicitly
    // undefined-typed expression (Node treats explicit undefined as the
    // name-only form). A `string | undefined` union has two behaviors in
    // one value — narrow first.
    const optionalValueArg = (): IrExpr | null => {
      if (args.length === 1) return null;
      const t = L.mapTypeOf(L.typeOf(args[1]!));
      if (t?.kind === "undefinedT") return null;
      if (t?.kind === "string") return strArg(1);
      L.unsupported(
        "SC1090",
        args[1]!,
        `URLSearchParams.${name} with a '${L.checker.typeToString(L.typeOf(args[1]!))}' value argument (pass a string, or narrow '| undefined' unions to the two call forms first)`,
      );
    };
    if (name === "get" && args.length === 1) {
      const receiver = L.lowerExpr(access.expression);
      const type: IrType = { kind: "union", unionId: L.unions.intern([STRING, NULL_T]) };
      return { kind: "libCall", fn: "sp.get", args: [receiver, strArg(0)], type, loc };
    }
    if (name === "getAll" && args.length === 1) {
      const receiver = L.lowerExpr(access.expression);
      return { kind: "libCall", fn: "sp.getAll", args: [receiver, strArg(0)], type: arrayOf(STRING), loc };
    }
    if ((name === "append" || name === "set") && args.length === 2) {
      const receiver = L.lowerExpr(access.expression);
      const fn = name === "append" ? "sp.append" : "sp.set";
      return { kind: "libCall", fn, args: [receiver, strArg(0), strArg(1)], type: VOID, loc };
    }
    if (name === "delete" && (args.length === 1 || args.length === 2)) {
      const receiver = L.lowerExpr(access.expression);
      const nameArg = strArg(0);
      const value = optionalValueArg();
      return value === null
        ? { kind: "libCall", fn: "sp.delete", args: [receiver, nameArg], type: VOID, loc }
        : { kind: "libCall", fn: "sp.deleteValue", args: [receiver, nameArg, value], type: VOID, loc };
    }
    if (name === "has" && (args.length === 1 || args.length === 2)) {
      const receiver = L.lowerExpr(access.expression);
      const nameArg = strArg(0);
      const value = optionalValueArg();
      return value === null
        ? { kind: "libCall", fn: "sp.has", args: [receiver, nameArg], type: BOOL, loc }
        : { kind: "libCall", fn: "sp.hasValue", args: [receiver, nameArg, value], type: BOOL, loc };
    }
    if (name === "sort" && args.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      return { kind: "libCall", fn: "sp.sort", args: [receiver], type: VOID, loc };
    }
    if (name === "toString" && args.length === 0) {
      const receiver = L.lowerExpr(access.expression);
      return { kind: "libCall", fn: "sp.toString", args: [receiver], type: STRING, loc };
    }
    if (name === "forEach" && args.length === 1) {
      return lowerSpForEachCall(L, call, access);
    }
    if (name === "keys" || name === "values" || name === "entries") {
      L.unsupported(
        "SC1090",
        call,
        `URLSearchParams iterator objects outside a for-of head (write \`for (const x of sp.${name}())\` directly)`,
      );
    }
    L.noLowering(
      `URLSearchParams.${name}`,
      call,
      "get, getAll, set, append, delete, has, sort, size, toString(), forEach, and for-of iteration are the supported URLSearchParams members",
      L.checker.getSymbolAtLocation(access.name),
    );
  }

/** `sp.forEach(fn)` — a synthesized module function per callback arity
   * (interned), whose body is the LIVE index walk:
   *
   *   for (i = 0; i < sp.size; i++) { v = sp.valAt(i); k = sp.keyAt(i); f(v, k, sp?); }
   *
   * sp.size re-reads every pass — the spec's index-based iteration (Map's
   * forEach precedent, minus the tombstone machinery the pair list
   * doesn't need: deletes compact immediately). The callback receives
   * (value, name, searchParams) like the WHATWG signature; declaring
   * fewer parameters is ordinary TS. */
  function lowerSpForEachCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr {
    const loc = locOf(call);
    const argNode = call.arguments[0]!;
    const fnArg = L.lowerExpr(argNode);
    if (
      fnArg.type.kind !== "func" ||
      fnArg.type.params.length > 3 ||
      (fnArg.type.params.length >= 1 && fnArg.type.params[0]!.kind !== "string") ||
      (fnArg.type.params.length >= 2 && fnArg.type.params[1]!.kind !== "string") ||
      (fnArg.type.params.length === 3 && fnArg.type.params[2]!.kind !== "searchParams")
    ) {
      L.badType(argNode, L.typeOf(argNode));
    }
    const receiver = L.lowerExpr(access.expression);
    const arity = fnArg.type.params.length;
    const fnRet = fnArg.type.ret;
    const key = `${arity}:${typeKey(fnRet)}`;
    let helper = L.spHofHelpers.get(key);
    if (!helper) {
      helper = `%sp.forEach.${L.spHofHelpers.size}`;
      L.spHofHelpers.set(key, helper);
      L.liftedFns.push(buildSpForEachFn(helper, arity, fnRet, loc));
    }
    return { kind: "call", callee: helper, args: [receiver, fnArg], type: VOID, loc };
  }

/** The Sp.forEach helper's body (see lowerSpForEachCall). */
  function buildSpForEachFn(name: string, arity: number, fnRet: IrType, loc: SrcLoc): IrFunction {
    const paramTypes: IrType[] =
      arity === 0 ? [] : arity === 1 ? [STRING] : arity === 2 ? [STRING, STRING] : [STRING, STRING, SEARCH_PARAMS_T];
    const fnT = funcOf(paramTypes, fnRet);
    const ref = (localId: string, type: IrType): IrExpr => ({ kind: "varRef", localId, type, loc });
    const num = (value: number): IrExpr => ({ kind: "numLit", value, type: F64, loc });
    const sp = (fn: "sp.size" | "sp.keyAt" | "sp.valAt", extra: IrExpr[], type: IrType): IrExpr => ({
      kind: "libCall",
      fn,
      args: [ref("sp.0", SEARCH_PARAMS_T), ...extra],
      type,
      loc,
    });
    const locals: IrLocal[] = [
      { id: "sp.0", name: "sp", type: SEARCH_PARAMS_T, mutable: true },
      { id: "f.0", name: "f", type: fnT, mutable: true },
      { id: "i.0", name: "i", type: F64, mutable: true },
    ];
    const callArgs: IrExpr[] = [];
    const body: IrStmt[] = [];
    if (arity >= 1) {
      locals.push({ id: "v.0", name: "v", type: STRING, mutable: false });
      body.push({ kind: "varDecl", localId: "v.0", init: sp("sp.valAt", [ref("i.0", F64)], STRING), loc });
      callArgs.push(ref("v.0", STRING));
    }
    if (arity >= 2) {
      locals.push({ id: "k.0", name: "k", type: STRING, mutable: false });
      body.push({ kind: "varDecl", localId: "k.0", init: sp("sp.keyAt", [ref("i.0", F64)], STRING), loc });
      callArgs.push(ref("k.0", STRING));
    }
    if (arity === 3) callArgs.push(ref("sp.0", SEARCH_PARAMS_T));
    body.push({
      kind: "exprStmt",
      expr: { kind: "callValue", callee: ref("f.0", fnT), args: callArgs, type: fnRet, loc },
      loc,
    });
    const loop: IrStmt = {
      kind: "for",
      init: { kind: "varDecl", localId: "i.0", init: num(0), loc },
      cond: { kind: "bin", op: "<", left: ref("i.0", F64), right: sp("sp.size", [], F64), type: BOOL, loc },
      update: {
        kind: "assign",
        localId: "i.0",
        value: { kind: "bin", op: "+", left: ref("i.0", F64), right: num(1), type: F64, loc },
        loc,
      },
      body,
      loc,
    };
    return {
      name,
      params: [
        { localId: "sp.0", name: "sp", type: SEARCH_PARAMS_T },
        { localId: "f.0", name: "f", type: fnT },
      ],
      returnType: VOID,
      locals,
      body: [loop],
      loc,
    };
  }
