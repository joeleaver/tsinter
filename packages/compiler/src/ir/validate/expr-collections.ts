/* checkExpr segment: bytes, array intrinsics, maps and sets. */
import {
  type IrExpr,
  type IrType,
  ARRAYBUFFER_T,
  arrayOf,
  BOOL,
  BYTES_U8,
  BYTES_KINDS,
  bytesOf,
  F64,
  isSupportedMapKey,
  isSupportedMapValue,
  isSupportedSetElem,
  isUnitType,
  STRING,
  typeEquals,
  VOID,
} from "../nodes.js";
import type { CheckCx } from "./context.js";
import { seqIfOk } from "./module.js";

/** checkExpr's bytes, array intrinsics, maps and sets (bytesNew … setIntrinsic). */
export function checkCollectionExprs(cx: CheckCx, e: IrExpr): void {
  const { unions, err, expectType, checkExpr } = cx;
  switch (e.kind) {
      case "bytesNew": {
        if (e.type.kind !== "bytes") {
          err(`bytesNew of non-bytes type ${e.type.kind}`, e.loc);
          break;
        }
        if (!BYTES_KINDS.includes(e.bytesKind)) err("bytesNew without the kind of value it makes", e.loc);
        if (e.source) {
          checkExpr(e.source);
          const sk = e.source.type;
          if (sk.kind === "bytes") {
            // Same-elem copies only (cross-kind construction is fenced).
            if (!typeEquals(sk, e.type)) {
              err(`bytesNew copy source elem mismatch`, e.loc);
            }
          } else if (sk.kind === "array") {
            if (sk.elem.kind !== "f64") {
              err(`bytesNew array source must hold f64, got ${sk.elem.kind}`, e.loc);
            }
          } else if (sk.kind !== "f64") {
            err(`bytesNew source of kind ${sk.kind}`, e.loc);
          }
        }
        break;
      }
      case "bytesIntrinsic": {
        checkExpr(e.receiver);
        if (e.receiver.type.kind !== "bytes") {
          err(`bytesIntrinsic ${e.method} on non-bytes ${e.receiver.type.kind}`, e.loc);
          break;
        }
        const recv = e.receiver.type;
        const made = e.method === "dataViewNew" || e.method === "slice";
        const known = BYTES_KINDS.some((k) => k === e.bytesKind) || (e.method === "slice" && e.bytesKind === "receiver");
        if (made ? !known : e.bytesKind !== undefined) {
          err(`bytesIntrinsic ${e.method} ${made ? "without" : "with"} a kind of result`, e.loc);
        }
        // The dvGet* getters read through a DataView — always a bytes<u8>
        // view; dataViewNew and byteOffset take ANY elem kind (views form
        // over any typed array's storage, owners answer byteOffset 0).
        const isDvGet = e.method.startsWith("dvGet");
        const isNum =
          e.method === "readNum" || e.method === "writeNum" || e.method === "readNumVar" || e.method === "writeNumVar";
        const U8_ONLY_EXTRA: ReadonlySet<string> = new Set([
          "toString", "equals", "compareBuf", "indexOf", "lastIndexOf", "includes",
          "indexOfNum", "lastIndexOfNum", "includesNum", "fill", "fillNum", "fillStr",
          "copy", "swap16", "swap32", "swap64", "writeStr", "isDataView",
        ]);
        const u8Only = U8_ONLY_EXTRA.has(e.method) || isNum || isDvGet;
        if (u8Only && recv.elem !== "u8") {
          err(`bytesIntrinsic ${e.method} on a ${recv.elem} receiver (u8 only)`, e.loc);
        }
        // The numeric families' kind rides as args[0] — ALWAYS a string
        // literal (the backend maps it to the runtime tag at compile
        // time; a runtime-valued kind has no meaning).
        if (isNum && e.args[0]?.kind !== "strLit") {
          err(`bytesIntrinsic ${e.method} args[0] must be a strLit kind token`, e.loc);
        }
        // fillStr/writeStr carry their NORMALIZED encoding as args[1],
        // always a strLit (the frontend folds the aliases).
        if ((e.method === "fillStr" || e.method === "writeStr") && e.args[1]?.kind !== "strLit") {
          err(`bytesIntrinsic ${e.method} args[1] must be a strLit encoding`, e.loc);
        }
        const EXTRA_SIGS: Record<string, { argTypes: IrType[]; minArgs: number; result: IrType } | undefined> = {
          buffer: { argTypes: [], minArgs: 0, result: ARRAYBUFFER_T },
          equals: { argTypes: [BYTES_U8], minArgs: 1, result: BOOL },
          compareBuf: { argTypes: [BYTES_U8, F64, F64, F64, F64], minArgs: 1, result: F64 },
          // [needle, align, byteOffset?] — an OMITTED byteOffset is Node's
          // search-everything default (the backend passes NaN).
          indexOf: { argTypes: [BYTES_U8, F64, F64], minArgs: 2, result: F64 },
          lastIndexOf: { argTypes: [BYTES_U8, F64, F64], minArgs: 2, result: F64 },
          includes: { argTypes: [BYTES_U8, F64, F64], minArgs: 2, result: BOOL },
          indexOfNum: { argTypes: [F64, F64], minArgs: 1, result: F64 },
          lastIndexOfNum: { argTypes: [F64, F64], minArgs: 1, result: F64 },
          includesNum: { argTypes: [F64, F64], minArgs: 1, result: BOOL },
          fill: { argTypes: [BYTES_U8, F64, F64], minArgs: 1, result: BYTES_U8 },
          fillNum: { argTypes: [F64, F64, F64], minArgs: 1, result: BYTES_U8 },
          // Per-element TypedArray fill (any elem — the non-u8 fill path).
          fillElem: { argTypes: [F64, F64, F64], minArgs: 1, result: bytesOf(recv.elem) },
          fillStr: { argTypes: [STRING, STRING, F64, F64], minArgs: 2, result: BYTES_U8 },
          copy: { argTypes: [BYTES_U8, F64, F64, F64], minArgs: 1, result: F64 },
          isDataView: { argTypes: [], minArgs: 0, result: BOOL },
          swap16: { argTypes: [], minArgs: 0, result: BYTES_U8 },
          swap32: { argTypes: [], minArgs: 0, result: BYTES_U8 },
          swap64: { argTypes: [], minArgs: 0, result: BYTES_U8 },
          writeStr: { argTypes: [STRING, STRING, F64, F64], minArgs: 3, result: F64 },
        };
        // Object.hasOwn: "toString" is a real method name here and must
        // not answer from Object.prototype.
        const extraSig = Object.hasOwn(EXTRA_SIGS, e.method) ? EXTRA_SIGS[e.method] : undefined;
        const sig: { argTypes: IrType[]; minArgs: number; result: IrType } = extraSig ?? (
          e.method === "length" || e.method === "byteLength" || e.method === "byteOffset"
            ? { argTypes: [], minArgs: 0, result: F64 }
            : e.method === "get"
              ? { argTypes: [F64], minArgs: 1, result: F64 }
              : e.method === "slice" || e.method === "subarray"
                ? { argTypes: [F64, F64], minArgs: 0, result: bytesOf(recv.elem) }
                : e.method === "toReversed"
                  ? { argTypes: [], minArgs: 0, result: bytesOf(recv.elem) }
                : e.method === "with"
                  ? { argTypes: [F64, F64], minArgs: 2, result: bytesOf(recv.elem) }
                  : e.method === "join"
                    ? { argTypes: [STRING], minArgs: 1, result: STRING }
                    : e.method === "toArray"
                      ? { argTypes: [], minArgs: 0, result: arrayOf(F64) }
                : e.method === "setFrom"
                  ? { argTypes: [bytesOf(recv.elem), F64], minArgs: 1, result: VOID }
                : e.method === "setFromArray"
                  ? { argTypes: [arrayOf(F64), F64], minArgs: 1, result: VOID }
                  : e.method === "toString"
                    ? { argTypes: [STRING, F64, F64], minArgs: 1, result: STRING }
                    : e.method === "readNum"
                      ? { argTypes: [STRING, F64], minArgs: 2, result: F64 }
                      : e.method === "writeNum"
                        ? { argTypes: [STRING, F64, F64], minArgs: 3, result: F64 }
                        : e.method === "readNumVar"
                          ? { argTypes: [STRING, F64, F64], minArgs: 3, result: F64 }
                          : e.method === "writeNumVar"
                            ? { argTypes: [STRING, F64, F64, F64], minArgs: 4, result: F64 }
                            : e.method === "dataViewNew"
                              ? { argTypes: [F64, F64, BOOL], minArgs: 0, result: BYTES_U8 }
                              : e.method.startsWith("dvSet")
                                ? {
                                    // dvSet*: [offset, value], the 8-bit setters take no littleEndian.
                                    argTypes:
                                      e.method === "dvSetUint8" || e.method === "dvSetInt8"
                                        ? [F64, F64]
                                        : [F64, F64, BOOL],
                                    minArgs: 2,
                                    result: VOID,
                                  }
                                : {
                                    // dvGet*: the 8-bit getters take no littleEndian.
                                    argTypes:
                                      e.method === "dvGetUint8" || e.method === "dvGetInt8" ? [F64] : [F64, BOOL],
                                    minArgs: 1,
                                    result: F64,
                                  });
        if (e.args.length < sig.minArgs || e.args.length > sig.argTypes.length) {
          err(`bytesIntrinsic ${e.method}: ${e.args.length} args`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `bytesIntrinsic ${e.method} arg ${i}`);
        });
        if (!typeEquals(e.type, sig.result)) {
          err(`bytesIntrinsic ${e.method} result must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "arrIntrinsic": {
        checkExpr(e.receiver);
        if (e.receiver.type.kind !== "array") {
          err(`arrIntrinsic ${e.method} on non-array ${e.receiver.type.kind}`, e.loc);
          break;
        }
        const elem = e.receiver.type.elem;
        const sig =
          e.method === "push"
            ? { argTypes: e.args.map(() => elem), result: F64 }
            : e.method === "pushSpread"
              ? { argTypes: [e.receiver.type], result: F64 }
              : e.method === "pop"
              ? { argTypes: [], result: elem }
              : e.method === "indexOf"
                ? { argTypes: [elem], result: F64 }
                : e.method === "includes"
                  ? { argTypes: [elem], result: BOOL }
                  : e.method === "join"
                    ? { argTypes: [STRING], result: STRING }
                : e.method === "slice"
                  ? { argTypes: [F64, F64], result: e.receiver.type }
                  : e.method === "toReversed"
                    ? { argTypes: [], result: e.receiver.type }
                    : e.method === "toSpliced"
                      ? { argTypes: [F64, F64, e.receiver.type], result: e.receiver.type }
                      : e.method === "with"
                        ? { argTypes: [F64, elem], result: e.receiver.type }
                  : e.method === "splice"
                    ? { argTypes: [F64, F64], result: e.receiver.type }
                    : e.method === "sort" || e.method === "toSorted" || e.method === "typedSort"
                      ? { argTypes: e.args[0] !== undefined ? [e.args[0].type] : [], result: e.receiver.type }
                        : e.method === "shift"
                          ? { argTypes: [], result: e.type } // union-checked below
                          : { argTypes: [], result: F64 }; // length
        if (
          e.method === "join" &&
          elem.kind !== "f64" && elem.kind !== "string" && elem.kind !== "bool" && elem.kind !== "bigint" &&
          !(
            elem.kind === "union" &&
            (unions
              .get(elem.unionId)
              ?.arms.every(
                (a) => a.kind === "f64" || a.kind === "string" || a.kind === "bool" || a.kind === "bigint" || isUnitType(a),
              ) ??
              false)
          )
        ) {
          err(`arrIntrinsic join on ${elem.kind} elements (frontend must reject)`, e.loc);
        }
        if ((e.method === "indexOf" || e.method === "includes") && elem.kind === "union") {
          // Union boxes are compiler artifacts — pointer identity would
          // misjudge JS ===; the frontend fences these.
          err(`arrIntrinsic ${e.method} on union elements (frontend must reject)`, e.loc);
        }
        if (e.method === "shift") {
          // The result is the interned `elem | undefined` union (union
          // elements are frontend-fenced, so the arms never collide).
          if (elem.kind === "union") {
            err("arrIntrinsic shift on union elements (frontend must reject)", e.loc);
          }
          const rdef = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          if (
            !rdef ||
            !rdef.arms.some((a) => a.kind === "undefinedT") ||
            !rdef.arms.some((a) => typeEquals(a, elem))
          ) {
            err("arrIntrinsic shift result must be the elem|undefined union", e.loc);
          }
        }
        // slice's indices and splice's count are optional (omitted args
        // omitted from the IR — backends fill the defaults); everything
        // else is exact.
        const minArgs = e.method === "slice" || e.method === "sort" || e.method === "toSorted" || e.method === "typedSort" ? 0 : e.method === "splice" ? 1 : sig.argTypes.length;
        if (e.args.length < minArgs || e.args.length > sig.argTypes.length) {
          err(`arrIntrinsic ${e.method}: ${e.args.length} args, expected ${sig.argTypes.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `arrIntrinsic ${e.method} arg ${i}`);
        });
        if (!typeEquals(e.type, sig.result)) {
          err(`arrIntrinsic ${e.method} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "mapNew": {
        if (e.type.kind !== "map") {
          err(`mapNew must be map-typed, got ${e.type.kind}`, e.loc);
          break;
        }
        if (!isSupportedMapKey(e.type.key)) {
          err(`mapNew key kind ${e.type.key.kind} (frontend must fence)`, e.loc);
        }
        if (!isSupportedMapValue(e.type.value, seqIfOk)) {
          err(`mapNew value kind ${e.type.value.kind} (frontend must fence)`, e.loc);
        }
        // Seed entries lower pairwise, K/V-typed exactly like set() args.
        for (const pair of e.seed ?? []) {
          checkExpr(pair.key);
          expectType(pair.key, e.type.key, "mapNew seed key");
          checkExpr(pair.value);
          expectType(pair.value, e.type.value, "mapNew seed value");
        }
        break;
      }
      case "mapIntrinsic": {
        checkExpr(e.receiver);
        if (e.receiver.type.kind !== "map") {
          err(`mapIntrinsic ${e.method} on non-map ${e.receiver.type.kind}`, e.loc);
          break;
        }
        const { key, value } = e.receiver.type;
        if (e.method === "get") {
          // Result is the interned `V | undefined` union: an undefined arm
          // must exist, and every OTHER arm must be V (V non-union) or one
          // of V's arms IN ORDER (V union — `undefined` sorts last in
          // canonical arm order, so tags coincide and the backend can hand
          // the stored box straight through).
          if (e.args.length !== 1) {
            err(`mapIntrinsic get: ${e.args.length} args, expected 1`, e.loc);
            break;
          }
          checkExpr(e.args[0]!);
          expectType(e.args[0]!, key, "mapIntrinsic get key");
          // a dyn-valued map answers the dyn value (a miss: the dyn undefined)
          if (value.kind === "dyn") {
            if (e.type.kind !== "dyn") err("mapIntrinsic get over a dyn-valued map must return dyn", e.loc);
            break;
          }
          const def = e.type.kind === "union" ? unions.get(e.type.unionId) : undefined;
          const rest = def ? def.arms.filter((a) => a.kind !== "undefinedT") : [];
          // When V is itself a union its own undefined arm (if any) folds
          // into the result's — compare the non-undefined arms pairwise.
          const varms =
            value.kind === "union"
              ? (unions.get(value.unionId)?.arms ?? []).filter((a) => a.kind !== "undefinedT")
              : [value];
          const ok =
            def &&
            rest.length === def.arms.length - 1 &&
            def.arms[def.arms.length - 1]!.kind === "undefinedT" &&
            rest.length === varms.length &&
            rest.every((a, i) => typeEquals(a, varms[i]!));
          if (!ok) {
            err(`mapIntrinsic get must return the 'V | undefined' union`, e.loc);
          }
          break;
        }
        const sig =
          e.method === "set"
            ? { argTypes: [key, value], result: VOID }
            : e.method === "has" || e.method === "delete"
              ? { argTypes: [key], result: BOOL }
              : e.method === "clear" || e.method === "iterEnter" || e.method === "iterExit"
                ? { argTypes: [], result: VOID }
                : e.method === "iterLive"
                  ? { argTypes: [F64], result: BOOL }
                  : e.method === "iterKey"
                    ? { argTypes: [F64], result: key }
                    : e.method === "iterValue"
                      ? { argTypes: [F64], result: value }
                      : { argTypes: [], result: F64 }; // size / iterCount
        if (e.args.length !== sig.argTypes.length) {
          err(`mapIntrinsic ${e.method}: ${e.args.length} args, expected ${sig.argTypes.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `mapIntrinsic ${e.method} arg ${i}`);
        });
        if (!typeEquals(e.type, sig.result)) {
          err(`mapIntrinsic ${e.method} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
      case "setNew": {
        if (e.type.kind !== "set") {
          err(`setNew must be set-typed, got ${e.type.kind}`, e.loc);
          break;
        }
        if (!isSupportedSetElem(e.type.elem)) {
          err(`setNew element kind ${e.type.elem.kind} (frontend must fence)`, e.loc);
        }
        // The seed is one T[]-typed expression (T = the element type).
        if (e.seed) {
          checkExpr(e.seed);
          expectType(e.seed, arrayOf(e.type.elem), "setNew seed");
        }
        break;
      }
      case "setIntrinsic": {
        checkExpr(e.receiver);
        if (e.receiver.type.kind !== "set") {
          err(`setIntrinsic ${e.method} on non-set ${e.receiver.type.kind}`, e.loc);
          break;
        }
        const { elem } = e.receiver.type;
        const sig =
          e.method === "add"
            ? { argTypes: [elem], result: VOID }
            : e.method === "has" || e.method === "delete"
              ? { argTypes: [elem], result: BOOL }
              : e.method === "clear" || e.method === "iterEnter" || e.method === "iterExit"
                ? { argTypes: [], result: VOID }
                : e.method === "iterLive"
                  ? { argTypes: [F64], result: BOOL }
                  : e.method === "iterKey"
                    ? { argTypes: [F64], result: elem }
                    : e.method === "toArray"
                      ? { argTypes: [], result: arrayOf(elem) }
                      : { argTypes: [], result: F64 }; // size / iterCount
        if (e.args.length !== sig.argTypes.length) {
          err(`setIntrinsic ${e.method}: ${e.args.length} args, expected ${sig.argTypes.length}`, e.loc);
        }
        e.args.forEach((a, i) => {
          checkExpr(a);
          const want = sig.argTypes[i];
          if (want) expectType(a, want, `setIntrinsic ${e.method} arg ${i}`);
        });
        if (!typeEquals(e.type, sig.result)) {
          err(`setIntrinsic ${e.method} must be ${sig.result.kind}, got ${e.type.kind}`, e.loc);
        }
        break;
      }
  }
}
