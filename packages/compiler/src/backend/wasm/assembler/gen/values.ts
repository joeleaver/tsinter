/* Assembler part: a generator's resume values: the GenInfo behind each
 * %gen.* seam op, the out value, the IteratorResult record, and the
 * resume call that builds it.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import {
  type IrExpr,
  type IrType,
  type SrcLoc,
  isUnitType,
  typeEquals,
  typeKey,
  DYN,
  NULL_T,
  UNDEFINED_T,
} from "../../../../ir/nodes.js";
import { GEN_DONE, GEN_RUNNING, type GenInfo } from "../../generators.js";
import type { ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import type { PlainRecordInfo } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const genValuesPart = {
  /** Every `%gen.*` seam op except `%gen.new` (which builds a GenInfo
   * from its own `type` field directly — there is no `gen` expression
   * yet at that point) reaches its generator's GenInfo the SAME way:
   * through the STATIC type of the `gen: WExpr` operand every one of
   * them carries (always `this.genRef()`'s own recordGet type at the
   * pass level — statemachine.ts never builds one any other way). A
   * non-generator type here is an emitter bug (the pass's own
   * contract), never a generator shape to refuse. */
  genInfoFor(t: IrType, loc: SrcLoc): GenInfo {
    if (t.kind !== "generator") throw new Error(`generator seam op with a non-generator type at ${loc.file}`);
    return this.gens.info(t);
  },

  /** Wrap a yieldT/retT-typed operand into $gen.out's V representation —
   * `%gen.suspend`'s suspend value and `%gen.complete`'s return value
   * share this exactly, both retagging the SAME field through the SAME
   * rules. `value` is the RAW, un-retagged operand (`null` for a bare
   * `yield;`/void return), normalized here to the undefined literal —
   * the same "no operand to evaluate" shape `unionWrap`'s own unit-arm
   * case documents. Leaves the wrapped value on the stack; never writes
   * `out` itself (the two callers differ on what ELSE they write
   * alongside it — suspend also sets state=SUSPENDED, complete also
   * sets state=DONE — so this stays a pure "compute the value" step).
   *
   * Three shapes, in order: (1) `out` is dyn (either channel is dyn) —
   * the operand rides through unchanged if it is already dyn-typed
   * itself (the frontend already boxed it, coercing into a dyn-typed
   * channel), otherwise a fresh `dynFrom` box, reusing the emitter's own
   * scalar-boxing machinery rather than a second one. (2) the operand's
   * own static type is ALREADY a union (a union-typed yieldT/retT, or a
   * value the frontend coerced into one) — `unions.retag` re-wraps it
   * from ITS tag scheme into V's, the one case that genuinely needs the
   * dispatch helper (2014-generators-values.ts's `mixed(): Generator<
   * number | string, void, unknown>` is the corpus witness). (3) a
   * concrete arm — a plain tag lookup and an `armStruct` wrap, exactly
   * `unionWrap`'s own shape, with `genKey` standing in for a `unionId`
   * that only needs to be a stable STRING (unions.ts's own doc: struct
   * types unify structurally, not nominally, so this never has to match
   * whatever unionId genResultRecord minted for V at frontend time). */
  emitGenOutValue(value: WExpr | null, info: GenInfo, genKey: string, loc: SrcLoc): void {
    const code = this.fn.code;
    const v: WExpr = value ?? { kind: "unitLit", unit: "undefined", type: UNDEFINED_T, loc };
    const vt = v.type;

    if (info.outArms.kind === "dyn") {
      if (vt.kind === "dyn") {
        this.walkExpr(v);
      } else {
        // The yield/return operand is always ordinary frontend-emitted
        // IR (never one of this file's own %async./%gen. seam kinds) —
        // the cast matches statemachine.ts's own widenExpr exactly, just
        // inlined: this is the one place that node gets embedded inside
        // an ordinary IrExpr (dynFrom) rather than walked directly.
        this.walkExpr({ kind: "dynFrom", value: v as IrExpr, type: DYN, loc });
      }
      return;
    }

    const vArms: readonly IrType[] =
      info.outArms.kind === "arms" ? info.outArms.arms : [NULL_T, UNDEFINED_T].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));

    if (vt.kind === "union") {
      const fromArms = this.unionDef(vt.unionId).arms;
      const toTag = (t: IrType): number => vArms.findIndex((a) => typeEquals(a, t));
      const helper = this.unions.retag(vt.unionId, fromArms, genKey, toTag, (t) => this.mapTypeSoft(t), (tTag) => this.unionClasses.refine(genKey, vArms, tTag));
      this.walkExpr(v);
      code.call(helper);
      return;
    }

    const tag = vArms.findIndex((a) => typeEquals(a, vt));
    if (tag < 0) {
      throw new Error(
        `emitGenOutValue: no V arm for operand type ${vt.kind} (value kind ${v.kind}) at ${loc.file}`,
      );
    }
    if (isUnitType(vt)) {
      code.globalGet(this.unions.unitGlobal(vArms, tag));
      return;
    }
    const st = this.unions.armStruct(genKey, tag, this.mapTypeSoft(vt));
    // A plain slot holding undefined yields undefined (S119).
    this.walkExpr(v);
    this.emitSlotBox(code, genKey, vArms, tag, st);
  },

  /** Build a genResume IteratorResult record `{value, done}` — recT's own
   * interned shape (genResultRecord, shared with mapType's IteratorResult
   * alias so a plain `const r = g.next()` binds and reads flow) — pushed
   * fully formed, both fields always real, never dropped. `pushValue`/
   * `pushDone` each push their OWN operand; this only SEQUENCES them into
   * the struct's actual field order (index-ascending — canonical name-
   * sorted storage, "done" < "value" today — read from `fieldIndex`
   * rather than assumed, the same discipline `recordLit`'s own emission
   * follows). */
  emitIterResult(recInfo: PlainRecordInfo, pushValue: () => void, pushDone: () => void): void {
    const valueIdx = recInfo.fieldIndex.get("value");
    const doneIdx = recInfo.fieldIndex.get("done");
    if (valueIdx === undefined || doneIdx === undefined) {
      throw new Error("genResume: IteratorResult record missing a value/done field");
    }
    if (doneIdx < valueIdx) {
      pushDone();
      pushValue();
    } else {
      pushValue();
      pushDone();
    }
    this.fn.code.structNew(recInfo.struct);
  },

  /** Call through `$gen.resume` and build the resulting IteratorResult —
   * the ONE construction site genResume's "next" and "return" modes both
   * share for their resuming path (see the case's own header comment).
   * The call mirrors `callValue`'s protocol exactly (push the closure as
   * arg0/env, the ONE explicit param resume's signature takes — the frame
   * base, `resumeClosPair`'s own `(frameBase) -> void` — then the closure
   * again to fetch the fn pointer for `callRef`); resume is never
   * statically known here, so there is no direct-call shortcut the way
   * `buildWrapper`'s captureless kick gets. The pending check afterward is
   * UNCONDITIONAL — the design doc's own protocol, not gated on the
   * generic may-throw table (never built with catchArm's generator-only
   * "leave the cell set, return normally" exit in mind). `out` is read
   * back verbatim (already V-shaped by construction — `emitGenOutValue`'s
   * job, write side only); `done` reads the POST-resume state directly,
   * never a value cached before the call. */
  emitResumeCallAndResult(g: number, info: GenInfo, recInfo: PlainRecordInfo, dropRead?: DropRead): void {
    const code = this.fn.code;
    const pair = this.resumeClosPair();
    const closRef: ValType = { kind: "ref", nullable: true, typeIndex: pair.clos };
    const c = this.acquireScratch(closRef);
    // RUNNING is written HERE, nowhere else: `%gen.suspend`/`%gen.complete`
    // write SUSPENDED/DONE at their own points (the exit side), and this
    // call site is the ONE place resume is ever invoked (the entry side)
    // — symmetric with those two. Without this write the reentrancy check
    // above (case "genResume"'s own `state === RUNNING` test) can never
    // fire: nothing else in the module ever produces GEN_RUNNING, so a
    // generator resuming ITSELF from inside its own body would recurse
    // through `resume` unchecked instead of throwing — caught by this
    // slice's own reentrancy regression test (wasm-emitter.test.ts),
    // which stack-overflowed before this write was added.
    code.localGet(g);
    code.i32Const(GEN_RUNNING);
    code.structSet(info.struct, info.idx.state);
    code.localGet(g);
    code.structGet(info.struct, info.idx.resume);
    code.localSet(c);
    code.localGet(c); // arg0: the closure itself (selfRef, env)
    code.localGet(g);
    code.structGet(info.struct, info.idx.frame); // the ONE explicit arg: frame base
    code.localGet(c);
    code.structGet(pair.clos, 0);
    // What the body doesn't catch goes to whoever resumes it.
    this.emitBeforeCallee("pending");
    code.callRef(pair.fn);
    this.releaseScratch(closRef, c);
    this.emitCalleeCheck("pending");

    const outRef = this.unions.baseRef();
    const v = dropRead === undefined ? -1 : this.emitParkedOrOut(g, info, outRef, dropRead);
    this.emitIterResult(
      recInfo,
      () => {
        if (v >= 0) {
          code.localGet(v);
          return;
        }
        code.localGet(g);
        code.structGet(info.struct, info.idx.out);
      },
      () => {
        code.localGet(g);
        code.structGet(info.struct, info.idx.state);
        code.i32Const(GEN_DONE);
        code.i32Eq();
      },
    );
    if (v >= 0) this.releaseScratch(outRef, v);
  },

  /** GH #677: the value of a written resume's result on a VOID return
   * channel (genResume `dropRead`), into a fresh scratch it returns:
   * `out`, unless this resume finished the generator while its body had
   * parked a value in $gen.retPark (wir.ts `%gen.park`). Then a $dyn is
   * checked into V (S009's checked boundary: SC1100 on a value V has no
   * arm for), a V value is taken as it is, and the generator itself — the
   * mark of a value V cannot carry — stops by name. A resume that leaves
   * the generator suspended answers `out` (a yield inside a `finally`
   * after `return v`: the value stays parked for the resume that
   * finishes). */
  emitParkedOrOut(g: number, info: GenInfo, outRef: ValType, dropRead: DropRead): number {
    const code = this.fn.code;
    const v = this.acquireScratch(outRef);
    code.localGet(g);
    code.structGet(info.struct, info.idx.out);
    code.localSet(v);
    code.localGet(g);
    code.structGet(info.struct, info.idx.state);
    code.i32Const(GEN_DONE);
    code.i32Eq();
    this.openIf();
    code.localGet(g);
    code.structGet(info.struct, info.idx.retPark);
    code.refIsNull();
    code.i32Eqz();
    this.openIf();
    const dynT = this.dyn.dynT();
    code.localGet(g);
    code.structGet(info.struct, info.idx.retPark);
    code.refTest(dynT);
    this.openIf();
    const h = this.dynCheckHelper(dropRead.valueT, dropRead.fence.loc);
    if (h === null) {
      code.unreachable();
    } else {
      code.localGet(g);
      code.structGet(info.struct, info.idx.retPark);
      code.refCast(dynT);
      code.refNull(this.dyn.pathT()); // the ROOT path: `$`
      code.call(h);
      this.emitPendingCheck();
      code.localSet(v);
    }
    code.else_();
    code.localGet(g);
    code.structGet(info.struct, info.idx.retPark);
    code.refTest(info.struct);
    this.openIf();
    this.walkStmt(dropRead.fence);
    code.else_();
    code.localGet(g);
    code.structGet(info.struct, info.idx.retPark);
    code.refCast(outRef.kind === "ref" ? outRef.typeIndex : -1);
    code.localSet(v);
    this.close();
    this.close();
    this.close();
    this.close();
    return v;
  },
} satisfies ThisType<Assembler> & PartMethods;

type DropRead = NonNullable<(IrExpr & { kind: "genResume" })["dropRead"]>;

declare module "../../emitter.js" {
  interface Assembler {
    genInfoFor: (typeof genValuesPart)["genInfoFor"];
    emitGenOutValue: (typeof genValuesPart)["emitGenOutValue"];
    emitIterResult: (typeof genValuesPart)["emitIterResult"];
    emitResumeCallAndResult: (typeof genValuesPart)["emitResumeCallAndResult"];
    emitParkedOrOut: (typeof genValuesPart)["emitParkedOrOut"];
  }
}
