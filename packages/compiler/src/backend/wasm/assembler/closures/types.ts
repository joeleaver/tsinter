/* Assembler part: the closure and box types. Closure pairs and
 * signatures, the boxes of captured bindings and their TDZ, environment
 * types, and the resumable lowering's frame base and resume pair.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrLocal, IrType, SrcLoc } from "../../../../ir/nodes.js";
import type { ValType } from "../../module.js";
import type { WFunction } from "../../smb/wir.js";
import { valKey } from "../code-helpers.js";
import { EQ_REF } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const closuresTypesPart = {
  /** The (closure struct, function type) pair for a wasm-level signature. */
  closPairFor(params: ValType[], results: ValType[]): { clos: number; fn: number } {
    const key = `${params.map(valKey).join(",")}=>${results.map(valKey).join(",")}`;
    const cached = this.closSigs.get(key);
    if (cached !== undefined) return cached;
    const base = this.mb.recGroup2(`closrec:${key}`, (b) => [
      {
        kind: "struct",
        fields: [{ storage: { kind: "ref", nullable: false, typeIndex: b + 1 }, mutable: false }],
        sub: { supers: [], final: false },
      },
      {
        kind: "func",
        params: [{ kind: "ref", nullable: true, typeIndex: b }, ...params],
        results,
      },
    ]);
    this.mb.markClosureStruct(base);
    const made = { clos: base, fn: base + 1 };
    this.closSigs.set(key, made);
    return made;
  },

  /** The shared trailing-slot representation for a rest-typed func value's
   * synthesized last parameter — read by BOTH closSigFor (below, the hard/
   * mapType-opt-in arm) and mapTypeSoft's own func arm, so the two never
   * independently drift on what a boxed rest vector looks like. */
  restTrailingValType(): ValType {
    return this.dyn.dynRef();
  },

  /** The pair for an IR func TYPE — honest refusals for unmappable
   * components; a rest-marked type is refused by default unless the
   * caller opts in, and a distinct key covers restAbi "jsval", which
   * only `jsvalRest` callers admit (unit A1): the ISLAND-REST type SPELLS
   * its trailing engine array as its last declared parameter, so its
   * wasm signature is the declared list as it stands — no hidden slot.
   * Only the sites that pass that array explicitly opt in: the value's
   * own representation (mapType/mapTypeSoft), `callValue` (whose IR
   * args carry the arrLit), and the dyn box/thunk pair (which packs the
   * surplus itself). Every fixed-arity caller (static-API callbacks,
   * listeners, the dynCheck adapter) keeps the refusal — calling the
   * closure positionally there would bind a plain argument to the rest
   * slot. The TYPED rest (restAbi "array", GH #725) is spelled the same
   * way — its last declared parameter is the rest array or tuple — and
   * admitted by the same `jsvalRest` callers, each of which packs that
   * slot itself (callValue's args carry the frontend's pack; the thunk
   * packs the surplus of a dynamic call), under its own refusal key. */
  closSigFor(
    t: IrType & { kind: "func" },
    loc: SrcLoc | undefined,
    optIn = false,
    jsvalRest = false,
  ): { clos: number; fn: number } | null {
    if (t.rest === true && t.restAbi !== undefined) {
      if (!jsvalRest) {
        this.refuse(t.restAbi === "jsval" ? "type:func-rest-jsval" : "type:func-rest-array", loc);
        return null;
      }
      const jparams: ValType[] = [];
      for (const p of t.params) {
        const v = this.mapType(p, loc);
        if (v === null) return null;
        jparams.push(v);
      }
      let jresults: ValType[] = [];
      if (t.ret.kind !== "void") {
        const r = this.mapType(t.ret, loc);
        if (r === null) return null;
        jresults = [r];
      }
      return this.closPairFor(jparams, jresults);
    }
    if (t.rest === true && !optIn) {
      this.refuse("type:func-rest", loc);
      return null;
    }
    const params: ValType[] = [];
    for (const p of t.params) {
      const v = this.mapType(p, loc);
      if (v === null) return null;
      params.push(v);
    }
    if (t.rest === true) params.push(this.restTrailingValType());
    let results: ValType[] = [];
    if (t.ret.kind !== "void") {
      const r = this.mapType(t.ret, loc);
      if (r === null) return null;
      results = [r];
    }
    return this.closPairFor(params, results);
  },

  /** The pair for a declared FUNCTION's own signature (soft — pass 1). */
  fnClosPair(fn: WFunction): { clos: number; fn: number } {
    const params = fn.params.map((p) => this.mapTypeSoft(p.type));
    const results = fn.returnType.kind === "void" ? [] : [this.mapTypeSoft(fn.returnType)];
    return this.closPairFor(params, results);
  },

  /** One-field mutable box per captured-value representation; ref-typed
   * payloads store nullable (the TDZ-empty state). */
  boxTypeFor(v: ValType): number {
    const storage: ValType = v.kind === "ref" ? { ...v, nullable: true } : v;
    return this.mb.structType([{ storage, mutable: true }]);
  },

  boxRefFor(v: ValType): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.boxTypeFor(v) };
  },

  /** The IR's TDZ contract: the NULL slot IS the sentinel — so a TDZ box
   * over a NON-ref payload rides one extra indirection (a one-field inner
   * struct, the C runtime's pointer-slot shape for tdz scalars). Null
   * when the payload is already a ref (its own nullability serves). */
  tdzInnerFor(v: ValType): number | null {
    return v.kind === "ref" ? null : this.mb.structType([{ storage: v, mutable: false }]);
  },

  /** The box type for a LOCAL — tdz-aware where the plain valtype box is
   * not. Every box site must go through this (a plain boxTypeFor on a
   * tdz scalar would make the read's null test type-invalid). */
  boxTypeForLocal(local: IrLocal): number {
    const soft = this.mapTypeSoft(local.type);
    if (local.tdz !== true) return this.boxTypeFor(soft);
    const inner = this.tdzInnerFor(soft);
    return inner === null
      ? this.boxTypeFor(soft)
      : this.boxTypeFor({ kind: "ref", nullable: true, typeIndex: inner });
  },

  boxRefForLocal(local: IrLocal): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.boxTypeForLocal(local) };
  },

  /** The env struct for a function with captures: code + one box ref per
   * capture, a subtype of the signature's closure struct. A compiler
   * adapter's is a subtype of the signature's ADAPTER struct instead
   * (fnAdapterBase), whose field 1, the wrapped function, comes before the
   * captures (envCaptureField). */
  envTypeFor(fn: WFunction): number {
    const pair = this.fnClosPair(fn);
    return this.mb.subStructType(
      `env:${fn.name}`,
      [
        { storage: { kind: "ref", nullable: false, typeIndex: pair.fn }, mutable: false },
        ...(fn.adapterOf === undefined ? [] : [{ storage: EQ_REF, mutable: false }]),
        ...(fn.captures ?? []).map((c) => {
          // Capture entries inherit tdz from their LOCAL twin (the IR
          // lists every capture in locals too) — a tdz scalar's box type
          // differs, and env fields must agree with the local slots.
          const local = fn.locals.find((l) => l.id === c.localId);
          const storage =
            local !== undefined ? this.boxRefForLocal(local) : this.boxRefFor(this.mapTypeSoft(c.type));
          return { storage, mutable: false };
        }),
      ],
      fn.adapterOf === undefined ? pair.clos : this.fnAdapterBase(pair.clos, pair.fn),
    );
  },

  /** The env struct field of a function's capture `i`. */
  envCaptureField(fn: WFunction, i: number): number {
    return (fn.adapterOf === undefined ? 1 : 2) + i;
  },

  frameBaseType(): number {
    this.frameBaseField ??= this.mb.openStructType("%frameBase", []);
    return this.frameBaseField;
  },

  /** The signature EVERY resume has: (frame base) → void. The waiter
   * queue's call_ref goes through this pair, and so does every `closure`
   * node over a resume (the lowering types them the same way). */
  resumeClosPair(): { clos: number; fn: number } {
    return this.closPairFor([{ kind: "ref", nullable: true, typeIndex: this.frameBaseType() }], []);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    closPairFor: (typeof closuresTypesPart)["closPairFor"];
    restTrailingValType: (typeof closuresTypesPart)["restTrailingValType"];
    closSigFor: (typeof closuresTypesPart)["closSigFor"];
    fnClosPair: (typeof closuresTypesPart)["fnClosPair"];
    boxTypeFor: (typeof closuresTypesPart)["boxTypeFor"];
    boxRefFor: (typeof closuresTypesPart)["boxRefFor"];
    tdzInnerFor: (typeof closuresTypesPart)["tdzInnerFor"];
    boxTypeForLocal: (typeof closuresTypesPart)["boxTypeForLocal"];
    boxRefForLocal: (typeof closuresTypesPart)["boxRefForLocal"];
    envTypeFor: (typeof closuresTypesPart)["envTypeFor"];
    envCaptureField: (typeof closuresTypesPart)["envCaptureField"];
    frameBaseType: (typeof closuresTypesPart)["frameBaseType"];
    resumeClosPair: (typeof closuresTypesPart)["resumeClosPair"];
  }
}
