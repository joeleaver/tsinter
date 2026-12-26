/* Assembler part: functions. A function's body walk, with the lifted
 * %str.chars body emitted directly.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrLocal } from "../../../../ir/nodes.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WFunction, WStmt } from "../../smb/wir.js";
import type { Range } from "../../i32.js";
import { flatReadIds, windowReadIds, accumulatingIds } from "../string-prescan.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const walkFunctionPart = {
  /* ── functions ──────────────────────────────────────────────────────── */

  /** Board #299: the frontend's lifted `%str.chars` helper (`[...s]` /
   * `Array.from(s)`, lowering/containers/array-from.ts buildStrCharsFn — the string
   * iterator's cpAt loop pushing each piece) gets strings.ts's one-pass
   * %w.str.chars as its whole body: the same pieces in the same order,
   * without a call, a growth check and a length read per character
   * (Node's own spread of a string is a builtin fast path; the walked
   * loop stayed 4x behind it at 4 MB). Answers false, leaving the
   * ordinary walk, for any helper of another shape. */
  emitStrCharsBody(fn: WFunction): boolean {
    const p = fn.params[0];
    if (fn.params.length !== 1 || p === undefined || p.type.kind !== "string") return false;
    const ret = fn.returnType;
    if (ret.kind !== "array" || ret.elem.kind !== "string") return false;
    const idx = this.funcIndexByName.get(fn.name);
    if (idx === undefined) return false;
    const c = new Code();
    c.localGet(1); // arg0 is the closure (uniform ABI)
    this.emitFlat(c);
    c.call(this.strs.chars());
    this.mb.setBody(idx, [], c.bytes());
    return true;
  },

  walkFunction(fn: WFunction): void {
    // Whole-function shapes, tested BEFORE the body: async and generators
    // need the fiber/state-machine lowering, so the constructs inside
    // their bodies are not what blocks the function and must not be
    // reported as though they were.
    if (fn.async === true) this.refuse("fn:async", fn.loc);
    if (fn.generator !== undefined) this.refuse("fn:generator", fn.loc);

    // Wasm layout: arg0 = the closure, declared params from 1. A BOXED
    // local's slot holds its box ref (all access goes through the box);
    // everything else holds its value. A boxed PARAM arrives as a raw
    // argument and is re-boxed into its own slot by the prologue — the
    // argument slot itself is never referenced again.
    const localIndex = new Map<string, number>();
    const localById = new Map<string, IrLocal>();
    for (const l of fn.locals) localById.set(l.id, l);
    const localsOut: ValType[] = [];
    const boxedParamInits: { argIndex: number; slot: number; box: number }[] = [];
    fn.params.forEach((p, i) => {
      if (localById.get(p.localId)?.boxed === true) {
        const soft = this.mapTypeSoft(p.type);
        const slot = fn.params.length + 1 + localsOut.length;
        localsOut.push(this.boxRefFor(soft));
        localIndex.set(p.localId, slot);
        boxedParamInits.push({ argIndex: i + 1, slot, box: this.boxTypeFor(soft) });
      } else {
        localIndex.set(p.localId, i + 1);
      }
    });
    const i32Locals = this.i32Plan.locals.get(fn.name) ?? new Map<string, Range>();
    for (const l of fn.locals) {
      if (localIndex.has(l.id)) continue; // a param — already indexed
      localIndex.set(l.id, fn.params.length + 1 + localsOut.length);
      localsOut.push(l.boxed === true ? this.boxRefForLocal(l) : i32Locals.has(l.id) ? I32 : this.mapTypeSoft(l.type));
    }
    // Flat shadows (strings unit S1) for every unboxed string binding,
    // params included — all start null ("not yet flattened").
    const flatShadow = new Map<string, number>();
    const shadowed = new Set<string>();
    for (const p of fn.params) if (p.type.kind === "string" && localById.get(p.localId)?.boxed !== true) shadowed.add(p.localId);
    for (const l of fn.locals) if (l.type.kind === "string" && l.boxed !== true) shadowed.add(l.id);
    for (const id of shadowed) {
      flatShadow.set(id, fn.params.length + 1 + localsOut.length);
      localsOut.push(this.strRef);
    }
    const eagerFlat = shadowed.size > 0 ? flatReadIds(fn.body, shadowed, this.nodesLive, this.strViewsLive) : new Set<string>();
    if (this.nodesLive && eagerFlat.size > 0) for (const id of accumulatingIds(fn.body, eagerFlat, this.strViewsLive)) eagerFlat.delete(id);
    const winShadow = new Map<string, { b: number; off: number; len: number }>();
    if (this.strViewsLive && shadowed.size > 0) {
      // Read only through window readers (no flat read at all — a
      // binding read flat keeps its flat shadow alone).
      const flatRead = flatReadIds(fn.body, shadowed, this.nodesLive, true);
      for (const id of windowReadIds(fn.body, shadowed)) {
        if (flatRead.has(id)) continue;
        const b = fn.params.length + 1 + localsOut.length;
        localsOut.push(this.strRef, I32, I32);
        winShadow.set(id, { b, off: b + 1, len: b + 2 });
      }
    }
    this.fn = {
      fn,
      code: new Code(),
      i32Locals,
      localIndex,
      localById,
      localsOut,
      flatShadow,
      eagerFlat,
      winShadow,
      scratchFree: new Map(),
      depth: 0,
      control: [],
      chainBinds: new Map(),
      tryStack: [],
      catches: 0,
      heard: null,
      unwinding: false,
      finallyStack: [],
      pretLocal: null,
      topStmtIndex: -1,
      closedTuples: null,
    };

    this.fn.code.tracksCalls = true;

    // Library mode: the call-depth counter (SEMANTICS.md S142) — one up at
    // entry (past max_depth: the uncatchable RangeError stop), one down
    // before every return and at the fall-through end.
    if (this.lib !== null) {
      const code = this.fn.code;
      code.globalGet(this.libDepthG);
      code.i32Const(1);
      code.i32Add();
      code.globalSet(this.libDepthG);
      code.globalGet(this.libDepthG);
      code.i32Const(this.lib.maxDepth);
      code.i32GtU();
      code.ifVoid();
      code.call(this.libDepthFail());
      code.end();
      const depthG = this.libDepthG;
      code.returnHook = (c) => {
        c.globalGet(depthG);
        c.i32Const(1);
        c.i32Sub();
        c.globalSet(depthG);
      };
    }
    // Every other return says that no error left the function.
    if (this.checkedBefore !== null) {
      const state = this.fn;
      const outer = state.code.returnHook;
      state.code.returnHook = (c) => {
        outer?.(c);
        if (!state.unwinding) this.emitUnwound(c, 0);
      };
      this.emitTakeHeard();
    }
    // Prologue 1: re-box captured params.
    for (const init of boxedParamInits) {
      this.fn.code.localGet(init.argIndex);
      this.fn.code.structNew(init.box);
      this.fn.code.localSet(init.slot);
    }

    // Prologue 2: dyn slots open at THE undefined box, never a null ref.
    // An implicit-any `let` with no initializer IS `undefined` in JS, and
    // a null box would trap the first kind read instead of answering it —
    // the same reasoning emitFieldSeed applies to undefined-armed fields.
    // The frontend spells most of these out as `dynFrom(undefined)`
    // initializers, so this is the FLOOR rather than the usual path; a
    // BOXED local is skipped because its box is minted at its varDecl and
    // because a tdz slot's null IS the before-initialization sentinel.
    // jsval does NOT join dyn here (increment 21 review, mutation-proved
    // unforced): every jsval local the frontend produces already arrives
    // with an explicit initializer (jsMarshal/dynFromJsval/jsOp), unlike
    // dyn's `let` floor. Measured, not assumed: deleting the jsval seed
    // changed no PROGRAM's OUTPUT across the whole suite (bytes DID
    // change on 7 of 14 shapes probed directly — the seed's own code
    // executed and left its trace in the binary — but nothing ever
    // DEPENDED on the value it wrote, so nothing observable moved). Re-add
    // only if a real frontend-emitted uninitialized jsval local is found
    // (measure first).
    for (const l of fn.locals) {
      if (l.type.kind !== "dyn" || l.boxed === true) continue;
      if (fn.params.some((p) => p.localId === l.id)) continue;
      this.fn.code.globalGet(this.dyn.undefinedGlobal());
      this.fn.code.localSet(localIndex.get(l.id)!);
    }

    // Captures prologue: downcast arg0 to this function's env and unpack
    // each capture's BOX into its slot.
    const captures = fn.captures ?? [];
    if (captures.length > 0) {
      const env = this.envTypeFor(fn);
      const code = this.fn.code;
      const envScratch = this.acquireScratch({ kind: "ref", nullable: true, typeIndex: env });
      code.localGet(0);
      code.refCast(env);
      code.localSet(envScratch);
      captures.forEach((c, i) => {
        code.localGet(envScratch);
        code.structGet(env, this.envCaptureField(fn, i));
        this.rawSlotSet(c.localId);
      });
      this.releaseScratch({ kind: "ref", nullable: true, typeIndex: env }, envScratch);
    }

    // NOT this.walkBody(fn.body) — that generic helper is also what
    // nested if/for/while/block bodies call, and this loop's own
    // topStmtIndex tracking must count ONLY this function's own TOP-
    // LEVEL statements (errata item 3's ordering condition).
    fn.body.forEach((s, i) => {
      this.fn.topStmtIndex = i;
      this.walkStmt(s);
    });
    // Non-void functions never fall off the end (the frontend appends the
    // implicit return on every path — see appendImplicitUndefinedReturn),
    // but wasm validation can't see that guarantee. A trailing unreachable
    // IS the fall-through point: validation passes on the guarantee's
    // strength, and a frontend that ever breaks it traps loudly here.
    if (fn.returnType.kind !== "void") this.fn.code.unreachable();
    else if (this.fn.code.returnHook !== null) this.fn.code.returnHook(this.fn.code);

    // The signature gate, AFTER the body: the census should surface the
    // body's constructs (the real work items), not the types they imply —
    // a type: refusal here means a function whose body is fully in-tier
    // still binds a representation the tier lacks.
    for (const p of fn.params) this.mapType(p.type, fn.loc);
    if (fn.returnType.kind !== "void") this.mapType(fn.returnType, fn.loc);
    for (const l of fn.locals) {
      if (!fn.params.some((p) => p.localId === l.id)) this.mapType(l.type, fn.loc);
    }

    const index = this.funcIndexByName.get(fn.name);
    if (index === undefined) throw new Error(`walked undeclared function "${fn.name}"`);
    // Entry fill of the eager string params' shadows (the call is their
    // first write). Built after the body only so it can sit in front.
    const prologue = new Code();
    for (const p of fn.params) {
      // A window shadow (strings unit S3) is filled on entry too.
      const w = this.fn.winShadow.get(p.localId);
      if (w !== undefined) this.slices.emitWindowFill(prologue, this.localIndex(p.localId), w.b, w.off, w.len);
      if (!this.fn.eagerFlat.has(p.localId)) continue;
      prologue.localGet(this.localIndex(p.localId));
      this.emitFlat(prologue);
      prologue.localSet(this.fn.flatShadow.get(p.localId)!);
    }
    const bodyBytes = this.fn.code.bytes();
    const pro = prologue.bytes();
    const all = new Uint8Array(pro.length + bodyBytes.length);
    all.set(pro, 0);
    all.set(bodyBytes, pro.length);
    this.mb.setBody(index, this.fn.localsOut, all);
  },

  walkBody(body: WStmt[]): void {
    for (const s of body) this.walkStmt(s);
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    emitStrCharsBody: (typeof walkFunctionPart)["emitStrCharsBody"];
    walkFunction: (typeof walkFunctionPart)["walkFunction"];
    walkBody: (typeof walkFunctionPart)["walkBody"];
  }
}
