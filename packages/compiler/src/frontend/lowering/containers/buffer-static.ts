/* Buffer's static methods (alloc, from, concat and friends). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, BYTES_U8, DYN, F64, IrExpr, IrType, STRING, SrcLoc, arrayOf, typeEquals } from "../../../ir/nodes.js";
import { present } from "../exprs/present.js";
import { lowerMemberRecv } from "../exprs/undef-guards.js";
import { zeroText } from "./missing-fill.js";
import { undefElse, isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { locOf } from "../../program.js";
import { typeKey } from "../../../ir/nodes.js";
import { withEsFnName } from "../fn-names.js";
import { bufEncoding, type BufEnc } from "./buf-encoding.js";
import { guardedOperands } from "../exprs/literal-arg.js";
import { arrayBufferView } from "./bytes-new.js";
import { checkedBufferSize } from "./node-validators.js";

/** The Buffer statics — `Buffer.from(...)`, `Buffer.alloc(n)`,
   * `Buffer.concat(list)`, `Buffer.isBuffer(x)` — on THE stdlib Buffer
   * global (name + provenance; fallback and @types/node alike). Null when
   * the callee isn't a Buffer-static access. */
  export function lowerBufferStaticCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken || access.questionDotToken) return null;
    if (!L.isStdlibGlobal(access.expression, "Buffer")) return null;
    const member = access.name.text;
    const loc = locOf(call);
    const args = call.arguments;
    if (member === "from") {
      // Buffer.from(ab[, byteOffset[, length]]) over an ArrayBuffer VALUE
      // (WasmGC lanes): Node's fromArrayBuffer — a u8 view sharing ab's
      // storage, ERR_BUFFER_OUT_OF_BOUNDS for the indices.
      const viewed = arrayBufferView(L, args, "Buffer.from", (a) => ({ kind: "libCall", fn: "ab.bufferFrom", args: a, type: BYTES_U8, loc }));
      if (viewed) return viewed;
      // Buffer.from(x.buffer[, byteOffset[, length]]): a u8 VIEW sharing
      // x's storage (Node shares the ArrayBuffer; length is in BYTES).
      // The first argument must be the SYNTACTIC `.buffer` of a typed
      // array — the DataView peel — and the construction rides the same
      // dataViewNew intrinsic (offset/length validation throws Node's
      // DataView-shaped RangeErrors; valid indices behave exactly).
      if (
        args.length >= 1 && args.length <= 3 && !args.some(ts.isSpreadElement) &&
        ts.isPropertyAccessExpression(args[0]!) && args[0].name.text === "buffer"
      ) {
        const srcNode = args[0].expression;
        const srcIr = L.mapTypeOf(L.typeOf(srcNode));
        if (srcIr?.kind === "bytes") {
          const receiver = lowerMemberRecv(L, args[0]);
          const idxArgs = args.slice(1).map((a) => L.lowerExprExpecting(a, F64));
          return { kind: "bytesIntrinsic", method: "dataViewNew", receiver, args: idxArgs, bytesKind: "Buffer", type: BYTES_U8, loc };
        }
      }
      if (args.length >= 1 && args.length <= 2 && !ts.isSpreadElement(args[0]!)) {
        const argNode = args[0]!;
        if (ts.isArrayLiteralExpression(argNode) && !argNode.elements.some(ts.isSpreadElement)) {
          // A number[] literal (contextually typed by the lib's readonly
          // number[] slot — build it element-wise, the Set-seed pattern).
          if (args.length === 1) {
            const elems = argNode.elements.map((el) => L.lowerExprExpecting(el, F64));
            const seed: IrExpr = { kind: "arrayLit", elems, type: arrayOf(F64), loc };
            return { kind: "bytesNew", source: seed, bytesKind: "Buffer", type: BYTES_U8, loc };
          }
        } else {
          const srcIr = L.mapTypeOf(L.typeOf(argNode));
          if (srcIr?.kind === "string") {
            const encNode = args[1];
            const enc = encNode ? bufEncoding(L, "Buffer.from", encNode, true) : { canonical: "utf8", guard: null };
            const encLit: IrExpr = { kind: "strLit", value: enc.canonical, type: STRING, loc };
            // Node looks at the string's type first, then the encoding.
            return guardedOperands(L, enc.guard, [L.lowerExprExpecting(argNode, STRING)], [], ([s], _, checked) => {
              const fromStr = (v: IrExpr): IrExpr => checked({ kind: "libCall", fn: "buffer.fromStr", args: [v, encLit], bytesKind: "Buffer", type: BYTES_U8, loc });
              if (!mayHoldSlotUndef(s!)) return fromStr(s!);
              // Unit U (SEMANTICS.md S119): a string slot holding undefined
              // is Node's type error, not a read of a null.
              const tmp = L.declareHiddenLocal("%bufFromStr", STRING);
              const ref: IrExpr = { kind: "varRef", localId: tmp.id, type: STRING, loc };
              return {
                kind: "seqExpr",
                stmts: [{ kind: "varDecl", localId: tmp.id, init: s!, loc }],
                result: {
                  kind: "ternary",
                  cond: isUndefExpr(ref, false, loc),
                  then: nodeThrowExpr(1, "ERR_INVALID_ARG_TYPE", "The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object. Received undefined", BYTES_U8, loc),
                  else_: fromStr(ref),
                  type: BYTES_U8,
                  loc,
                },
                type: BYTES_U8,
                loc,
              };
            }, loc, true);
          }
          if (args.length === 1 && srcIr?.kind === "bytes" && srcIr.elem === "u8") {
            return { kind: "bytesNew", source: L.lowerExpr(argNode), bytesKind: "Buffer", type: BYTES_U8, loc };
          }
          if (args.length === 1 && srcIr?.kind === "array" && srcIr.elem.kind === "f64") {
            return { kind: "bytesNew", source: L.lowerExpr(argNode), bytesKind: "Buffer", type: BYTES_U8, loc };
          }
        }
      }
      L.noLowering(
        "Buffer.from with this argument shape",
        call,
        "supported: Buffer.from(string, encoding?) with a literal encoding, Buffer.from(u8Array) — a copy — " +
          "Buffer.from(number[]), or Buffer.from(x.buffer, byteOffset?, length?) — a view sharing x's " +
          "storage (no free-standing ArrayBuffer value exists; narrow unions first)",
      );
    }
    if (member === "alloc" || member === "allocUnsafe" || member === "allocUnsafeSlow") {
      const maxArgs = member === "alloc" ? 3 : 1;
      if (args.length < 1 || args.length > maxArgs || args.some(ts.isSpreadElement)) {
        L.noLowering(`Buffer.${member} with ${args.length} arguments`, call);
      }
      // allocUnsafe's (and allocUnsafeSlow's) contents are UNSPECIFIED in
      // Node (uninitialized memory); a zero-filled buffer is a valid
      // instance of unspecified, and the deterministic choice — a program
      // observing the difference is depending on garbage.
      //
      // The call becomes `%buffer.alloc.<n>(size, fill?)` (board #239): its
      // parameters ARE the arguments, so every one evaluates first (JS
      // call order), then Node's assertSize — validateNumber(size, "size",
      // 0, kMaxLength) — runs before anything is allocated or filled.
      const sizeRaw = L.lowerExpr(args[0]!);
      const size = sizeRaw.type.kind === "dyn" ? sizeRaw : L.coerceInto(args[0]!, sizeRaw, F64);
      if (args.length === 1) return { kind: "call", callee: bufferAllocHelper(L, size, null, loc), args: [size], type: BYTES_U8, loc };
      // alloc(size, fill, encoding?): the fill semantics ARE fill()'s —
      // the fresh buffer is the receiver of a whole-range fill.
      const fillT = L.mapTypeOf(L.typeOf(args[1]!));
      let fill: IrExpr;
      let how: BufferAllocFill;
      let allocEnc: BufEnc = { canonical: "utf8", guard: null };
      if (fillT?.kind === "string") {
        allocEnc = args[2] ? bufEncoding(L, "Buffer.alloc", args[2], true) : allocEnc;
        fill = present(L, L.lowerExprExpecting(args[1]!, STRING), { str: zeroText(allocEnc.canonical) });
        how = { method: "fillStr", enc: allocEnc.canonical };
      } else {
        if (args.length > 2) {
          L.noLowering("Buffer.alloc with an encoding on a non-string fill", args[2]!);
        }
        if (fillT?.kind === "f64") {
          fill = L.lowerExprExpecting(args[1]!, F64);
          how = { method: "fillNum" };
        } else if (fillT?.kind === "bytes" && fillT.elem === "u8") {
          fill = present(L, L.lowerExpr(args[1]!), { zeros: 1 });
          how = { method: "fill" };
        } else {
          L.noLowering(
            `Buffer.alloc with a '${L.checker.typeToString(L.typeOf(args[1]!))}' fill`,
            args[1]!,
            "number, string, and Buffer/Uint8Array fills are the lowered shapes",
          );
        }
      }
      // An unproven encoding is checked before the helper runs: where Node
      // would first reject the size, or skip the fill of an empty buffer,
      // a held encoding the fill would not use stops instead.
      const helper = bufferAllocHelper(L, size, { ...how, type: fill.type }, loc);
      return guardedOperands(L, allocEnc.guard, [size, fill], [], (a) => ({ kind: "call", callee: helper, args: a, type: BYTES_U8, loc }), loc);
    }
    if (member === "concat") {
      if (args.length < 1 || args.length > 2 || args.some(ts.isSpreadElement)) {
        L.noLowering(`Buffer.concat with ${args.length} arguments`, call);
      }
      const argNode = args[0]!;
      let list: IrExpr;
      if (ts.isArrayLiteralExpression(argNode) && !argNode.elements.some(ts.isSpreadElement)) {
        const elems = argNode.elements.map((el) => L.lowerExprExpecting(el, BYTES_U8));
        list = { kind: "arrayLit", elems, type: arrayOf(BYTES_U8), loc };
      } else {
        list = L.lowerExpr(argNode);
        if (!typeEquals(list.type, arrayOf(BYTES_U8))) {
          L.noLowering(
            `Buffer.concat of '${L.fmt(list.type)}' values`,
            argNode,
            "one Uint8Array[]/Buffer[] value (or literal) is the lowered list shape",
          );
        }
      }
      if (args.length === 2) {
        // The totalLength form truncates or zero-pads (and THROWS Node's
        // 'length' RangeError on bad totals).
        const total = L.lowerExprExpecting(args[1]!, F64);
        return { kind: "libCall", fn: "buffer.concatLen", args: [list, total], type: BYTES_U8, loc };
      }
      return { kind: "libCall", fn: "buffer.concat", args: [list], type: BYTES_U8, loc };
    }
    if (member === "compare") {
      // The static form: Buffer.compare(a, b) IS a.compare(b).
      if (args.length !== 2 || args.some(ts.isSpreadElement)) {
        L.noLowering(`Buffer.compare with ${args.length} arguments`, call);
      }
      const sides = args.map((a) => L.lowerExpr(a));
      if (sides.every((v) => v.type.kind === "bytes" && v.type.elem === "u8")) {
        const side = (i: 0 | 1): IrExpr => present(L, sides[i]!, { arg: `The "buf${i + 1}" argument must be an instance of Buffer or Uint8Array. Received undefined` });
        return { kind: "bytesIntrinsic", method: "compareBuf", receiver: side(0), args: [side(1)], type: F64, loc };
      }
      // A side that is not statically bytes (the invalid-input probes,
      // untyped JS helpers): Node's "buf1"/"buf2" argument ladder runs
      // at runtime — a well-typed dyn still compares.
      const dyns = sides.map((v, i) => {
        if (v.type.kind === "dyn") return v;
        if (v.kind === "unitLit" || L.dynConvertible(v.type)) {
          return withEsFnName(L, { kind: "dynFrom", value: v, type: DYN, loc: v.loc }, args[i]!);
        }
        L.noLowering(
          `Buffer.compare of '${L.fmt(v.type)}' values`,
          args[i]!,
          "Buffer/Uint8Array values compare (narrow unions first)",
        );
      });
      return { kind: "libCall", fn: "buffer.compareChk", args: dyns, type: F64, loc };
    }
    if (member === "isBuffer") {
      // The type-predicate narrowing test. Lowered where it DECIDES
      // something: a union-typed argument with a Buffer arm becomes a
      // runtime tag test (tsc's narrowing then types the branches, the
      // discriminated-union machinery). Statically-decided arguments are
      // fenced — the answer is a constant, and the operand's evaluation
      // would have to be discarded.
      if (args.length === 1 && !ts.isSpreadElement(args[0]!)) {
        const v = L.lowerExpr(args[0]!);
        if (v.type.kind === "union") {
          const def = L.unions.get(v.type.unionId);
          const tag = def ? def.arms.findIndex((a) => a.kind === "bytes" && a.elem === "u8") : -1;
          if (tag >= 0) {
            return { kind: "unionIsTag", unionId: v.type.unionId, tag, negated: false, value: v, type: BOOL, loc };
          }
        }
        L.noLowering(
          `Buffer.isBuffer of '${L.fmt(v.type)}' values`,
          args[0]!,
          "the check lowers as a runtime tag test on unions with a Buffer arm — here the answer is static",
        );
      }
      L.noLowering("Buffer.isBuffer with this argument shape", call);
    }
    if (member === "byteLength") {
      // Buffer.byteLength(string, enc?) — the UTF-16-aware per-encoding
      // count — or of a typed array/Buffer (its byte length, a property
      // read at heart).
      if (args.length >= 1 && args.length <= 2 && !ts.isSpreadElement(args[0]!)) {
        const srcIr = L.mapTypeOf(L.typeOf(args[0]!));
        if (srcIr?.kind === "string") {
          const enc = args[1] ? bufEncoding(L, "Buffer.byteLength", args[1], true) : { canonical: "utf8", guard: null };
          const encLit: IrExpr = { kind: "strLit", value: enc.canonical, type: STRING, loc };
          // GH #104 (SEMANTICS.md S119): a string slot holding undefined is
          // Node's type error, which Node finds before it reads the encoding.
          return guardedOperands(L, enc.guard, [L.lowerExprExpecting(args[0]!, STRING)], [], ([s], _, checked) =>
            undefElse(L, s!, loc,
              () => nodeThrowExpr(1, "ERR_INVALID_ARG_TYPE", 'The "string" argument must be of type string or an instance of Buffer or ArrayBuffer. Received undefined', F64, loc),
              (read) => checked({ kind: "libCall", fn: "buffer.byteLenStr", args: [read, encLit], type: F64, loc })), loc, true);
        }
        if (srcIr?.kind === "bytes" && args.length === 1) {
          const receiver = L.lowerExpr(args[0]!);
          const why = { arg: 'The "string" argument must be of type string or an instance of Buffer or ArrayBuffer. Received undefined' };
          return { kind: "bytesIntrinsic", method: "byteLength", receiver: present(L, receiver, why), args: [], type: F64, loc };
        }
      }
      L.noLowering(
        "Buffer.byteLength with this argument shape",
        call,
        "supported: Buffer.byteLength(string, literalEncoding?) or Buffer.byteLength(typedArray)",
      );
    }
    if (member === "isEncoding") {
      // The runtime alias-set test — a plain bool over any string value
      // (Node's case-insensitive normalizeEncoding check).
      if (args.length === 1 && !ts.isSpreadElement(args[0]!) && L.mapTypeOf(L.typeOf(args[0]!))?.kind === "string") {
        const s = L.lowerExprExpecting(args[0]!, STRING);
        return { kind: "libCall", fn: "buffer.isEncoding", args: [s], type: BOOL, loc };
      }
      L.noLowering(
        "Buffer.isEncoding with this argument shape",
        call,
        "one string-typed argument is the lowered form",
      );
    }
    return null; // of, copyBytesFrom, ... → the SC2020 member fence
  }

type BufferAllocFill = { method: "fillStr"; enc: string } | { method: "fillNum" } | { method: "fill" };

/** `%buffer.alloc.<n>(size, fill?): Buffer` — Buffer.alloc's body over its
 * evaluated arguments, interned per (size kind, whether the size may hold
 * undefined, fill form): a checked-
 * dynamic size runs validateNumber's TYPE gate first (a non-number throws
 * Node's ERR_INVALID_ARG_TYPE — "The "size" argument must be of type
 * number. Received ..."), then the range check, then the zero-filled
 * allocation and the fill. Board #239. */
function bufferAllocHelper(
  L: Lowerer,
  size: IrExpr,
  fill: (BufferAllocFill & { type: IrType }) | null,
  loc: SrcLoc,
): string {
  const sizeT = size.type;
  const key = `bufalloc:${sizeT.kind}:${mayHoldSlotUndef(size)}:${fill === null ? "" : `${fill.method}:${"enc" in fill ? fill.enc : ""}:${typeKey(fill.type)}`}`;
  const existing = L.inspectHelpers.get(key);
  if (existing) return existing;
  const sizeRef: IrExpr = { kind: "varRef", localId: "n.0", type: sizeT, loc };
  const num: IrExpr =
    sizeT.kind !== "dyn"
      ? sizeRef
      : {
          kind: "ternary",
          cond: { kind: "dynTest", test: "number", value: sizeRef, type: BOOL, loc },
          then: { kind: "dynCheck", value: sizeRef, type: F64, loc },
          else_: {
            kind: "libCall",
            fn: "error.argTypeThrow",
            args: [
              { kind: "strLit", value: "size", type: STRING, loc },
              { kind: "strLit", value: "of type number", type: STRING, loc },
              sizeRef,
            ],
            type: F64,
            loc,
          },
          type: F64,
          loc,
        };
  const sz: IrExpr = { kind: "varRef", localId: "sz.0", type: F64, loc };
  const fresh: IrExpr = { kind: "bytesNew", source: checkedBufferSize(L, sz, loc, size), bytesKind: "Buffer", type: BYTES_U8, loc };
  const fillRef: IrExpr | null = fill === null ? null : { kind: "varRef", localId: "f.0", type: fill.type, loc };
  let result: IrExpr = fresh;
  if (fill !== null && fillRef !== null) {
    const fargs: IrExpr[] = fill.method === "fillStr"
      ? [fillRef, { kind: "strLit", value: fill.enc, type: STRING, loc }]
      : [fillRef];
    result = { kind: "bytesIntrinsic", method: fill.method, receiver: fresh, args: fargs, type: BYTES_U8, loc };
  }
  const name = `%buffer.alloc.${L.inspectHelpers.size}`;
  L.inspectHelpers.set(key, name);
  const params = [
    { localId: "n.0", name: "n", type: sizeT },
    ...(fill === null ? [] : [{ localId: "f.0", name: "f", type: fill.type }]),
  ];
  L.liftedFns.push({
    name,
    params,
    returnType: BYTES_U8,
    locals: [
      ...params.map((q) => ({ id: q.localId, name: q.name, type: q.type, mutable: false })),
      { id: "sz.0", name: "sz", type: F64, mutable: false },
    ],
    body: [
      { kind: "varDecl", localId: "sz.0", init: num, loc },
      { kind: "return", value: result, loc },
    ],
    loc,
  });
  return name;
}
