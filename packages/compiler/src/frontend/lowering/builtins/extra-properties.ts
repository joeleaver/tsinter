/* Property reads on builtin results: Stats.mtimeMs, SpawnSyncReturns.signal
 * and an errno error's `code`. */
import { lowerBigIntStatsProperty, lowerPlainStatsNumber } from "../lower-bigint.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { locOf } from "../../program.js";
import { isChildSurfaceMember } from "../surfaces/provenance.js";
import { CHILDSTREAM_T, DYN, F64, IrExpr, IrType, STRING } from "../../../ir/nodes.js";
import { lowerBuiltinFnValue } from "./fn-values.js";
import { isStringDecoderTyped } from "./readline-decoder.js";
import { textCodecClassOf } from "./text-codec.js";

/** The property-read extensions this spoke owns, tried BEFORE the
   * exprs/intrinsic-property.ts fallback (the lowerer's wrapper chains
   * them): Stats.mtimeMs (milliseconds with the nanosecond fraction,
   * Node's arithmetic) and SpawnSyncReturns.signal (the termination
   * signal's name as the call site's `Signals | null` union — null for a
   * normal exit or spawn failure; a timeout kill reports its killSignal,
   * Node's shape). Null for everything else, so the ordinary chain (and
   * its fences) keeps going. */
  export function lowerBuiltinExtraProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    {
      const v = lowerBuiltinFnValue(L, expr);
      if (v !== null) return v;
    }
    if (expr.questionDotToken && !L.chainHandled.has(expr)) return null;
    // decoder.encoding on a StringDecoder-typed receiver: the record's
    // hidden canonical-name field (construction folded the aliases —
    // exactly what Node's normalized `.encoding` answers).
    if (
      expr.name.text === "encoding" &&
      (isStringDecoderTyped(L, expr.expression) || textCodecClassOf(L, expr.expression) !== null) &&
      L.isStdlibMember(expr)
    ) {
      const receiver = L.lowerExpr(expr.expression);
      if (receiver.type.kind !== "record") L.badType(expr.expression, L.typeOf(expr.expression));
      return { kind: "recordGet", obj: receiver, shapeId: receiver.type.shapeId, field: "%enc", type: STRING, loc: locOf(expr) };
    }
    const kind = L.mapTypeOf(L.typeOf(expr.expression))?.kind;
    if (kind !== "stats" && kind !== "spawnRes" && kind !== "child") return null;
    if (kind === "child" ? !isChildSurfaceMember(L, expr) : !L.isStdlibMember(expr)) return null;
    const name = expr.name.text;
    const loc = locOf(expr);
    // child.stdout / child.stderr — the piped-output streams: the
    // checker's `Readable | null` (null exactly when the slot was not
    // piped), constructed type-directedly in the backend over the
    // +1-or-NULL runtime pair.
    if (kind === "child" && (name === "stdout" || name === "stderr")) {
      const receiver = L.lowerExpr(expr.expression);
      const type: IrType = {
        kind: "union",
        unionId: L.unions.intern([CHILDSTREAM_T, { kind: "nullT" }]),
      };
      const read: IrExpr = {
        kind: "libCall",
        fn: name === "stdout" ? "child.stdout" : "child.stderr",
        args: [receiver],
        type,
        loc,
      };
      return L.maybeNarrow(read, expr);
    }
    if (kind === "child") return null; // pid/exitCode/killed live in lowerIntrinsicProperty
    if (kind === "stats") {
      const full = lowerBigIntStatsProperty(L, expr) ?? lowerPlainStatsNumber(L, expr);
      if (full !== null) return full;
    }
    if (kind === "stats" && name === "mtimeMs") {
      const receiver = L.lowerExpr(expr.expression);
      return { kind: "libCall", fn: "stats.mtimeMs", args: [receiver], type: F64, loc };
    }
    if (kind === "spawnRes" && name === "signal") {
      const receiver = L.lowerExpr(expr.expression);
      const type: IrType = {
        kind: "union",
        unionId: L.unions.intern([STRING, { kind: "nullT" }]),
      };
      const read: IrExpr = { kind: "libCall", fn: "spawnRes.signal", args: [receiver], type, loc };
      return L.maybeNarrow(read, expr);
    }
    return null;
  }

/** `.code` on an error-hierarchy receiver — NodeJS.ErrnoException's
   * member (the fallback declares the same shape): the runtime Error's
   * code slot as `string | undefined` — the errno name where a throw site
   * stamped one (fs, exec spawn/timeout, process.kill, the spawn 'error'
   * event), undefined everywhere else. Stdlib provenance required (a user
   * class's own `code` field takes the ordinary field paths — its
   * declaration is not stdlib). Reads only: writes keep their fence (no
   * compiled program constructs an errno error). Null for non-error
   * receivers and non-stdlib members, so the chain keeps trying. */
  export function lowerErrorCodeProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    // `?.code` re-dispatches through the optional-chain machinery (the
    // mdns `(r.error as ErrnoException | undefined)?.code` idiom): the
    // chain-handled marker means the receiver already narrowed to the
    // non-unit arm and reads as chainRecv below.
    if (expr.questionDotToken && !L.chainHandled.has(expr)) return null;
    const recvT = L.mapTypeOf(L.typeOf(expr.expression));
    if (recvT?.kind !== "object") return null;
    // %DOMException's OWN read surface first: `code` is the WebIDL legacy
    // NUMBER (never the errno string slot), and `cause` reads the options
    // form's stored value (Node's undefined when absent). Both live in
    // runtime slots beyond the ScrError prefix, reached by dedicated
    // libCalls.
    if (recvT.className === "%DOMException" && L.isStdlibMember(expr)) {
      if (expr.name.text === "code") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "error.domCode", args: [receiver], type: F64, loc: locOf(expr) };
      }
      if (expr.name.text === "cause") {
        const receiver = L.lowerExpr(expr.expression);
        return { kind: "libCall", fn: "error.domCause", args: [receiver], type: DYN, loc: locOf(expr) };
      }
    }
    const member = expr.name.text;
    if (member !== "code" && member !== "syscall" && member !== "errno") return null;
    // Error-rooted classes only — builtin or user subclass (both embed the
    // code slot in their layout prefix).
    let info = L.classes.get(recvT.className) ?? null;
    while (info && info.base) info = info.base;
    if (!info || info.def.name !== "%Error") return null;
    if (!L.isStdlibMember(expr)) return null;
    const receiver = L.lowerExpr(expr.expression);
    // ErrnoException's syscall/errno (the FileHandle's closed-handle Error
    // carries Node's syscall; see the libCall's doc).
    // The legacy lanes lower it too, so their backend's SC3003 names it
    // (LEGACY_REFUSED_FNS) and coverage agrees with the WasmGC lanes.
    if (member === "syscall" && (L.sharedDynamic || !L.undefSlots)) {
      return { kind: "libCall", fn: "error.syscall", args: [receiver], type: L.envValueType(), loc: locOf(expr) };
    }
    if (member === "errno" && (L.sharedDynamic || !L.undefSlots)) {
      const type = L.withUndefinedArmOf(F64);
      if (type !== null) return { kind: "libCall", fn: "error.errno", args: [receiver], type, loc: locOf(expr) };
    }
    if (member !== "code") return null;
    return {
      kind: "libCall",
      fn: "error.code",
      args: [receiver],
      type: L.envValueType(),
      loc: locOf(expr),
    };
  }
