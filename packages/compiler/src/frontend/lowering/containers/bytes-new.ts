/* Constructing typed arrays and DataViews, including views over an
 * ArrayBuffer. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  ARRAYBUFFER_T,
  BOOL,
  BYTES_U8,
  bytesElemOfCtorName,
  bytesElemSize,
  F64,
  IrBytesElem,
  IrExpr,
  IrStmt,
  SrcLoc,
  arrayOf,
  bytesOf,
  typeEquals,
} from "../../../ir/nodes.js";
import { optionalNumber } from "../stdlib-members/shared.js";
import { argGuard } from "../exprs/literal-arg.js";
import { readLater } from "../exprs/operand-hold.js";
import { mayBeMissing, present } from "../exprs/present.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { isGlobalUndefined, isUndefExpr, mayHoldSlotUndef, undefElse } from "../exprs/undef-values.js";
import { locOf } from "../../program.js";
import { typedNewCrossKind } from "../typed-ctor-value.js";

/* ── typed arrays / Buffer ─────────────────────────────────────────────── */

/** The element kind of a typed-array constructor with a runtime
 * representation on this lane, by lib interface name: Float64Array only on
 * the WasmGC lanes (frontend/types/map-type-stdlib.ts maps it there alone). The other
 * TypedArray flavors (Int8Array, DataView, ...) are undefined and fall
 * through to the generic stdlib-constructor fence. */
export function bytesCtorElem(L: Lowerer, name: string): IrBytesElem | undefined {
  const elem = bytesElemOfCtorName(name);
  return elem === "f64" && !L.sharedDynamic ? undefined : elem;
}

/** `new Uint8Array(...)` / `new Uint32Array(...)` / `new Float32Array(...)`
   * (stdlib provenance — a user's own class with the name resolves through
   * classBySymbol). Lowered argument shapes: none (empty), a length
   * (zero-filled; ToIndex at runtime — invalid lengths throw Node's
   * RangeError), a same-kind typed array or Buffer (an independent COPY —
   * the readFile chain's `new Uint8Array(await readFile(p))`), a number[]
   * literal (element-coerced; its contextual type is the lib's
   * ArrayLike/Iterable union, which cannot map — the Set-seed pattern), or
   * a number[]-typed value. ArrayBuffer/view forms are fenced: scriptc
   * typed arrays own their storage. Null when this isn't a stdlib
   * typed-array construction. */
  export function lowerBytesNew(L: Lowerer, expr: ts.NewExpression, symbol: ts.Symbol | null | undefined): IrExpr | null {
    if (symbol && symbol.name === "DataView" && L.isStdlibSymbol(symbol)) {
      return lowerDataViewNew(L, expr);
    }
    // `new ArrayBuffer(n)` as a VALUE (WasmGC lanes; docs/design/
    // arraybuffer.md): zeroed storage of ToIndex(n) bytes, or Node's
    // "Invalid array buffer length" RangeError. The resizable form (an
    // options bag) keeps a named fence.
    if (symbol && symbol.name === "ArrayBuffer" && L.isStdlibSymbol(symbol) && L.sharedDynamic) {
      const loc = locOf(expr);
      const args = expr.arguments ?? [];
      if (args.length > 1 || args.some(ts.isSpreadElement)) {
        L.noLowering(
          "new ArrayBuffer with a maxByteLength options bag (a resizable buffer)",
          expr,
          "resizable buffers (maxByteLength, resize, transfer) have no lowering; new ArrayBuffer(n) does",
        );
      }
      const n: IrExpr = args.length === 0 ? { kind: "numLit", value: 0, type: F64, loc } : L.lowerExprExpecting(args[0]!, F64);
      if (n.type.kind !== "f64") {
        L.noLowering(`new ArrayBuffer of '${L.fmt(n.type)}' values`, args[0]!, "the byte length must be a number");
      }
      return { kind: "libCall", fn: "ab.new", args: [n], type: ARRAYBUFFER_T, loc };
    }
    const elem = symbol ? bytesCtorElem(L, symbol.name) : undefined;
    if (!elem || !symbol || !L.isStdlibSymbol(symbol)) return null;
    const name = symbol.name;
    const type = bytesOf(elem);
    const loc = locOf(expr);
    const args = expr.arguments ?? [];
    if (args.length === 0) return { kind: "bytesNew", source: null, bytesKind: "Uint8Array", type, loc };
    // `new T(ab, byteOffset?, length?)` over an ArrayBuffer VALUE (WasmGC
    // lanes; docs/design/arraybuffer.md step 2): a view sharing ab's
    // storage, V8's RangeErrors for the indices.
    const viewed = arrayBufferView(L, args, `new ${name}`, (a) => ({ kind: "libCall", fn: "ab.view", args: a, type, loc }));
    if (viewed) return viewed;
    if (args.length === 1 && !ts.isSpreadElement(args[0]!)) {
      const argNode = args[0]!;
      if (ts.isArrayLiteralExpression(argNode) && !argNode.elements.some(ts.isSpreadElement)) {
        const elems = argNode.elements.map((el) => L.lowerExprExpecting(el, F64));
        const seed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(F64), loc };
        return { kind: "bytesNew", source: seed, bytesKind: "Uint8Array", type, loc };
      }
      // The SYNTACTIC `new T(new ArrayBuffer(n))` and `new T(new
      // SharedArrayBuffer(n))` forms — fresh-buffer construction (the
      // shared spelling is the Atomics.wait sleep idiom's). The buffer
      // never exists as a value: n must be a byte-length LITERAL divisible
      // by the element size (tsc would admit any number; a bad one is
      // Node's RangeError — rejected at compile time instead of
      // half-lowering), and the whole expression is a zero-filled typed
      // array of n/elemSize elements. Erasing the buffer is exact: nothing
      // else can ever reference it, so neither sharing (scriptc has no
      // threads) nor aliasing is observable — SEMANTICS.md documents the
      // stance. The RESIZABLE form (a maxByteLength options bag) fences by
      // name: resize needs the buffer to exist as a value, and none does.
      if (
        ts.isNewExpression(argNode) &&
        ts.isIdentifier(argNode.expression) &&
        (argNode.expression.text === "ArrayBuffer" ||
          argNode.expression.text === "SharedArrayBuffer") &&
        L.isStdlibSymbol(L.resolveValueSymbol(argNode.expression) ?? undefined)
      ) {
        const bufCtor = argNode.expression.text;
        if ((argNode.arguments?.length ?? 0) > 1) {
          L.noLowering(
            `new ${name} over a resizable ${bufCtor}`,
            argNode,
            "a maxByteLength options bag makes the buffer resizable, and resizing needs the buffer " +
              "to exist as a runtime value — no free-standing ArrayBuffer value exists (the buffer here " +
              "erases into the view): drop the options bag",
          );
        }
        const elemSize = bytesElemSize(elem);
        const lenArg = argNode.arguments?.length === 1 ? argNode.arguments[0] : undefined;
        const lenT = lenArg ? L.typeOf(lenArg) : null;
        const byteLen = lenT?.isNumberLiteralType() ? lenT.value : null;
        if (byteLen === null || byteLen % elemSize !== 0 || byteLen < 0) {
          L.noLowering(
            `new ${name} over this ${bufCtor}`,
            argNode,
            `the byte length must be a number literal divisible by ${elemSize} — new ${name}(new ${bufCtor}(${elemSize}))`,
          );
        }
        const count: IrExpr = { kind: "numLit", value: byteLen / elemSize, type: F64, loc };
        return lengthChecked(L, lenArg!, byteLen, bufCtor, { kind: "bytesNew", source: count, bytesKind: "Uint8Array", type, loc });
      }
      const src = L.lowerExpr(argNode);
      if (
        src.type.kind === "f64" ||
        typeEquals(src.type, type) ||
        (src.type.kind === "array" && src.type.elem.kind === "f64")
      ) {
        const copy = (source: IrExpr): IrExpr => ({ kind: "bytesNew", source, bytesKind: "Uint8Array", type, loc });
        // GH #1199 (SEMANTICS.md S119): `new T(undefined)` is an empty one.
        return src.type.kind === "array" && mayBeMissing(L, src) ? undefElse(L, src, loc, () => copy({ kind: "numLit", value: 0, type: F64, loc }), copy) : copy(src);
      }
      if (src.type.kind === "bytes") {
        // Item 10: a 32-bit source converts on the one-world lanes.
        const crossed = typedNewCrossKind(L, type, src, loc);
        if (crossed !== null) return crossed;
        L.noLowering(
          `new ${name} over a '${L.fmt(src.type)}'`,
          argNode,
          "cross-kind typed-array conversion has no lowering — copy element by element",
        );
      }
      L.noLowering(
        `new ${name} over '${L.fmt(src.type)}' values`,
        argNode,
        `supported: new ${name}(), (length), (typedArray) — always a copy — or (number[]); ` +
          "ArrayBuffers and views do not exist here (narrow unions first)",
      );
    }
    L.noLowering(
      `new ${name} with ${args.length} arguments`,
      expr,
      `supported: new ${name}(), (length), (typedArray), or (number[])`,
    );
  }

/** A view construction over an ArrayBuffer VALUE (WasmGC lanes): the
 * `(ab, byteOffset?, length?)` arguments lowered to `[ab, offset,
 * hasLength, length]` and handed to `build` — or null when the first
 * argument is not an ArrayBuffer. An omitted or undefined offset is 0
 * (ToIndex(undefined); an undefined slot's NaN pattern reads 0 the same
 * way); an omitted or undefined length is absent — a `number | undefined`
 * length tests its slot at runtime (the arguments bind in order first). A
 * non-number index refuses by name. */
export function arrayBufferView(L: Lowerer, args: readonly ts.Expression[], what: string, build: (args: IrExpr[]) => IrExpr): IrExpr | null {
  if (!L.sharedDynamic || args.length < 1 || args.length > 3 || args.some(ts.isSpreadElement)) return null;
  if (L.mapTypeOf(L.typeOf(args[0]!))?.kind !== "arraybuffer") return null;
  const ab = L.lowerExpr(args[0]!);
  if (ab.type.kind !== "arraybuffer") return null;
  const loc = locOf(args[0]!);
  const refuse = (node: ts.Expression, label: string): never =>
    L.noLowering(
      `${what} over an ArrayBuffer with a ${label} of type '${L.checker.typeToString(L.typeOf(node))}'`,
      node,
      `the ${label} must be a number (or omitted)`,
    );
  const stmts: IrStmt[] = [];
  const bind = (e: IrExpr, tag: string): IrExpr => {
    const now = readLater(L, e, stmts, loc);
    if (now !== null) return now;
    const t = L.declareHiddenLocal(tag, e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  const abRef = bind(ab, "%abv.b");
  const ix = viewIndexArgs(L, args[1], args[2], bind, refuse, loc);
  const hasLen: IrExpr = ix.hasLen === "absent" || ix.hasLen === "present"
    ? { kind: "boolLit", value: ix.hasLen === "present", type: BOOL, loc }
    : ix.hasLen;
  const result = build([abRef, ix.off, hasLen, ix.len]);
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: result.type, loc };
}

/** A view construction's `(byteOffset?, length?)` arguments, evaluated in
 * order through `bind`: the offset with undefined (compile-time or at run
 * time) as 0 — ToIndex(undefined); the length "absent" (omitted or the
 * undefined literal), "present" (a number that cannot hold undefined), or
 * a runtime test (a `number | undefined` value: an undefined length is an
 * absent one, Node's rule) — `len` then reads 0 where it is absent. */
function viewIndexArgs(
  L: Lowerer,
  offNode: ts.Expression | undefined,
  lenNode: ts.Expression | undefined,
  bind: (e: IrExpr, tag: string) => IrExpr,
  refuse: (node: ts.Expression, label: string) => never,
  loc: SrcLoc,
): { off: IrExpr; hasLen: "absent" | "present" | IrExpr; len: IrExpr } {
  const zero: IrExpr = { kind: "numLit", value: 0, type: F64, loc };
  const off = bind(offNode === undefined ? zero : (optionalNumber(L, offNode, zero) ?? refuse(offNode, "byte offset")), "%abv.o");
  if (lenNode === undefined || isGlobalUndefined(L, lenNode)) return { off, hasLen: "absent", len: zero };
  const v = L.lowerExpr(lenNode);
  if (v.type.kind === "f64") {
    const len = bind(v, "%abv.n");
    return { off, hasLen: mayHoldSlotUndef(len) ? isUndefExpr(len, true, loc) : "present", len };
  }
  if (v.type.kind === "union") {
    const unionId = v.type.unionId;
    const arms = L.unions.get(unionId)?.arms ?? [];
    const undefTag = arms.findIndex((a) => a.kind === "undefinedT");
    if (arms.length !== 2 || undefTag < 0 || !arms.some((a) => a.kind === "f64")) refuse(lenNode, "length");
    const ref = bind(v, "%abv.n");
    return {
      off,
      hasLen: { kind: "unionIsTag", unionId, tag: undefTag, negated: true, value: ref, type: BOOL, loc },
      len: { kind: "nullish", left: ref, right: zero, type: F64, loc },
    };
  }
  return refuse(lenNode, "length");
}

/** `dataViewNew` over a lowered receiver and the source's `(byteOffset?,
 * byteLength?)`: a length that may be undefined at run time passes its
 * runtime presence as a third argument (WasmGC lanes; the C lanes refuse
 * it by name). `viewed` makes the typed array of an ArrayBuffer that may be
 * missing, which Node looks at once the other arguments have run. */
function dataViewNewOf(L: Lowerer, receiver: IrExpr, rest: readonly ts.Expression[], loc: SrcLoc, viewed: (buffer: IrExpr) => IrExpr = (x) => x): IrExpr {
  const stmts: IrStmt[] = [];
  const bind = (e: IrExpr, tag: string): IrExpr => {
    const now = readLater(L, e, stmts, loc);
    if (now !== null) return now;
    const t = L.declareHiddenLocal(tag, e.type);
    stmts.push({ kind: "varDecl", localId: t.id, init: e, loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc };
  };
  const refuse = (node: ts.Expression, label: string): never =>
    L.noLowering(
      `new DataView with a ${label} of type '${L.checker.typeToString(L.typeOf(node))}'`,
      node,
      `the ${label} must be a number (or omitted)`,
    );
  const recv = bind(receiver, "%dv.r");
  const ix = viewIndexArgs(L, rest[0], rest[1], bind, refuse, loc);
  let args: IrExpr[];
  if (ix.hasLen === "absent") args = rest.length === 0 ? [] : [ix.off];
  else if (ix.hasLen === "present") args = [ix.off, ix.len];
  else {
    if (!L.sharedDynamic) refuse(rest[1]!, "byte length");
    args = [ix.off, ix.len, ix.hasLen];
  }
  const result: IrExpr = { kind: "bytesIntrinsic", method: "dataViewNew", receiver: viewed(recv), args, bytesKind: "DataView", type: BYTES_U8, loc };
  return stmts.length === 0 ? result : { kind: "seqExpr", stmts, result, type: BYTES_U8, loc };
}

/** `new DataView(x.buffer, byteOffset?, byteLength?)` (stdlib provenance).
   * The first argument must be the SYNTACTIC `.buffer` of a typed-array/
   * Buffer value — `x.buffer` names x's own storage (scriptc typed arrays
   * always own it whole, byteOffset 0), so the view construction takes x
   * itself as the receiver and no ArrayBuffer value ever exists.
   * byteOffset/byteLength are optional f64s (omitted args OMITTED, like
   * slice); bad indices THROW Node's RangeErrors catchably. The result is
   * a true borrowed view: reads and writes through it alias x. */
  function lowerDataViewNew(L: Lowerer, expr: ts.NewExpression): IrExpr {
    const loc = locOf(expr);
    const args = expr.arguments ?? [];
    const bufNode = args[0];
    if (!bufNode || args.length > 3 || args.some(ts.isSpreadElement)) {
      L.noLowering(
        `new DataView with ${args.length} arguments`,
        expr,
        "supported: new DataView(x.buffer), (x.buffer, byteOffset), or (x.buffer, byteOffset, byteLength)",
      );
    }
    // Over an ArrayBuffer VALUE (WasmGC lanes): the whole buffer as the
    // receiver — `x.buffer` and `new ArrayBuffer(n)` included.
    if (L.sharedDynamic && L.mapTypeOf(L.typeOf(bufNode))?.kind === "arraybuffer") {
      const ab = L.lowerExpr(bufNode);
      if (ab.type.kind === "arraybuffer") {
        const asView = (buffer: IrExpr): IrExpr => ({ kind: "libCall", fn: "ab.asView", args: [buffer], type: BYTES_U8, loc });
        if (!mayBeMissing(L, ab)) return dataViewNewOf(L, asView(ab), args.slice(1), loc);
        return dataViewNewOf(L, ab, args.slice(1), loc, (buffer) => asView(present(L, buffer, { after: "First argument to DataView constructor must be an ArrayBuffer" })));
      }
    }
    // The FRESH-BUFFER form: `new DataView(new ArrayBuffer(n), ...)` — the
    // buffer erases into the view (nothing else can ever reference it, so
    // the aliasing a shared buffer would exhibit is unobservable): the
    // view's storage is a fresh zero-filled n-byte allocation. n must be a
    // non-negative integer LITERAL (tsc admits any number; a fractional
    // one is ToIndex truncation nothing here implements). byteOffset and
    // byteLength keep their runtime Node-RangeError story. The RESIZABLE
    // form (a maxByteLength options bag) fences by name.
    if (
      ts.isNewExpression(bufNode) &&
      ts.isIdentifier(bufNode.expression) &&
      bufNode.expression.text === "ArrayBuffer" &&
      L.isStdlibSymbol(L.resolveValueSymbol(bufNode.expression) ?? undefined)
    ) {
      if ((bufNode.arguments?.length ?? 0) > 1) {
        L.noLowering(
          "new DataView over a resizable ArrayBuffer",
          bufNode,
          "a maxByteLength options bag makes the buffer resizable, and resizing needs the buffer " +
            "to exist as a runtime value — no free-standing ArrayBuffer value exists (the buffer here " +
            "erases into the view): drop the options bag",
        );
      }
      const lenArg = bufNode.arguments?.length === 1 ? bufNode.arguments[0] : undefined;
      const lenT = lenArg ? L.typeOf(lenArg) : null;
      const byteLen = lenT?.isNumberLiteralType() ? lenT.value : null;
      if (byteLen === null || !Number.isInteger(byteLen) || byteLen < 0) {
        L.noLowering(
          "new DataView over this ArrayBuffer",
          bufNode,
          "the byte length must be a non-negative integer literal — new DataView(new ArrayBuffer(8))",
        );
      }
      const count: IrExpr = { kind: "numLit", value: byteLen, type: F64, loc };
      const receiver = lengthChecked(L, lenArg!, byteLen, "ArrayBuffer", { kind: "bytesNew", source: count, bytesKind: "internal", type: BYTES_U8, loc });
      return dataViewNewOf(L, receiver, args.slice(1), loc);
    }
    const hint =
      "views compile over a typed array's own storage — new DataView(x.buffer, byteOffset?, byteLength?) " +
      "where x is a Uint8Array/Uint32Array/Float32Array/Buffer value — or a fresh buffer erased into " +
      "the view: new DataView(new ArrayBuffer(n), ...); free-standing ArrayBuffers have no representation";
    if (!ts.isPropertyAccessExpression(bufNode) || bufNode.name.text !== "buffer" || bufNode.questionDotToken) {
      L.noLowering("new DataView over this buffer expression", bufNode, hint);
    }
    const srcIr = L.mapTypeOf(L.typeOf(bufNode.expression));
    if (srcIr?.kind !== "bytes" || !L.isStdlibMember(bufNode)) {
      L.noLowering(
        `new DataView over '.buffer' of a '${L.checker.typeToString(L.typeOf(bufNode.expression))}'`,
        bufNode,
        hint,
      );
    }
    const receiver = lowerMemberRecv(L, bufNode);
    return dataViewNewOf(L, receiver, args.slice(1), loc);
  }

/** `made`, a fresh buffer of the byte length `len`'s literal type names,
 * after the length's check where the text does not prove it (SEMANTICS.md
 * S162 item 8): the length is evaluated, and any other value stops by
 * name before the buffer is made (Node would make another length, or
 * throw its RangeError). */
function lengthChecked(L: Lowerer, len: ts.Expression, byteLen: number, ctor: string, made: IrExpr): IrExpr {
  const guard = argGuard(L, len, [byteLen], `the byte length of new ${ctor}`);
  if (guard === null) return made;
  return { kind: "seqExpr", stmts: [...guard.bind, ...guard.check], result: made, type: made.type, loc: made.loc };
}
