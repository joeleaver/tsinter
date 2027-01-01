/* Assembler part: listener closure identity. The marker base and per-k
 * adapter functions, the original closure's registration (board #89),
 * and the universal unwrap with its cascade, which also sees through the
 * adapters around dynamic functions (GH #647).
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { Code } from "../../code.js";
import type { ValType } from "../../module.js";
import { EQ_REF } from "../consts/layout.js";
import { FN_CLOS } from "../../dynb/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const closuresListenerIdentityPart = {
  /** `(eqref) -> eqref` — the universal unwrap's own function TYPE. */
  listenerUnwrapSig(): number {
    if (this.listenerUnwrapSigField === null) {
      this.listenerUnwrapSigField = this.mb.funcType([EQ_REF], [EQ_REF]);
    }
    return this.listenerUnwrapSigField;
  },

  /** The ADAPTER struct of a closure struct: what every closure the
   * compiler puts around another function value is an instance of, and
   * nothing else. Field 1 holds the wrapped function: a typed closure, or
   * the `$dyn` box of a dynamic one. Three producers build one:
   *  - a closure over an `adapterOf` function (a converted parameter or
   *    result; envTypeFor, a final subtype that adds the captures);
   *  - listenerAdapterFn's (fewer parameters, the struct itself);
   *  - dynFnAdapter's (a dynamic function at a typed signature, likewise).
   *
   * The mark is the declared supertype, never the field layout (GH #647).
   * Wasm types are equal when their structure is, so a program's closure
   * that captures one function has the layout an adapter would have, and a
   * test of the layout alone called the function INSIDE a program's
   * wrapper. Structural equality compares the supertype and finality too:
   * this is the only OPEN struct declared directly under a closure struct
   * (every other env is `final`, checked by subStructType), so no other
   * type equals it, in an engine or in wasm2c's canonical type ids, and
   * only types declared under it pass its `ref.test`. */
  fnAdapterBase(clos: number, fn: number): number {
    const hit = this.fnAdapterBases.get(clos);
    if (hit !== undefined) return hit;
    if (this.universalUnwrapFinalized) throw new Error("emitter bug: an adapter struct after the universal unwrap was built");
    const made = this.mb.fnAdapterType(`fnAdapter:${clos}`, [
      { storage: { kind: "ref", nullable: false, typeIndex: fn }, mutable: false },
      { storage: EQ_REF, mutable: false },
    ], clos);
    this.fnAdapterBases.set(clos, made);
    return made;
  },

  /** The per-k adapter FUNCTION: a closure of the FULL elemType
   * signature (`fn`) whose body reads the marker's captured original
   * (refCast down to the k-ary prefix's own closure type — the ONLY
   * place that needs to know it), calls it via the ordinary closure-call
   * convention (self as arg0, then only the FIRST k of the incoming
   * args — `callValue`'s own idiom above), and returns whatever it
   * returns. Standalone helper body (own `Code`, hand-counted depths,
   * `this.fn` untouched) — the same convention `equalsHelper`/
   * `entryIdentity`/`dynFnAdapter` already use for self-contained
   * runtime functions with no unwind of their own. */
  listenerAdapterFn(
    clos: number,
    fn: number,
    fullParams: ValType[],
    results: ValType[],
    k: number,
  ): number {
    const key = `${clos}:${k}`;
    const hit = this.listenerAdapterFns.get(key);
    if (hit !== undefined) return hit;
    const base = this.fnAdapterBase(clos, fn);
    const prefix = this.closPairFor(fullParams.slice(0, k), results);
    const idx = this.mb.declareFunc(fn, `%w.ee.adapter:${clos}:${k}`);
    this.listenerAdapterFns.set(key, idx);
    const w = this.newWalker(1 + fullParams.length);
    const c = w.c;
    const origRef: ValType = { kind: "ref", nullable: false, typeIndex: prefix.clos };
    const orig = this.wlocal(w, origRef);
    c.localGet(0); // env, statically typed (ref null clos) by `fn`'s own signature
    c.refCast(base);
    c.structGet(base, 1);
    c.refCast(prefix.clos);
    c.localSet(orig);
    this.emitHandsOn(c, () => c.localGet(orig));
    c.localGet(orig); // arg0: self (the original's own closure-call convention)
    for (let i = 0; i < k; i++) c.localGet(1 + i);
    c.localGet(orig);
    c.structGet(prefix.clos, 0);
    c.callRef(prefix.fn);
    this.mb.setBody(idx, w.locals, c.bytes());
    this.mb.declareFuncRef(idx);
    return idx;
  },

  /** The universal unwrap's function INDEX — declared lazily on first
   * reference, from ANY identity site, in any order (this method is
   * idempotent and cheap to call repeatedly; only the FIRST call
   * actually reserves the index). Safe to reference before a single
   * `.listeners()` call site has run: the body isn't built yet, only
   * the index is reserved, exactly like any other forward-called
   * function in this backend (`funcIndexByName`'s own two-pass
   * discipline, `run()`'s own comment: "so bodies can call forward"). */
  universalUnwrapFn(): number {
    if (this.universalUnwrapFnField === null) {
      this.universalUnwrapFnField = this.mb.declareFunc(this.listenerUnwrapSig(), "%w.ee.unwrapAny");
    }
    return this.universalUnwrapFnField;
  },

  /** Builds the universal unwrap's BODY: `v` unchanged, unless it is an
   * instance of ANY marker base ever minted (cascaded, disjoint by
   * construction — see this section's own header), in which case the
   * cascade ITERATES TO FIXPOINT (board #85's F1 fix, rev-85's finding):
   * a v whose extracted capture is ITSELF a marker (a widening chained
   * on top of another widening — `narrow` -> `mid` -> `wide`, each step
   * a genuine pureArityDrop) re-enters the SAME cascade against the
   * newly-extracted value, repeating until a non-marker is reached. A
   * SINGLE PASS (the pre-fix shape) answered the intermediate marker
   * instead of the true original — sound only for board #75 alone,
   * whose adapters ever only captured real user closures; #85's
   * producer can capture ANOTHER marker (arityWiden's source expression
   * may itself be the runtime result of an earlier arityWiden), so
   * depth > 1 is a real, reachable shape once #85 exists in the marker
   * family, not a hypothetical.
   *
   * TERMINATION (falsifiable — read this before trusting the loop
   * terminates): a marker's captured field is ALWAYS a value that
   * EXISTED BEFORE the marker did — `fnAdapterBase`/`arityWiden`'s
   * own emission both capture an ALREADY-EVALUATED operand into a
   * FRESHLY `struct.new`'d marker; nothing in this module ever mutates
   * a marker's captured field after construction (it is declared
   * immutable at the struct-type level, `mutable: false`, both fields).
   * So the chain `v -> v.captured -> v.captured.captured -> ...` is
   * STRICTLY MONOTONIC in construction order and therefore ACYCLIC BY
   * CONSTRUCTION — a value can never (directly or transitively) capture
   * itself, so the loop below cannot spin forever; it terminates the
   * first time it reaches a value that fails every `ref.test` (a real,
   * non-marker closure, which — per the DISJOINTNESS note below — is
   * the loop's own only exit condition on any finite input).
   *
   * NESTED-TRAMPOLINE CORRECTNESS (why CALLING a chained marker already
   * worked before this fix, and why only THIS unwrap needed changing):
   * `fnAdapterBase(clos, fn)` declares the marker struct as a
   * `sub` of `clos` — the DESTINATION type of whichever widening minted
   * it. So a marker built for `mid` (`narrow` -> `mid`) is itself a
   * valid `mid`-typed value by ordinary WasmGC struct subtyping; a
   * SECOND widening's trampoline (`mid` -> `wide`) that `refCast`s its
   * captured field down to `mid`'s own clos type and `callRef`s it
   * therefore succeeds on a marker EXACTLY as it would on a real
   * `mid`-typed closure — dispatching into the marker's OWN trampoline,
   * which does its own extract-and-call one level further down. Nested
   * trampolines cascade correctly through ordinary subtyping with ZERO
   * extra work, at any depth, and never needed fixing — only IDENTITY
   * COMPARISON (this function) ever answered the wrong value, because
   * it is the one place a marker's presence is observed rather than
   * dispatched through.
   *
   * CROSS-FAMILY COMPOSITION (no pin exists for this — read before
   * lifting the fence that currently blocks it): a board #75 listener
   * adapter capturing a board #85 arityWiden marker (or the reverse) is
   * SC1090-unreachable today (rev-85 confirmed, base-identical) — no
   * corpus or hand-written program can currently construct that shape.
   * This loop is PROVENANCE-AGNOSTIC by construction (every `ref.test`
   * below runs against `fnAdapterBases`, one list shared by every
   * marker-minting call site regardless of which board's code minted a
   * given base — see the DISJOINTNESS note), so it already covers the
   * composed shape correctly; if that SC1090 fence is ever lifted, this
   * loop needs NO change, but board #75/#85's own gates should still
   * confirm it with a real pin at that time, not just infer it from
   * this note.
   *
   * GH #647: an adapter made from a dynamic function (`dynFnAdapter`: a
   * closure of some other signature around a FUNC box) is a marker too. What
   * it captured is the box, so the cascade (`fnUnderFn`) answers the box,
   * and the function's identity is the closure the box carries. A box
   * existed before the adapter around it, so termination holds as above.
   * String, Number and Boolean have two closures, the typed one a
   * TypeScript source takes as a value and the dynamic function's own; the
   * dynamic one stands for both.
   *
   * Called once, at the end of the module run (`run` and `runLibrary`),
   * when no more bodies are built: a late body can still mint an adapter.
   * A no-op if `universalUnwrapFn` was never called by anything (no
   * identity site anywhere in the module needed it). */
  finalizeListenerUnwrap(): void {
    if (this.universalUnwrapFinalized) return;
    this.universalUnwrapFinalized = true;
    const dynAdapters = this.dynFnAdapters.size > 0;
    this.finishDynFnBoxes(dynAdapters);
    if (this.universalUnwrapFnField !== null) {
      const c = new Code();
      c.loop();
      if (dynAdapters) {
        const { dyn } = this;
        c.localGet(0);
        c.call(this.fnUnderFn());
        c.localTee(0);
        c.refTest(dyn.dynT());
        c.ifVoid();
        dyn.fnPayload(c, (x) => {
          x.localGet(0);
          x.refCast(dyn.dynT());
        });
        c.structGet(dyn.fnT(), FN_CLOS);
        c.localSet(0);
        c.br(1); // the box's own closure can be an adapter
        c.end();
      } else {
        this.emitUnwrapCascade(c, dynAdapters);
      }
      c.end();
      for (const ctor of this.primitiveCtorClosures()) {
        if (!this.primitiveCtorBuilt(ctor.name)) continue;
        c.globalGet(ctor.global);
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        c.localGet(0);
        c.globalGet(ctor.global);
        c.refEq();
        c.ifVoid();
        this.dyn.fnPayload(c, (x) => x.call(this.primitiveCtorHelper(ctor.name)));
        c.structGet(this.dyn.fnT(), FN_CLOS);
        c.return_();
        c.end();
        c.end();
      }
      c.localGet(0);
      this.mb.setBody(this.universalUnwrapFnField, [], c.bytes());
    }
    if (this.fnUnderFnField !== null) {
      const c = new Code();
      c.loop();
      this.emitUnwrapCascade(c, dynAdapters);
      c.end();
      c.localGet(0);
      this.mb.setBody(this.fnUnderFnField, [], c.bytes());
    }
  },

  /** GH #1467: completes the box functions with the step that looks under
   * the adapters. A box function asks only for the adapters of its OWN
   * closure type `$clos`, usually none, and validation is what makes that
   * enough: its parameter is a `(ref null $clos)`, so whatever the value was
   * in the source, its type has `$clos` in its supertype chain. An
   * adapter's chain is itself (or its env struct, then itself), then the
   * closure struct it was made for, and closure structs have no supertype.
   * So that closure struct IS `$clos` for the engine.
   *
   * "Is" means equal in structure, not in index: closPairFor interns a
   * signature by the indices in it, and two of those can name equal types.
   * Hence the comparison by canonicalTypes.
   *
   * After a hit the full walk does the rest: what was wrapped can be an
   * adapter of any other closure type. */
  finishDynFnBoxes(dynAdapters: boolean): void {
    if (this.dynFnBoxBodies.length === 0) return;
    const adaptersOf = new Map<number, Set<number>>();
    const canon = this.fnAdapterBases.size > 0 ? this.mb.canonicalTypes() : [];
    for (const [clos, base] of this.fnAdapterBases) {
      const same = adaptersOf.get(canon[clos]!) ?? new Set<number>();
      adaptersOf.set(canon[clos]!, same.add(canon[base]!));
    }
    for (const { idx, clos, orig, readsOrig, head, tail } of this.dynFnBoxBodies) {
      const bases = dynAdapters || readsOrig ? [...(adaptersOf.get(canon[clos]!) ?? [])] : [];
      const c = new Code();
      c.w.raw(head);
      if (readsOrig) {
        c.localGet(0);
        c.localSet(orig);
      }
      for (const base of bases) {
        c.localGet(0);
        c.refTest(base);
        c.ifVoid();
        c.localGet(0);
        c.call(this.fnUnderFn());
        c.localSet(orig);
        if (dynAdapters) {
          c.localGet(orig);
          c.refTest(this.dyn.dynT());
          c.ifVoid();
          c.localGet(orig);
          c.refCast(this.dyn.dynT());
          c.return_();
          c.end();
        }
        c.end();
      }
      c.w.raw(tail);
      this.mb.setBody(idx, readsOrig || bases.length > 0 ? [EQ_REF] : [], c.bytes());
    }
  },

  /** `%w.fn.under(fn) → eqref`: what is under the adapters around a typed
   * closure: the closure the program wrote, or, when an adapter was made
   * from a dynamic function, that function's `$dyn` box. Its body is built
   * with the universal unwrap's. */
  fnUnderFn(): number {
    this.fnUnderFnField ??= this.mb.declareFunc(this.listenerUnwrapSig(), "%w.fn.under");
    return this.fnUnderFnField;
  },

  /** The cascade, directly inside a `loop`: a closure (local 0) that is an
   * adapter is replaced by what it wraps and the loop runs again; with
   * `dynBox`, a wrapped dynamic function's box returns. Any other value
   * falls through. A value is an instance of at most one adapter struct
   * (the DISJOINTNESS note), so their order does not matter. */
  emitUnwrapCascade(c: Code, dynBox: boolean): void {
    for (const base of this.fnAdapterBases.values()) {
      c.localGet(0);
      c.refTest(base);
      c.ifVoid();
      c.localGet(0);
      c.refCast(base);
      c.structGet(base, 1);
      c.localSet(0);
      if (dynBox) {
        c.localGet(0);
        c.refTest(this.dyn.dynT());
        c.ifVoid();
        c.localGet(0);
        c.return_();
        c.end();
      }
      c.br(1);
      c.end();
    }
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    listenerUnwrapSig: (typeof closuresListenerIdentityPart)["listenerUnwrapSig"];
    fnAdapterBase: (typeof closuresListenerIdentityPart)["fnAdapterBase"];
    listenerAdapterFn: (typeof closuresListenerIdentityPart)["listenerAdapterFn"];
    universalUnwrapFn: (typeof closuresListenerIdentityPart)["universalUnwrapFn"];
    finalizeListenerUnwrap: (typeof closuresListenerIdentityPart)["finalizeListenerUnwrap"];
    finishDynFnBoxes: (typeof closuresListenerIdentityPart)["finishDynFnBoxes"];
    fnUnderFn: (typeof closuresListenerIdentityPart)["fnUnderFn"];
    emitUnwrapCascade: (typeof closuresListenerIdentityPart)["emitUnwrapCascade"];
  }
}
