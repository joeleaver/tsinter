/* Element reads (`a[i]`, `o[k]`), island element reads and tuple indexes. */
import { lowerTupleNumberRead, lowerTupleUnionRead, tupleIndexRefusal, tupleNumberIndices, tupleUnionIndices } from "./tuple-union-index.js";
import { isArrayNarrowed, lowerReceiver } from "../isarray-narrowing.js";
import { wideIndex } from "../big-widen.js";
import { listUnderTupleRecv } from "./narrowing.js";
import * as ts from "../../ts7/adapter.js";
import { isGlobalBox } from "../objmodel/builtin-box.js";
import { lateKey, symbolKeyOf } from "../objmodel/keys.js";
import type { Lowerer } from "../lowerer.js";
import {
  DYN,
  F64,
  IrExpr,
  type IrRecordShape,
  IrType,
  JSVAL,
  STRING,
  UNDEFINED_T,
  isJsonSafeType,
  isUnitType,
  typeEquals,
} from "../../../ir/nodes.js";
import { viewableClass } from "../class-views.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { stdlibGlobalNameOf } from "../surfaces/provenance.js";
import { neverResidueTsBinding, neverTaintedJsType } from "../binding-types.js";
import { lowerNpmStaticSafeIndexRead } from "../containers/indexed-reads.js";
import { npmStaticPackageOfPath } from "../../npm-static.js";
import { lowerEnumAccess } from "../lower-enums.js";
import { expandoMemberRead } from "../lower-expando.js";
import { lowerUnionKeyedRead } from "./field-read.js";
import { symbolFieldTarget } from "./field-target.js";
import { lowerArrayExtrasSymbolRead } from "../array-extras/members.js";
import { checkedDynKeyGet, inheritedKeyReadHelper } from "./keyed-reads.js";
import { armKeyedRead } from "../dyn-arm-keyed.js";
import { arrayUnionAt, arrayUnionGet, arrayUnionLength } from "./array-union.js";
import { bindOnce } from "./operands.js";
import { heldFirst } from "./operand-hold.js";
import { lowerDynChainTail } from "./dyn-chain.js";
import { chainTailClaimed, chainPending } from "./optional-chain.js";
import { asDynOperand } from "./unary.js";
import { undefIndexRecv } from "./undef-guards.js";
import { isArrayLikeMember } from "../island/detect.js";
import { isLengthConstant } from "../tuple-length.js";

/** A template piece's RAW text (String.raw's contract: escapes stay
 * characters). 7's client AST ships no rawText at runtime (the typing
 * declares it; the serialized node data omits it), so the raw span comes
 * off the SOURCE: between the piece's delimiters — backticks for the
 * no-substitution form, `\`...${` / `}...${` / `}...\`` for head/middle/
 * tail. 5.9.3's rawText, when a build ever supplies it, wins unchanged. */
/** A `const` key bound by `for (const k in arr)` over an ARRAY: every
 * value it takes is a canonical array index string ("0", "1", ...), so
 * indexing another array with it is exactly indexing with Number(k)
 * (n8n's `connections[src][type][inputIndex]`). */
export function forInArrayKey(L: Lowerer, node: ts.Expression): boolean {
  let e = node;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (!ts.isIdentifier(e)) return false;
  const sym = L.resolveValueSymbol(e);
  const decl = sym ? L.checker.valueDeclarationOf(sym) : undefined;
  if (!decl || !ts.isVariableDeclaration(decl) || !ts.isIdentifier(decl.name)) return false;
  const list = decl.parent;
  if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) return false;
  const loop = list.parent;
  if (!ts.isForInStatement(loop) || loop.initializer !== list) return false;
  return L.mapTypeOf(L.typeOf(loop.expression))?.kind === "array";
}

/** `a[i]` reads. Only f64 indices into array receivers are modeled; JS
   * string-key element access (`a["length"]`) and string indexing (`s[0]`
   * typechecks against the lib's index signature; use .charAt) stay out. */
  export function lowerElementAccess(L: Lowerer, expr: ts.ElementAccessExpression): IrExpr {
    // `a?.[i]`: the guard lowers as an optional-chain step around the
    // plain element read below.
    if (expr.questionDotToken && !L.chainHandled.has(expr)) {
      return L.lowerOptionalChain(expr);
    }
    // `a?.b[i]` — the tail of a chain whose token sits deeper: the whole
    // tail short-circuits with the guard.
    if (!expr.questionDotToken && chainTailClaimed(L, expr)) {
      return L.lowerOptionalChain(expr);
    }
    const dynTail = lowerDynChainTail(L, expr);
    if (dynTail !== null) return dynTail;
    // Enum accesses in element clothing — `E["A"]` forward reads and
    // `E[0]` reverse-mapping reads — fold to constants (lower-enums.ts),
    // claimed before any receiver-kind dispatch can see the enum object.
    {
      const en = lowerEnumAccess(L, expr);
      if (en) return en;
    }
    // `globalThis[<expr>]` — the dynamic global probe (the harness's
    // conditional-globals sweep): a compiled binary's globals are
    // compile-time bindings, not runtime properties, and none of the
    // probed web-platform objects exist here — the honest answer is
    // undefined for every dynamic name (SEMANTICS.md documents the
    // divergence: statically-known globals are not reachable this way;
    // the PROPERTY spelling answers the identity token instead — see
    // lowerPropertyAccess's globalThis rule).
    // (Units U3 + U4: where globalThis is a dynamic value — the object
    // model's box — the read goes through it: what the program wrote
    // reads back, a standard global stops by name.)
    if (!expr.questionDotToken && stdlibGlobalNameOf(L, expr.expression) === "globalThis" && !isGlobalBox(L, expr.expression)) {
      return { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc: locOf(expr) };
    }
    // `req.headers["x-name"]` — the computed twin of `req.headers.host`
    // (the server spoke owns both; the envGet precedent).
    {
      const header = L.lowerHttpHeadersElement(expr);
      if (header) return L.maybeNarrow(header, expr);
    }
    // `process.env[expr]` — the computed twin of `process.env.NAME`; both
    // lower to the ONE process.envGet intrinsic. The read narrows like any
    // union-typed expression when the checker narrowed this occurrence.
    if (L.isProcessEnv(expr.expression)) {
      const key = L.lowerExpr(expr.argumentExpression);
      if (key.type.kind !== "string") {
        L.unsupported(
          "SC1090",
          expr.argumentExpression,
          "indexing process.env with non-string keys",
        );
      }
      const get: IrExpr = {
        kind: "libCall",
        fn: "process.envGet",
        args: [key],
        type: L.envValueType(),
        loc: locOf(expr),
      };
      return L.maybeNarrow(get, expr);
    }
    // Expando function members in element clothing (`foo[strMem]`,
    // `foo[_private]` where foo is a module-level function/callable const
    // and the key folds or is a unique-symbol const): the member's module
    // global — the dotted read's twin (lower-expando.ts).
    {
      const ex = expandoMemberRead(L, expr);
      if (ex) return L.maybeNarrow(ex, expr);
    }
    // Symbol-keyed property READS (`this[kLimit]`): when the key is a
    // statically-resolvable unique-symbol const declared as a field of the
    // receiver's class (uniqueSymbolKeyOf — the countdown.js idiom), the
    // read IS an ordinary field read of the hidden slot. Every other
    // symbol key stays fenced: record shapes, runtime-identity keys
    // (symbol parameters, Symbol.for consts), and keys no class declares
    // — the layouts are compile-time field lists.
    if (L.mapTypeOf(L.typeOf(expr.argumentExpression))?.kind === "symbol") {
      const target = symbolFieldTarget(L, expr);
      if (target) return L.maybeNarrow(L.fieldGetExpr(target, locOf(expr), expr), expr);
      // A symbol-keyed named member of an array-extending interface (an
      // array's extras table: array-extras/members.ts).
      const extra = lowerArrayExtrasSymbolRead(L, expr);
      if (extra) return L.maybeNarrow(extra, expr);
      // A dynamic receiver: the symbol's reserved key, through the keyed
      // read (objmodel/keys.ts symbolKeyOf; stream-chain's `o?.[sym]`).
      if (L.sharedDynamic && !L.engine) {
        const rIr = L.mapTypeOf(L.typeOf(expr.expression));
        if (rIr === null || rIr.kind === "dyn" || rIr.kind === "jsval") {
          const recv = asDynOperand(L.lowerExpr(expr.expression));
          const key = recv.type.kind === "dyn" ? symbolKeyOf(L, expr.argumentExpression) : null;
          if (key !== null) {
            const opt = chainPending(L, expr.expression);
            return L.maybeNarrow(
              checkedDynKeyGet(L, { kind: "dynKeyGet", key, ...(opt ? { optional: true as const } : {}), value: recv, type: DYN, loc: locOf(expr) }),
              expr,
            );
          }
        }
      }
      L.unsupported(
        "SC1090",
        expr,
        "symbol-keyed property access outside class fields keyed by a module-level `const k = Symbol('desc')` (static shapes have no symbol-keyed storage)",
      );
    }
    // A never-tainted JS receiver type (neverTaintedJsType — `cmd[1]` on
    // `const cmd = ['pwd', []]`, whose binding lowered checked-dynamic)
    // dispatches as unmapped so the dyn-receiver branch below reads
    // through the checked-dynamic tree instead of dynChecking into never's f64 residue.
    const receiverIr = neverTaintedJsType(L, expr.expression, L.typeOf(expr.expression))
      ? null
      : L.mapTypeOf(L.typeOf(expr.expression));
    // U2: a typed array or tuple read with a key on the dynamic arm reads
    // off the array's live view (dyn-arm-keyed.ts).
    if (receiverIr !== null && armKeyedRead(L, expr)) {
      return islandElementRead(L, expr, L.jsvalIn(L.lowerExpr(expr.expression), expr.expression));
    }
    if (receiverIr?.kind === "jsval" || (L.sharedDynamic && isArrayNarrowed(L, expr.expression))) {
      // Dispatch follows the RUNTIME world (383(d)): a checker-'any'
      // receiver whose value LOWERED checked-dynamic (`bag.list[0]` where
      // bag.list is a routed keyed read off a wrapped island value) takes
      // the dyn keyed read below — the routed JSVAL arm reads the real
      // engine element; a jsval-lowered receiver keeps the island read.
      const recv = lowerReceiver(L, expr.expression);
      if (recv.type.kind !== "dyn") return islandElementRead(L, expr, recv);
      // An `ArrayLike<T>` member's dyn slot (`parts.positions[i]`): the
      // value is the caller's array or typed array itself, read as the
      // parameter of that type reads it (an index past the end is
      // undefined, as in Node; types/array-like.ts).
      if (isArrayLikeMember(L, expr.expression)) return islandElementRead(L, expr, L.jsvalIn(recv, expr.expression));
      const rawKey = L.lowerExpr(expr.argumentExpression);
      // One world in JS sources (U1b): bool and dynamic keys stringify
      // (ToPropertyKey), exactly the checked-dynamic receiver branch below.
      const jsKeys = L.sharedDynamic && isJsSourceFile(expr.getSourceFile());
      const key: IrExpr | null =
        rawKey.type.kind === "string"
          ? rawKey
          : rawKey.type.kind === "f64" || (jsKeys && (rawKey.type.kind === "bool" || rawKey.type.kind === "dyn"))
            ? { kind: "toString", operand: rawKey, type: STRING, loc: rawKey.loc }
            : null;
      if (key) {
        const opt = chainPending(L, expr.expression);
        return L.maybeNarrow(
          checkedDynKeyGet(L, { kind: "dynKeyGet", ...(opt ? { key, optional: true as const } : { key: lateKey(key) }), value: recv, type: DYN, loc: locOf(expr) }),
          expr,
        );
      }
    }
    // Typed-array element read `b[i]` — like arrayGet with a scalar
    // result; any invalid index traps (the array discipline; JS would
    // read undefined — divergence 4's policy).
    if (receiverIr?.kind === "bytes") {
      const recv = L.lowerExpr(expr.expression);
      // A typed-array .d.ts surface whose VALUE is an island handle
      // (`data()[0]` on a declared Uint8Array return — call results only
      // exit primitives eagerly): the engine element read, exiting at the
      // declared number type.
      if (recv.type.kind === "jsval") return islandElementRead(L, expr, recv);
      const index = wideIndex(L, L.lowerExpr(expr.argumentExpression));
      if (index.type.kind !== "f64") {
        L.unsupported("SC1090", expr.argumentExpression, "indexing with non-number keys");
      }
      return { kind: "bytesIntrinsic", method: "get", receiver: recv, args: [index], type: F64, loc: locOf(expr) };
    }
    // Tuple element read `t[0]`: a positional-field read of the tuple's
    // record shape — LITERAL indices only (the checker's per-index types
    // are what make the read honest; a dynamic index over a heterogeneous
    // shape has no single element type). Narrows like any field read.
    if (receiverIr?.kind === "record") {
      const shape = L.shapes.get(receiverIr.shapeId);
      if (shape?.tuple) {
        const obj = L.lowerExpr(expr.expression);
        // A tuple-typed .d.ts surface whose VALUE is an island handle
        // (`pair()[0]` on a declared `[number, string]` return — the
        // anonymous tuple type has no npm symbol, so the checker maps it
        // structurally while the call result stays an engine array): the
        // read rides engine ops, exiting at the declared per-index type
        // like the array path.
        if (obj.type.kind === "jsval") return islandElementRead(L, expr, obj);
        // A JS rest parameter the CONTEXT types as a tuple (`(...a) =>
        // a[0]` passed to reduce: tsc spreads the slot's parameter list
        // into the rest binding) while its VALUE is the dyn rest array:
        // the read goes through the checked-dynamic keyed read, like any
        // dyn receiver.
        if (obj.type.kind === "dyn") {
          const rawKey = L.lowerExpr(expr.argumentExpression);
          const key: IrExpr | null =
            rawKey.type.kind === "string"
              ? rawKey
              : rawKey.type.kind === "f64"
                ? { kind: "toString", operand: rawKey, type: STRING, loc: rawKey.loc }
                : null;
          if (key) return checkedDynKeyGet(L, { kind: "dynKeyGet", key, value: obj, type: DYN, loc: locOf(expr) });
        }
        // A list under a tuple type, by a cast or a type guard: the list's own
        // element (GH #1318).
        const list = listUnderTupleRecv(L, expr.expression, obj, expr.questionDotToken !== undefined);
        if (list !== null) {
          return listElementRead(L, expr, list, listUnderTuple(L, expr, list.type, receiverIr, shape));
        }
        const idx = tupleLiteralIndex(expr.argumentExpression);
        const union = idx === null ? tupleUnionIndices(L, expr.argumentExpression, shape) : null;
        if (union !== null) return lowerTupleUnionRead(L, expr, obj, shape, union);
        const every = idx === null ? tupleNumberIndices(L, expr.argumentExpression, shape) : null;
        if (every !== null) return lowerTupleNumberRead(L, expr, obj, shape, every);
        if (idx === null) {
          L.unsupported(
            "SC1090",
            expr.argumentExpression,
            tupleIndexRefusal(expr.argumentExpression),
          );
        }
        const fieldType = shape.fields.find((f) => f.name === String(idx))?.type;
        if (fieldType === undefined) L.badType(expr, L.typeOf(expr)); // OOB smuggled past tsc
        const get: IrExpr = {
          kind: "recordGet",
          obj,
          shapeId: receiverIr.shapeId,
          field: String(idx),
          single: true,
          type: fieldType,
          loc: locOf(expr),
        };
        return L.maybeNarrow(get, expr);
      }
      if (shape && !shape.tuple) {
        // A record-typed .d.ts surface whose VALUE is an island handle
        // (`headers()["x-id"]` on a declared `Record<string, string>`
        // return — the stdlib alias maps structurally while the call
        // result stays an engine object): the read rides engine ops with
        // the declared-value exit, never a recordKeyGet over a jsval.
        const obj = L.lowerExpr(expr.expression);
        if (obj.type.kind === "jsval") return islandElementRead(L, expr, obj);
        return L.lowerRecordKeyRead(expr, receiverIr.shapeId, shape);
      }
    }
    // `pkg["k"]` / `scripts[name]` / `scopeMatch[1]` on a dyn receiver (a
    // JSON.parse result): the dyn keyed read, exactly the dot form.
    // NUMBER-typed indices convert through ToString first — JS property
    // keys are strings, and the canonical number text answers array
    // indices in the helper (fractions, negatives, and NaN read as
    // absent keys, exactly JS). An UNMAPPABLE checker type takes the
    // same path when the receiver LOWERS dyn
    // (`pkg.workspaces.packages["0"]` — the lowering world types the
    // unknown-rooted chain `any`); a non-dyn lowering falls through to
    // the fences below (re-lowering is pure IR construction).
    if (receiverIr?.kind === "dyn" || receiverIr === null) {
      const obj = L.lowerExpr(expr.expression);
      if (obj.type.kind === "dyn") {
        const rawKey = L.lowerExpr(expr.argumentExpression);
        // Number, bool, and DYN keys stringify (ToPropertyKey) — the
        // dyn-keyed read `catchWarning[warning.name]` where the property
        // chain itself lowered dyn.
        const key: IrExpr | null =
          rawKey.type.kind === "string"
            ? rawKey
            : rawKey.type.kind === "f64" || rawKey.type.kind === "bool" || rawKey.type.kind === "dyn"
              ? { kind: "toString", operand: rawKey, type: STRING, loc: rawKey.loc }
              : null;
        if (key) {
          const opt = chainPending(L, expr.expression);
          return L.maybeNarrow(
            checkedDynKeyGet(L, { kind: "dynKeyGet", ...(opt ? { key, optional: true as const } : { key: lateKey(key) }), value: obj, type: DYN, loc: locOf(expr) }),
            expr,
          );
        }
      }
      // A checker-`any` receiver that LOWERS to a static ARRAY
      // (`pm.split("@")[0]` — the dyn-receiver string machinery answers
      // string[]): the element read rides the ordinary array path on the
      // lowered value (invalid indices trap, divergence 4's policy).
      if (obj.type.kind === "array") {
        const index = L.lowerExpr(expr.argumentExpression);
        if (index.type.kind === "f64") {
          return L.maybeNarrow(
            { kind: "arrayGet", arr: obj, index, type: obj.type.elem, loc: locOf(expr) },
            expr,
          );
        }
      }
    }
    // `env[key]` on a UNION of record shapes (`ProcessEnv | Record<string,
    // string>` — the env-bag parameter pattern): the per-arm keyed read,
    // joined exactly like the dot form (lowerUnionProperty's keyed path).
    if (receiverIr?.kind === "union") {
      const value = L.lowerExpr(expr.expression);
      if (value.type.kind === "union") {
        // A chain's finished value has lost which step its undefined came
        // from: the read is the chain's tail (lowerUnionProperty's rule).
        if (L.unions.get(value.type.unionId)?.arms.some(isUnitType) && chainPending(L, expr.expression)) return L.lowerOptionalChain(expr);
        // A union of arrays: the arm the value holds answers, and a unit
        // arm is Node's TypeError.
        const key = L.lowerExpr(expr.argumentExpression);
        const read = key.kind === "strLit" && key.value === "length" ? "length" : tupleLiteralIndex(expr.argumentExpression);
        const au = arrayUnionAt(L, expr.expression, value.type, read);
        if (au !== null) {
          if (read === "length") return arrayUnionLength(L, au, value, locOf(expr));
          const index = wideIndex(L, key);
          if (index.type.kind === "f64") return L.maybeNarrow(arrayUnionGet(L, au, value, index, locOf(expr)), expr);
        }
        if (key.type.kind === "string") {
          const lit = ts.isStringLiteral(expr.argumentExpression)
            ? expr.argumentExpression.text
            : null;
          const keyed = lowerUnionKeyedRead(L, expr, value.type.unionId, value, key, lit);
          if (keyed) return L.maybeNarrow(keyed, expr);
        }
        // `u?.split(":")[0]` — a NUMBER index over an undefined-armed
        // array union: the array arm answers its element (invalid indices
        // trap — divergence 4's policy), unit arms have no answer, as in
        // lowerUnionKeyedRead. Every non-unit arm must be the same array
        // type.
        if (key.type.kind === "f64") {
          const def = L.unions.get(value.type.unionId);
          const arrArms = def?.arms.filter((a) => a.kind === "array") ?? [];
          if (
            def &&
            arrArms.length > 0 &&
            def.arms.every((a) => a.kind === "array" || isUnitType(a)) &&
            arrArms.every((a) => typeEquals(a, arrArms[0]!))
          ) {
            const elem = (arrArms[0] as IrType & { kind: "array" }).elem;
            const hasUnit = def.arms.some(isUnitType);
            const t = !hasUnit
              ? elem
              : elem.kind === "union"
                ? L.withUndefinedArmOf(elem)
                : L.withUndefinedArm(elem);
            if (t) {
              return L.maybeNarrow(
                { kind: "unionKeyGet", unionId: value.type.unionId, key, value, type: t, loc: locOf(expr) },
                expr,
              );
            }
          }
        }
      }
    }
    if (receiverIr?.kind !== "array") {
      if (receiverIr?.kind === "string") {
        // `s[i]` with a number index reads a UTF-16 code unit — charAt's
        // exact job (the UTF-16-exact runtime). Without
        // noUncheckedIndexedAccess the checker types the read `string`,
        // and charAt's "" is the only string-typed answer for an
        // out-of-range or fractional index where JS reads `undefined` —
        // SEMANTICS.md documents the divergence; in-range integer reads
        // (the loop pattern) are JS-exact. Under noUncheckedIndexedAccess
        // the read types `string | undefined`, which charAt cannot honor —
        // fenced.
        const index = L.lowerExpr(expr.argumentExpression);
        // Under noUncheckedIndexedAccess the read types `string | undefined`:
        // with undefined-capable string slots (Unit U, S119) the charAt read
        // below already answers `undefined` past the end, so it is the same
        // read the array element path gives `T | undefined` reads (the
        // element type, its out-of-range answer undefined).
        const readTs = L.typeOf(expr);
        const uncheckedString =
          readTs.isUnionType() &&
          readTs.getTypes().every((p) => (p.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.String)) !== 0) &&
          readTs.getTypes().some((p) => (p.flags & ts.TypeFlags.Undefined) !== 0);
        if (index.type.kind === "f64" && (uncheckedString || L.mapTypeOf(readTs)?.kind === "string")) {
          const rawRecv = L.lowerExpr(expr.expression);
          // Unit U (SEMANTICS.md S119): past the end, a fraction or NaN
          // names no element — `undefined`, charAt's "" is its own.
          const wholeLit = index.kind === "numLit" && Number.isInteger(index.value);
          const fromLength = isLengthConstant(index);
          const loc = locOf(expr);
          return heldFirst(L, rawRecv, [index], "%string", loc, (r) =>
            bindOnce(L, index, loc, (i) => {
              const recv = undefIndexRecv(L, r, index.kind === "numLit" || fromLength ? index : i, loc);
              return {
                kind: "strIntrinsic", method: "charAt", receiver: recv, args: [i],
                undefOob: wholeLit ? "at" : "index", ...(fromLength && { wholeIndex: index }), type: STRING, loc,
              };
            }),
          );
        }
        L.unsupported(
          "SC1090",
          expr,
          "string indexing with this index/result shape (a number index typed 'string' lowers to charAt; " +
            "use .charAt(i) under noUncheckedIndexedAccess)",
        );
      }
      L.unsupported("SC1090", expr, "element access on non-array values");
    }
    let arr = L.lowerExpr(expr.expression);
    // The checker sees an array but the VALUE is an island handle (an
    // array-typed .d.ts surface: `parts()[0]` on a declared `string[]`
    // return, `issue.path[0]` on a declared member — arrays never exit
    // eagerly, so the call/member read stays jsval): the read rides
    // engine ops with the declared-element exit, never a static arrayGet
    // over a jsval (the validator ICE).
    if (arr.type.kind === "jsval") return islandElementRead(L, expr, arr);
    // The checker sees an array but the VALUE lowered checked-dynamic (a
    // jsdoc-typed default export from a .js module — signature 14): the
    // read rides the dynCheck boundary when the array shape is one the checked-dynamic tree
    // can validate, and fences by name when it is not — an arrayGet over a
    // dyn receiver is never emitted (the validator ICE).
    if (arr.type.kind === "dyn") {
      if (isJsonSafeType(receiverIr, (id) => L.shapes.get(id), (id) => L.unions.get(id))) {
        arr = { kind: "dynCheck", value: arr, type: receiverIr, loc: locOf(expr) };
      } else if (L.sharedDynamic && receiverIr.kind === "array" && (viewableClass(L, receiverIr.elem) !== null ||
          (receiverIr.elem.kind === "union" && (L.unions.get(receiverIr.elem.unionId)?.arms ?? []).some((a) => viewableClass(L, a) !== null)))) {
        // A JS array of class instances the lowering holds dynamic (`const
        // bag = []` then pushes): the element read is the dynamic read, and
        // the instance comes back out of its view where typed code needs it.
        const loc = locOf(expr);
        const idx = L.jsvalLiftExpr(L.lowerExpr(expr.argumentExpression), loc);
        const read: IrExpr = { kind: "jsOp", op: "getIdx", args: [{ kind: "jsMarshal", value: arr, type: JSVAL, loc }, idx], type: JSVAL, loc };
        const elemT = L.mapTypeOf(L.typeOf(expr)) ?? receiverIr.elem;
        const out = L.coerceToExpected(read, elemT);
        return typeEquals(out.type, elemT) ? out : read;
      } else {
        L.unsupported(
          "SC1090",
          expr,
          `element access on checked-dynamic values with '${L.fmt(receiverIr)}' elements`,
        );
      }
    }
    return listElementRead(L, expr, arr, receiverIr.elem);
  }

/** `arr[i]`, `arr` the lowered receiver of `expr` and `declared` the element
   * type the checker gives it. */
  function listElementRead(L: Lowerer, expr: ts.ElementAccessExpression, arr: IrExpr, declared: IrType): IrExpr {
    let index = wideIndex(L, L.lowerExpr(expr.argumentExpression));
    if (index.type.kind === "string" && forInArrayKey(L, expr.argumentExpression)) {
      index = { kind: "libCall", fn: "num.fromString", args: [index], type: F64, loc: index.loc };
    }
    if (index.type.kind !== "f64") {
      L.unsupported("SC1090", expr.argumentExpression, "indexing with non-number keys");
    }
    // The LOWERED receiver's element type wins over the checker's when
    // both are arrays: a spoke result can be more precise than the
    // declared surface (emitter.listeners() answers the event's tuple
    // signature where the .d.ts says Function[], which would flatten the
    // element to a zero-parameter closure).
    const elemT = arr.type.kind === "array" ? arr.type.elem : declared;
    // --npm-static package files: the OOB-SAFE read (elem | undefined)
    // for the LAST-ELEMENT idiom — indexing a fresh slice() result
    // (commander's `registeredArguments.slice(-1)[0]` probe), where the
    // trap divergence would fire on working Node code and the fresh
    // array's read can only be a probe. General indexed reads keep the
    // documented trap (their results feed writes and member reads whose
    // lowerings need the plain element).
    if (
      arr.type.kind === "array" &&
      arr.kind === "arrIntrinsic" &&
      arr.method === "slice" &&
      npmStaticPackageOfPath(expr.getSourceFile().fileName) !== null
    ) {
      const safe = lowerNpmStaticSafeIndexRead(L, arr as IrExpr & { type: { kind: "array" } }, index, locOf(expr));
      if (safe) return safe;
    }
    // A union-element read narrows like an identifier when the checker has
    // narrowed THIS occurrence (`if (a[0] !== undefined) use(a[0])` — tsc
    // narrows literal-index element accesses).
    return L.maybeNarrow(
      { kind: "arrayGet", arr: arr.type.kind === "array" ? undefIndexRecv(L, arr, index, locOf(expr)) : arr, index, type: elemT, loc: locOf(expr) },
      expr,
    );
  }

/** `o[k]` where the RECEIVER is an island value — a jsval-mapped checker
   * type, or an array/tuple-typed .d.ts surface whose lowered value is a
   * handle. The key marshals in (any JS key kind — the engine does its
   * own ToPropertyKey) and the result stays island, EXCEPT when the
   * checker declares the element a primitive (`parts()[0]` on a declared
   * `string[]`): those exit eagerly to the static type, exactly the
   * island property-read rule (trust-but-verify — a lying declaration
   * throws the catchable TypeError; tsc puts the `| undefined` of a
   * short-circuiting chain on the OUTERMOST expression, so chain tails
   * never map primitive here). Chain-handled reads (`v?.[0]`) stay jsval
   * — the chain's unit path is the engine's undefined. */
  function islandElementRead(L: Lowerer, expr: ts.ElementAccessExpression, obj: IrExpr): IrExpr {
    const loc = locOf(expr);
    const key = L.jsvalIn(L.lowerExpr(expr.argumentExpression), expr.argumentExpression);
    // One world (U1a, SEMANTICS.md S015): a keyed read that misses on a key
    // naming an inherited member ends at a named fence instead of the
    // own-only `undefined`. That fence answers only a STRING key, so a
    // typed number key (`xs[i]`, the `any[]` loop) is the plain keyed read:
    // the helper would answer it the same, after boxing the number and
    // turning it into a string (U8a, docs/design/u8-dynamic-speed.md §8);
    // the backend reads an island array's slot straight from the f64.
    const numKey = key.kind === "jsMarshal" && key.value.type.kind === "f64";
    const read: IrExpr = L.sharedDynamic && obj.type.kind === "jsval" && key.type.kind === "jsval" && !numKey
      ? { kind: "call", callee: inheritedKeyReadHelper(L, loc), args: [obj, key], type: JSVAL, loc }
      : { kind: "jsOp", op: "getIdx", args: [obj, key], type: JSVAL, loc };
    // GH #236: `e[1]` typed `never` by inference residue (an Object.entries
    // tuple over an object with no index signature) holds whatever the
    // object held — no eager exit to never's f64.
    if (!expr.questionDotToken && !neverResidueTsBinding(L, expr, L.typeOf(expr))) {
      const declared = L.mapTypeOf(L.typeOf(expr));
      if (
        declared &&
        (declared.kind === "f64" || declared.kind === "bool" || declared.kind === "string" ||
          (declared.kind === "bytes" && declared.elem === "u8"))
      ) {
        return { kind: "jsExit", value: read, type: declared, loc };
      }
    }
    return read;
  }

/** The element type of a list whose type says a tuple in `at`, an element read
   * or write of it. Refused by name unless each position the index may name has
   * that type. */
  export function listUnderTuple(L: Lowerer, at: ts.ElementAccessExpression, list: IrType & { kind: "array" }, tuple: IrType, shape: IrRecordShape): IrType {
    const idx = tupleLiteralIndex(at.argumentExpression);
    const named = idx === null ? shape.fields : shape.fields.filter((f) => f.name === String(idx));
    if (named.length === 0) L.badType(at, L.typeOf(at)); // OOB smuggled past tsc
    if (!named.every((f) => typeEquals(f.type, list.elem))) L.requireExactShape(at.expression, list, tuple);
    return list.elem;
  }

/** The literal index of a tuple access, or null when the expression isn't
   * a non-negative integer literal (parentheses tolerated — tsc's own
   * literal-index typing accepts them). */
  export function tupleLiteralIndex(node: ts.Expression): number | null {
    let e: ts.Expression = node;
    while (ts.isParenthesizedExpression(e)) e = e.expression;
    if (!ts.isNumericLiteral(e)) return null;
    const n = Number(e.text);
    return Number.isInteger(n) && n >= 0 ? n : null;
  }
