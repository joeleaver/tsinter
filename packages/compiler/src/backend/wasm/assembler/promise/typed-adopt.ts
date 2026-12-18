/* Assembler part: a typed destination adopting an any-held promise
 * (board #234). `%w.async.adoptAs:<T>`, the island-exit casts its
 * reaction reads a fulfilment through, and the typed `%async.settle`
 * of a `dynCheck` resolution.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrExpr, type IrType, type SrcLoc, typeKey, DYN } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { PROM_KIND, PROM_STATE, RACEE_DST, RACEE_SRC } from "../../promisesb/fields.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { F64, I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { PROM_KIND_ADOPTING } from "../consts/layout.js";
import type { TypedDynResolution } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const promiseTypedAdoptPart = {
  /** The settled-value types a typed settler in this module can take:
   * every `new Promise<T>` executor's resolve parameter and every
   * `Promise.withResolvers<T>()` record's resolve field (a generic walk —
   * the IR is plain JSON). A call site's settler check is emitted only
   * for these. */
  typedResolverKeys(): Set<string> {
    if (this.typedResolverKeysField !== null) return this.typedResolverKeysField;
    const keys = new Set<string>();
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (node === null || typeof node !== "object") return;
      const rec = node as Record<string, unknown>;
      if (rec["kind"] === "newPromise") {
        const ex = (rec["executor"] as IrExpr | undefined)?.type;
        const r = ex?.kind === "func" ? ex.params[0] : undefined;
        const t = r?.kind === "func" ? r.params[0] : undefined;
        if (t !== undefined) keys.add(typeKey(t));
      } else if (rec["kind"] === "promiseWithResolvers") {
        const rt = rec["type"] as IrType | undefined;
        const shape = rt?.kind === "record" ? this.recordShapes.get(rt.shapeId) : undefined;
        const r = shape?.fields.find((f) => f.name === "resolve")?.type;
        const t = r?.kind === "func" ? r.params[0] : undefined;
        if (t !== undefined) keys.add(typeKey(t));
      }
      for (const key of Object.keys(rec)) {
        if (key === "loc" || key === "type") continue;
        visit(rec[key]);
      }
    };
    for (const f of this.mod.functions) visit(f.body);
    this.typedResolverKeysField = keys;
    return keys;
  },

  /** Is `e` a resolution value this tier must offer to adoption first: a
   * checked cast of a dyn value to a typed slot the walkers can build
   * (`dynCheck`), or the island's validated exit of an `any` (`jsExit`,
   * jsval ≡ dyn on this tier) — a `// @dynamic` module's `x: any`. */
  isTypedDynResolution(e: WExpr | null): e is TypedDynResolution {
    if (e === null) return false;
    const t = e.type;
    if (e.kind === "jsExit") {
      if (e.value.type.kind !== "jsval") return false;
      return (
        t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "record" ||
        t.kind === "bytes" || t.kind === "union" || t.kind === "array"
      );
    }
    if (e.kind !== "dynCheck" || e.value.type.kind !== "dyn") return false;
    return (
      t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "record" ||
      t.kind === "array" || t.kind === "union" || t.kind === "func" || t.kind === "bytes" ||
      (t.kind === "object" && t.className === "%Error")
    );
  },

  /** %w.isl.exit:<T>(d, path) → the scalar — jsExit's strict primitive
   * extraction as a function (the cell set on a wrong kind, with jsExit's
   * own "expected <want>, got <typeof>" text), call-compatible with the
   * %w.dyn.check walkers so the adoption reaction can take either. */
  jsExitScalarFn(t: IrType & { kind: "f64" | "bool" | "string" }): number {
    const hit = this.jsExitScalarFns.get(t.kind);
    if (hit !== undefined) return hit;
    const val: ValType = t.kind === "f64" ? F64 : t.kind === "string" ? this.strRef : I32;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef(), this.dyn.pathRef()], [val]), `%w.isl.exit:${t.kind}`);
    this.jsExitScalarFns.set(t.kind, idx);
    const wantDK = t.kind === "f64" ? DK.NUM : t.kind === "bool" ? DK.BOOL : DK.STR;
    const wantDesc = t.kind === "f64" ? "number" : t.kind === "bool" ? "boolean" : "string";
    const dynT = this.dyn.dynT();
    const c = new Code();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.i32Const(wantDK);
    c.i32Ne();
    c.ifVoid();
    // Unit U (SEMANTICS.md S119): the typed slot holds undefined.
    if (this.undefSlots) {
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.UNDEF);
      c.i32Eq();
      c.ifVoid();
      if (t.kind === "string") c.refNull(this.strType);
      else this.emitSlotUndef(t, undefined, c);
      c.return_();
      c.end();
    }
    const urlExit = t.kind === "string" && this.urlDynLive;
    if (urlExit) {
      // Unit I: jsExit's named refusal of a URL held in a dynamic value.
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifResult(I32);
      this.dyn.objPayload(c, (x) => x.localGet(0));
      c.refTest(this.dyn.objUrlT());
      c.else_();
      c.i32Const(0);
      c.end();
      c.ifVoid();
      this.emitFenceFatal(c, (x) =>
        this.pushStrLitInto(x, "passing a URL held in a dynamic value where a string is expected is not supported yet"), null);
      c.else_();
    }
    // GH #86 review (SEMANTICS.md S122): the island exit's type check is
    // tsinter's own (Node has no boundary) — it ends the program.
    this.emitFenceFatal(c, (x) => {
      this.pushStrLitInto(x, `expected ${wantDesc}, got `);
      x.localGet(0);
      x.call(this.dyn.typeOf());
      x.call(this.concatHelper());
    }, "SC1100");
    if (urlExit) c.end();
    this.pushZeroInto(c, val);
    c.return_();
    c.end();
    c.localGet(0);
    if (t.kind === "string") {
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.strType);
    } else {
      c.structGet(dynT, DYN_NUM);
      if (t.kind === "bool") {
        c.f64Const(0);
        c.f64Ne();
      }
    }
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.isl.exit:arr(d, path) → the vector — jsExit's array<jsval> arm as
   * a function (an island array's vector BY REFERENCE, S044; the cell set
   * with emitArrExitFail's text otherwise), call-compatible with the
   * %w.dyn.check walkers so the adoption reaction can take it. Null when
   * the vector type is out of tier. */
  jsExitArrFn(t: IrType & { kind: "array" }, loc: SrcLoc | undefined): number | null {
    if (this.jsExitArrField !== null) return this.jsExitArrField;
    const info = this.vecInfoFor(t, loc);
    if (info === null) return null;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.dyn.dynRef(), this.dyn.pathRef()], [this.vecs.vecRef(info)]),
      "%w.isl.exit:arr",
    );
    this.jsExitArrField = idx;
    const c = new Code();
    c.localGet(0);
    c.structGet(this.dyn.dynT(), DYN_KIND);
    c.i32Const(DK.ARR);
    c.i32Ne();
    c.ifVoid();
    this.emitArrExitFail(c, 0);
    c.refNull(info.struct);
    c.return_();
    c.end();
    this.dyn.arrPayload(c, (x) => x.localGet(0));
    this.mb.setBody(idx, [], c.bytes());
    return idx;
  },

  /** %w.async.adoptAs:<T>(p, d) → 1 when `d` is a PROMISE box and the
   * resolution of `p` was taken over (adopted, ignored as already
   * resolved, or rejected as a chaining cycle); 0 for any other value.
   * `cast` is the resolution's own conversion (dynCheck or jsExit), so an
   * adopted value that does not fit T fails exactly as it would have. */
  adoptAsFn(cast: TypedDynResolution, loc: SrcLoc | undefined): number | null {
    const t = cast.type;
    const exitScalar = cast.kind === "jsExit" && (t.kind === "f64" || t.kind === "bool" || t.kind === "string");
    // Unit P (review H1): jsExit's array<jsval> arm — `return x` from an
    // async function typed `Promise<any[]>` — adopts a held promise too,
    // and its cast is the exit's own by-reference array check.
    const exitArr = cast.kind === "jsExit" && t.kind === "array" && t.elem.kind === "jsval";
    const key = `${exitScalar || exitArr ? "exit:" : ""}${typeKey(t)}`;
    const hit = this.adoptAsFns.get(key);
    if (hit !== undefined) return hit;
    const val = this.mapType(t, loc);
    const check =
      val === null ? null
      : exitScalar ? this.jsExitScalarFn(t as IrType & { kind: "f64" | "bool" | "string" })
      : exitArr ? this.jsExitArrFn(t as IrType & { kind: "array" }, loc)
      : this.dynCheckHelper(t, loc);
    const settler = val === null ? null : this.settlerFor(t, 1, loc);
    if (val === null || check === null || settler === null) {
      this.adoptAsFns.set(key, null);
      return null;
    }
    // The ADOPTING mark is honored only by settle's adoption prologue.
    this.needSettleAdopt();
    const { env } = this.settlerEnvFor(val, 1);
    const dynT = this.dyn.dynT();
    const promT = this.proms.promT;
    const entryT = this.proms.raceEntryT;
    const entryLocal: ValType = { kind: "ref", nullable: true, typeIndex: entryT };
    const pair = this.resumeClosPair();
    const exc = this.exc();
    // The adopted promise settled: lift DST's mark, copy a rejection raw,
    // cast a fulfilment to T and settle DST through T's settler.
    const rx = this.mb.declareFunc(pair.fn, `%w.async.adoptAsRx:${key}`);
    {
      const c = new Code();
      const E = 2, DST = 3, SRC = 4, V = 5;
      c.localGet(1);
      c.refCast(entryT);
      c.localSet(E);
      c.localGet(E);
      c.structGet(entryT, RACEE_DST);
      c.localSet(DST);
      c.localGet(E);
      c.structGet(entryT, RACEE_SRC);
      c.localSet(SRC);
      c.localGet(DST);
      c.i32Const(0);
      c.structSet(promT, PROM_KIND);
      c.localGet(SRC);
      c.structGet(promT, PROM_STATE);
      c.i32Const(2);
      c.i32Eq();
      c.ifVoid();
      c.localGet(DST);
      c.localGet(SRC);
      c.call(this.proms.settleFrom());
      c.return_();
      c.end();
      c.localGet(SRC);
      c.call(this.promReadDynFn());
      c.refNull(this.dyn.pathT()); // the ROOT path: `$`
      c.call(check);
      c.localSet(V);
      c.globalGet(exc.kindG);
      c.ifVoid();
      c.localGet(DST);
      c.globalGet(exc.kindG);
      c.globalGet(exc.f64G);
      c.globalGet(exc.refG);
      c.globalGet(exc.preG);
      c.i32Const(2);
      c.call(this.proms.settle());
      this.emitCellClearInto(c);
      c.return_();
      c.end();
      this.mb.declareFuncRef(settler);
      c.refFunc(settler);
      c.localGet(DST);
      c.structNew(env);
      c.localGet(V);
      c.call(settler);
      this.mb.setBody(rx, [entryLocal, this.proms.promRef(), this.proms.promRef(), val], c.bytes());
    }
    // NewPromiseResolveThenableJob: the adopted promise's `then`.
    const job = this.mb.declareFunc(pair.fn, `%w.async.adoptAsJob:${key}`);
    {
      const c = new Code();
      const E = 2;
      c.localGet(1);
      c.refCast(entryT);
      c.localSet(E);
      c.localGet(E);
      c.structGet(entryT, RACEE_SRC);
      this.pushReactionClosure(c, rx);
      c.localGet(E);
      c.call(this.proms.subscribeHandled());
      this.mb.setBody(job, [entryLocal], c.bytes());
    }
    const idx = this.mb.declareFunc(this.mb.funcType([this.proms.promRef(), this.dyn.dynRef()], [I32]), `%w.async.adoptAs:${key}`);
    this.adoptAsFns.set(key, idx);
    {
      const c = new Code();
      const P = 0, D = 1, INNER = 2;
      c.localGet(D);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.PROMISE);
      c.i32Ne();
      c.ifVoid();
      c.i32Const(0);
      c.return_();
      c.end();
      // ECMA-262's [[AlreadyResolved]]: a settled or adopting P ignores
      // this resolution entirely.
      c.localGet(P);
      c.structGet(promT, PROM_STATE);
      c.localGet(P);
      c.structGet(promT, PROM_KIND);
      c.i32Const(PROM_KIND_ADOPTING);
      c.i32Eq();
      c.i32Or();
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(promT);
      c.localSet(INNER);
      c.localGet(INNER);
      c.call(this.bridgeRootFn()); // unit P: a bridged promise IS its source
      c.localGet(P);
      c.refEq();
      c.ifVoid();
      this.emitSetCellError(c, "%TypeError", "TypeError", (x) => this.pushStrLitInto(x, "Chaining cycle detected for promise #<Promise>"), null);
      c.localGet(P);
      c.globalGet(exc.kindG);
      c.globalGet(exc.f64G);
      c.globalGet(exc.refG);
      c.globalGet(exc.preG);
      c.i32Const(2);
      c.call(this.proms.settle());
      this.emitCellClearInto(c);
      c.i32Const(1);
      c.return_();
      c.end();
      c.localGet(P);
      c.i32Const(PROM_KIND_ADOPTING);
      c.structSet(promT, PROM_KIND);
      this.pushReactionClosure(c, job);
      c.localGet(P);
      c.localGet(INNER);
      c.structNew(entryT);
      c.call(this.proms.hop());
      c.i32Const(1);
      this.mb.setBody(idx, [this.proms.promRef()], c.bytes());
    }
    return idx;
  },

  /** `%async.settle(P, dynCheck(x → T))` — an async function's typed
   * `return x`: adoption first, else the direct typed settle. False when
   * T has no adoption helper (the caller emits the direct path). */
  emitTypedDynSettle(promise: WExpr, value: TypedDynResolution, loc: SrcLoc): boolean {
    const adopt = this.adoptAsFn(value, loc);
    if (adopt === null) return false;
    const code = this.fn.code;
    const promRef = this.proms.promRef();
    const dynRef = this.dyn.dynRef();
    const p = this.acquireScratch(promRef);
    const d = this.acquireScratch(dynRef);
    this.walkExpr(promise);
    code.localSet(p);
    this.walkExpr(value.value);
    code.localSet(d);
    code.localGet(p);
    code.localGet(d);
    code.call(adopt);
    code.i32Eqz();
    this.openIf();
    code.localGet(p);
    this.emitPayload(this.settled({ ...value, value: { kind: "%wasm.scratch", index: d, type: DYN, loc: value.value.loc } as unknown as IrExpr }, loc), "settle", loc);
    code.i32Const(1);
    code.call(this.proms.settle());
    this.close();
    this.releaseScratch(dynRef, d);
    this.releaseScratch(promRef, p);
    return true;
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    typedResolverKeys: (typeof promiseTypedAdoptPart)["typedResolverKeys"];
    isTypedDynResolution: (typeof promiseTypedAdoptPart)["isTypedDynResolution"];
    jsExitScalarFn: (typeof promiseTypedAdoptPart)["jsExitScalarFn"];
    jsExitArrFn: (typeof promiseTypedAdoptPart)["jsExitArrFn"];
    adoptAsFn: (typeof promiseTypedAdoptPart)["adoptAsFn"];
    emitTypedDynSettle: (typeof promiseTypedAdoptPart)["emitTypedDynSettle"];
  }
}
