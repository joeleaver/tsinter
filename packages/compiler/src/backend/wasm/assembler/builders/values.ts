/* Assembler part: the lazy builders of values: strings and their
 * references, classes, unions, vectors, maps, bigints, number loops,
 * symbols, slices, byte buffers and array sort, and errT's identity-hash
 * shift.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import type { IrFunction } from "../../../../ir/nodes.js";
import { ClassBuilder } from "../../classes.js";
import { VecBuilder } from "../../arrays.js";
import { BytesMarks } from "../../bytes-mark.js";
import { BytesText } from "../../bytes-text.js";
import { dynElemHooks } from "../../dyn-array.js";
import { LoopNum } from "../../loop-num.js";
import { MapBuilder } from "../../maps.js";
import { StrBuilder } from "../../strings.js";
import { ArraySort } from "../../sort.js";
import { Slices } from "../../slices.js";
import { BytesBuilder } from "../../typedarrays.js";
import { SymBuilder } from "../../symbols.js";
import { BigBuilder } from "../../bigint.js";
import { UnionBuilder } from "../../unions.js";
import { UnionClasses } from "../../union-classes.js";
import { F64, type ValType } from "../../module.js";
import { asIrModule } from "../../smb/wir.js";
import { STR_VAL } from "../consts/layout.js";
import type { Assembler } from "../../emitter.js";
import type { PartAccessors } from "../../../../partial-class/install-part.js";

export const buildersValuesPart = {
  /** errT's ERR_IDH slot count (1 in a module with identity keys): the
   * shift of its subtypes' own field indices. */
  get errIdhN(): number {
    return this.idKeys ? 1 : 0;
  },

  /** The string valtype — nullable in every binding position (a local is
   * NULL until its first assign; definite assignment keeps reads off it). */
  get strRef(): ValType {
    return { kind: "ref", nullable: true, typeIndex: this.strType };
  },

  /** The string VALUE type (strings unit S1): what a string-typed binding,
   * parameter, result, field, element or capture holds — `(ref null eq)`,
   * the one type a flat `$chars` array (`strRef` above) and the later rope
   * and slice nodes all fit. Every reader that needs code units goes
   * through `emitFlat`, and walkExpr applies it to every string-typed
   * expression, so the expression walk always leaves a flat `$chars`
   * on the stack; a raw read of value storage that skips it cannot flow
   * where `$chars` is expected without failing validation. */
  get strVal(): ValType {
    return STR_VAL;
  },

  get unionClasses(): UnionClasses {
    this.unionClassesField ??= new UnionClasses(this.mb, this.classUnions, () => this.classes.ci(), {
      unions: () => this.unions,
      classInfo: (name) => this.classes.info(name, undefined, true),
      softType: (t) => this.mapTypeSoft(t),
      text: this.objectStreamsLive ? () => this.bytesText : null,
    });
    return this.unionClassesField;
  },

  get unions(): UnionBuilder {
    this.unionsField ??= new UnionBuilder(this.mb, {
      strEq: () => this.strEqHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      bytesToStrUtf8: () => (this.objectStreamsLive ? this.bytesText.toStrFn("utf8", false) : this.bytesB.toStrHelper("utf8")),
      strRef: () => this.strRef,
      lit: (c, s) => this.pushStrLitInto(c, s),
      bytesTruthy: () => this.bytesText.truthyFn(),
      bytesSame: () => this.bytesText.sameFn(),
      bigTruthy: () => this.big.truthy(),
      bigEq: () => this.big.eq(),
      bigToStr: () => this.big.toStr10(),
    });
    return this.unionsField;
  },

  get classes(): ClassBuilder {
    // The graph is numbered over the WHOLE module, never the reachable
    // subset: intervals must agree with the native lanes', and this
    // builder is first touched during pass 1 (a class-typed parameter),
    // when the reachable declaration table is still filling.
    this.classesField ??= new ClassBuilder(
      this.mb,
      asIrModule(this.mod),
      new Map(this.mod.functions.map((f) => [f.name, f])) as unknown as Map<string, IrFunction>,
      {
        softType: (t) => this.mapTypeSoft(t),
        idSlot: this.idKeys,
        levelRoots: this.integrityLive.roots,
        levelSpill: this.integrityLive.spill,
        copyOriginRoots: this.copyOriginLive.roots,
        refuse: (kind, loc) => this.refuse(kind, loc),
        slotFnType: (slot) => this.vtSlotPair(slot).fn,
        slotEntry: (slot, impl) => this.vtSlotEntry(slot, impl),
        errStruct: () => {
          const exc = this.exc();
          return { struct: exc.errT, fields: exc.errFields };
        },
        emitterRegRef: () => this.events.regRef(),
        streamStateRef: () => this.stream.stateRef(),
      },
    );
    return this.classesField;
  },

  /** The per-element-type array machinery (arrays.ts), deps injected. */
  get vecs(): VecBuilder {
    this.vecsField ??= new VecBuilder(this.mb, {
      undefSlots: this.undefSlots,
      dynElems: dynElemHooks(() => this.dyn),
      idSlot: this.idKeys,
      levelLive: (key) => this.vecLevelLive(key),
      extrasLive: (key) => this.vecExtrasLive(key),
      holesFlag: () => this.holesMadeGlobal(),
      unionUndefGlobal: () => this.unions.undefGlobal(),
      strEq: () => this.strEqHelper(),
      flat: (c) => this.emitFlat(c),
      ...(this.strViewsLive ? { strViews: { len: () => this.ropes.len(), copyInto: () => this.slices.copyInto() } } : {}),
      strRef: () => this.strRef,
      f64ToStr: () => this.f64ToStrHelper(),
      bigEq: () => this.big.eq(),
      concat: () => this.concatHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      // INC-27 U2: the array `with`'s catchable RangeError shares
      // the SAME emitSetCellError route typed/array-methods.ts's BytesBuilder
      // already wires for Uint8Array's with — one throwError plumbing,
      // no new ABI.
      throwError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
      fence: (c, pushMessage) => this.emitFenceFatal(c, pushMessage),
    });
    return this.vecsField;
  },

  /** The Map/Set compact-dict machinery (maps.ts), deps injected: strEq/
   * strType for string-keyed hashing/equality (map/set intrinsics never
   * throw and never format, so nothing else is needed the way dyn/json/
   * insp pull in error/ToString helpers), plus idxKey — increment 17
   * stage B's index-signature overflow store needs dyn.ts's own-key-order
   * predicate for keysJsOrder, shared rather than reimplemented. */
  get maps(): MapBuilder {
    this.mapsField ??= new MapBuilder(this.mb, {
      strEq: () => this.strEqHelper(),
      strType: () => this.strType,
      idxKey: () => this.dyn.idxKey(),
      // INC-27 U1: the third (symbol) key kind's own hash reads the
      // $sym struct's id field — injected as ONE closure rather than
      // exposing the struct/field indices themselves, so maps.ts never
      // needs to know symbols.ts's own type-section layout.
      readSymId: (c) => c.structGet(this.syms.structType(), this.syms.idField()),
    }, this.idKeys);
    return this.mapsField;
  },

  /** BigInt values and their helpers (bigint.ts), built on first use. */
  get big(): BigBuilder {
    this.bigField ??= new BigBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      lit: (c, s) => this.pushStrLitInto(c, s),
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      throwError: (c, className, name, pushMessage, codeLit) => this.emitSetCellError(c, className, name, pushMessage, codeLit ?? null),
    });
    return this.bigField;
  },

  get loopNum(): LoopNum {
    this.loopNumField ??= new LoopNum({
      code: () => this.fn.code,
      dyn: this.dyn,
      viewsLive: () => this.viewsLive,
      tplLive: () => this.tplLive,
      walkExpr: (x) => this.walkExpr(x),
      acquireScratch: (t) => this.acquireScratch(t),
      releaseScratch: (t, i) => this.releaseScratch(t, i),
      openIfResult: (t) => this.openIfResult(t),
      openIf: () => this.openIf(),
      close: () => this.close(),
      genericLength: (c, loc) => this.emitDynGetProp(c, "length", this.ctorKeepsUndefined(loc), loc),
      emitPendingCheck: () => this.emitPendingCheck(),
      genericRel: (op, a, b) => this.emitDynRelLocals(op, a, b),
      genericArith: (op, a, b) => this.emitDynArithLocals(op, a, b),
      fmod: () => this.fmodHelper(),
    });
    return this.loopNumField;
  },

  /** INC-27 U1 — the `$sym` value (symbols.ts), deps injected the same
   * shape as every other per-kind builder: strRef/strType for the
   * description field's representation, concat/lit for sym.toString's
   * rendering (the SAME %w.concat/pushStrLitInto pair events.ts and
   * streamb/ already share). */
  get syms(): SymBuilder {
    this.symsField ??= new SymBuilder(this.mb, {
      strRef: () => this.strRef,
      strType: () => this.strType,
      concat: () => this.concatHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      strEq: () => this.strEqHelper(),
    });
    return this.symsField;
  },

  /** The string method surface (strings.ts). split's string[] result
   * must BE the tier's string[] — the same interned vec(str) info the
   * emitter maps `string[]` to, injected with its push helper. */
  get strs(): StrBuilder {
    this.strsField ??= new StrBuilder(this.mb, this.strType, {
      vecStr: () => {
        const info = this.vecs.info("vec(str)", this.strVal, this.strVal, "string");
        return { info, push1: this.vecs.pushOne(info) };
      },
      // INC-25 P5: string.fromCharCode's packed-argument `array<f64>`
      // form — the SAME "vec(f64)" key math.maxArr/minArr's own inline
      // `vecInfoFor(arrayOf(F64), ...)` call interns, so this shares
      // their struct/bufType rather than minting a second.
      vecF64: () => this.vecs.info("vec(f64)", F64, F64, "f64"),
      concat: () => this.concatHelper(),
      repeatRange: (c, countLocal) =>
        this.emitSetCellError(c, "%RangeError", "RangeError", (x) => {
          this.pushStrLitInto(x, "Invalid count value: ");
          x.localGet(countLocal);
          x.call(this.f64ToStrHelper());
          x.call(this.concatHelper());
        }, null),
      repeatTooLong: (c) => c.call(this.strTooLongHelper()),
      bytesRef: () => this.bytesB.bytesRef(),
      bytesGet: (elem) => this.bytesB.get(elem),
      bytesLength: () => this.bytesB.length(),
      ...(this.strViewsLive ? { span: () => this.slices.span() } : {}),
    });
    return this.strsField;
  },

  /** Strings unit S3: slice views (slices.ts) — the producers, the
   * window readers. Only a module with views (strViewsLive) builds them. */
  get slices(): Slices {
    if (!this.strViewsLive) throw new Error("wasm emitter bug: slice views in a module without views (strViewsLive)");
    this.slicesField ??= new Slices(this.mb, this.strType, this.ropes, this.strs);
    return this.slicesField;
  },

  /** Item 10: the Buffer / DataView marks on bytes<u8> values. */
  get bytesMarks(): BytesMarks {
    this.bytesMarksField ??= new BytesMarks(this.mb, this.bytesB, this.dyn, this.objectStreamsLive ? () => this.bytesText : null);
    return this.bytesMarksField;
  },

  /** The Buffer a Readable.from stream's string becomes (bytes-text.ts). */
  get bytesText(): BytesText {
    this.bytesTextField ??= new BytesText(this.mb, this.bytesB, this.dyn, this.bytesMarks, {
      strType: () => this.strType,
      strRef: () => this.strRef,
      strEq: () => this.strEqHelper(),
    });
    return this.bytesTextField;
  },

  /** Typed arrays / Buffer (typedarrays.ts), deps injected: number[]'s
   * OWN interned vec(f64) info (bytesNew's array-literal source and
   * toArray must produce/consume the SAME representation mapType(f64[])
   * answers, not a second one), %w.toInt32 for JS-exact element coercion,
   * and throwError wired to emitSetCellError — safe to call from a
   * standalone helper (unlike emitUnwind, it takes no `this.fn` state). */
  get bytesB(): BytesBuilder {
    this.bytesField ??= new BytesBuilder(this.mb, {
      concat: () => this.concatHelper(),
      f64ToStr: () => this.f64ToStrHelper(),
      lit: (c, s) => this.pushStrLitInto(c, s),
      strRef: () => this.strRef,
      strType: () => this.strType,
      toInt32: () => this.toInt32Helper(),
      strSlice: () => this.strs.slice(),
      inspectStr: () => this.insp.str(),
      f64Vec: () => this.f64VecInfo(),
      f64VecNewLen: () => this.vecs.newLen(this.f64VecInfo()),
      f64VecPush1: () => this.vecs.pushOne(this.f64VecInfo()),
      bytesVec: () => this.bytesVecInfo(),
      throwError: (c, className, name, pushMessage, codeLit) =>
        this.emitSetCellError(c, className, name, pushMessage, codeLit),
      pending: (c) => c.globalGet(this.exc().kindG),
    });
    return this.bytesField;
  },

  /** V8's sorts (sort.ts), one instance per element and comparator type. */
  get arraySort(): ArraySort {
    this.arraySortField ??= new ArraySort(this.mb, () => this.exc().kindG);
    return this.arraySortField;
  },
} satisfies ThisType<Assembler> & PartAccessors;

declare module "../../emitter.js" {
  interface Assembler {
    readonly errIdhN: (typeof buildersValuesPart)["errIdhN"];
    readonly strRef: (typeof buildersValuesPart)["strRef"];
    readonly strVal: (typeof buildersValuesPart)["strVal"];
    readonly unionClasses: (typeof buildersValuesPart)["unionClasses"];
    readonly unions: (typeof buildersValuesPart)["unions"];
    readonly classes: (typeof buildersValuesPart)["classes"];
    readonly vecs: (typeof buildersValuesPart)["vecs"];
    readonly maps: (typeof buildersValuesPart)["maps"];
    readonly big: (typeof buildersValuesPart)["big"];
    readonly loopNum: (typeof buildersValuesPart)["loopNum"];
    readonly syms: (typeof buildersValuesPart)["syms"];
    readonly strs: (typeof buildersValuesPart)["strs"];
    readonly slices: (typeof buildersValuesPart)["slices"];
    readonly bytesMarks: (typeof buildersValuesPart)["bytesMarks"];
    readonly bytesText: (typeof buildersValuesPart)["bytesText"];
    readonly bytesB: (typeof buildersValuesPart)["bytesB"];
    readonly arraySort: (typeof buildersValuesPart)["arraySort"];
  }
}
