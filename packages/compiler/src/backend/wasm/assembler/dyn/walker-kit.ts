/* Assembler part: the type-directed dyn walkers' shared kit. The
 * per-type helpers (%w.dyn.from / match / fits / check:<typeKey>), the
 * walker context and its locals, the dummy return and pending bail, a
 * failure's noun and path, and the field orders and arm tests the
 * walker bodies share.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { type IrRecordShape, type IrType, type SrcLoc, typeKey } from "../../../../ir/nodes.js";
import { DK, DYN_KIND, ENTRY_VALUE } from "../../dynb/layout.js";
import { typedElemName } from "../../dyn-typed.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WalkerCtx } from "../state.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";
import { OpenedCheck } from "../../unsupported.js";

export const dynWalkerKitPart = {
  /** The zero of a representation — a walker's dummy return. */
  pushZeroInto(c: Code, t: ValType | null): void {
    if (t === null) return;
    switch (t.kind) {
      case "f64":
        c.f64Const(0);
        return;
      case "i64":
        c.i64Const(0n);
        return;
      case "ref":
        c.refNull(t.typeIndex);
        return;
      default:
        c.i32Const(0);
        return;
    }
  },

  /** After a nested call that may throw: bail with the dummy. */
  emitWalkerPending(c: Code, result: ValType | null): void {
    c.globalGet(this.exc().kindG);
    c.ifVoid();
    this.pushZeroInto(c, result);
    c.return_();
    c.end();
  },

  /** The C emitter's `dynDesc` — the short noun a failure reports for a
   * target type. Records read as "object" (the path already says where;
   * the full shape would bloat the message) and tuples as "array",
   * because that IS the JSON they require. The trailing fallback covers
   * kinds C throws on: they are all unmappable, so the only messages that
   * could carry one belong to programs that refuse anyway. */
  dynDescOf(t: IrType): string {
    switch (t.kind) {
      case "f64":
        return "number";
      case "bigint":
        return "bigint";
      case "string":
        return "string";
      case "bool":
        return "boolean";
      case "record":
        return this.recordShapes.get(t.shapeId)?.tuple === true ? "array" : "object";
      case "array":
        return "array";
      case "nullT":
        return "null";
      case "undefinedT":
        return "undefined";
      case "dyn":
        return "unknown";
      case "bytes":
        return t.elem === "u8" ? "Uint8Array" : typedElemName(t.elem);
      case "object":
        return t.className.replace(/^%/, "");
      case "func":
        return "function";
      case "map":
        return "Map";
      case "set":
        return "Set";
      case "union":
        return this.unionDef(t.unionId).arms.map((a) => this.dynDescOf(a)).join(" | ");
      default:
        return t.kind;
    }
  },

  /** A record shape's fields in the order a dyn OBJECT must carry them —
   * the FROM direction only: DECLARED order first (a dyn object's
   * insertion order is observable through Object.keys, for-in and JSON),
   * then any field the declared list omits — the internal '%' members,
   * which round-trip after the visible keys. toDynHelper's rule, ported.
   *
   * THE TWO DIRECTIONS USE DIFFERENT ORDERS, deliberately. Going OUT
   * (here) the order is what the reader will observe, so it must be JS's
   * insertion order. Coming IN (check/match, `tupleOrCanonical`) the
   * order is CANONICAL — the sorted list that IS the shape's identity —
   * because it decides which field a failure names first, and that has to
   * be the same field on every lane. The C and LLVM walkers iterate
   * `shape.fields` there for exactly this reason; iterating declared
   * order instead made a record with two bad fields report a different
   * one here than natively. */
  dynFieldOrder(shape: IrRecordShape): typeof shape.fields {
    const byName = new Map(shape.fields.map((f) => [f.name, f]));
    const order = shape.declaredOrder ?? shape.fields.map((f) => f.name);
    const inOrder = new Set(order);
    return [
      ...order.map((n) => byName.get(n)).filter((f): f is (typeof shape.fields)[number] => f !== undefined),
      ...shape.fields.filter((f) => !inOrder.has(f.name)),
    ];
  },

  /** Tuple fields positionally ("0".."n-1"). */
  tupleFieldOrder(shape: IrRecordShape): typeof shape.fields {
    return [...shape.fields].sort((a, b) => Number(a.name) - Number(b.name));
  },

  /** One walker body under construction. Explicit state rather than a
   * field on the emitter: generating a walker RECURSES into the walkers
   * its parts need, and each of those builds its own body — a shared
   * `locals` array would interleave them. */
  newWalker(params: number): WalkerCtx {
    return { c: new Code(), locals: [], base: params };
  },

  /** Claim a local in `w`. Walkers take no closure argument (they are
   * runtime helpers, not IR functions), so slots start at `base`. */
  wlocal(w: WalkerCtx, t: ValType): number {
    const index = w.base + w.locals.length;
    w.locals.push(t);
    return index;
  },

  /** Publish a declared walker whose body construction FAILED: the census
   * already carries the refusal name, the emit sink has thrown, and the
   * survey sink assembles nothing — so an honest trap stands in for a
   * body that must never run. */
  walkerDead(idx: number): null {
    const dead = new Code();
    dead.unreachable();
    this.mb.setBody(idx, [], dead.bytes());
    return null;
  },

  /** %w.dyn.from:<typeKey> — the static→dyn walker (C's sc_td_N), which
   * DEEP-COPIES composites: a dyn value never aliases static storage, so
   * a later mutation of the source cannot be observed through the dyn
   * tree. Never throws. Null (refusal recorded) when a part is out of
   * tier — the refusal names the SHAPE, not just "dynFrom". */
  dynFromHelper(t: IrType, loc: SrcLoc | undefined): number | null {
    if (!this.qsDynFromDirect && this.qsNullProtoType(t)) {
      // A dynamic copy would gain Object.prototype (hasOwnProperty,
      // toString, instanceof Object), which Node's parse result lacks.
      this.refuse(`libCall:${this.nullProtoOrigin(t)}:null-proto-dyn`, loc);
      return null;
    }
    const key = typeKey(t);
    const hit = this.dynFromFns.get(key);
    if (hit !== undefined) return hit;
    const val = this.mapType(t, loc);
    if (val === null) return null;
    const idx = this.mb.declareFunc(this.mb.funcType([val], [this.dyn.dynRef()]), `%w.dyn.from:${key}`);
    this.dynFromFns.set(key, idx);
    const w = this.newWalker(1);
    if (!this.emitDynFromBody(w, t, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** %w.dyn.match:<typeKey> — C's sc_dm_N predicate: does this dyn value
   * FIT the type, without building anything? Only the union check walker
   * needs it (arms try in canonical order and the first FULL match wins),
   * which is why a partial match must be detectable before any
   * construction happens. Never throws, never allocates. */
  dynMatchHelper(t: IrType, loc: SrcLoc | undefined): number | null {
    const key = typeKey(t);
    const hit = this.dynMatchFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.dyn.dynRef()], [I32]),
      `%w.dyn.match:${key}`,
    );
    this.dynMatchFns.set(key, idx);
    const w = this.newWalker(1);
    if (!this.emitDynMatchBody(w, t, loc)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** An optional field whose type has the undefined arm: the copy keeps
   * its absence (S091's key rule, GH #132), so its key may be missing. */
  optionalUndefArmed(f: IrRecordShape["fields"][number]): boolean {
    return f.optional === true && f.type.kind === "union" && this.unionDef(f.type.unionId).arms.some((a) => a.kind === "undefinedT");
  },

  /** U2's fit: an optional key the object HOLDS with the value undefined is
   * an own key in Node, which the typed copy would drop (S091's key rule):
   * such an object does not fit. `e` holds the entry. */
  failOnUndefEntry(c: Code, e: number, fail0: () => void): void {
    c.localGet(e);
    c.structGet(this.dyn.entryT(), ENTRY_VALUE);
    c.structGet(this.dyn.dynT(), DYN_KIND);
    c.i32Const(DK.UNDEF);
    c.i32Eq();
    c.ifVoid();
    fail0();
    c.end();
  },

  /** `kind == K` on parameter 0. */
  emitKindIs(c: Code, kind: number): void {
    c.localGet(0);
    c.structGet(this.dyn.dynT(), DYN_KIND);
    c.i32Const(kind);
    c.i32Eq();
  },

  /** %w.dyn.fits:<typeKey> — unit U2b's EXACT matcher (jsFits): 1 iff the
   * dyn value has exactly `t`'s shape — every record exactly its type's
   * keys in the order the typed record lists them (dynFieldOrder), every
   * leaf of the declared kind, every union the arm the checked copy would
   * pick, no view anywhere — so the checked copy (dynCheckHelper) builds a
   * typed value nothing can tell from it. Never throws. */
  dynFitsHelper(t: IrType, loc: SrcLoc | undefined, lenient = false, width = false): number | null {
    this.stopAtOpened(t, loc);
    const key = `${width ? "W" : lenient ? "L" : "E"}${typeKey(t)}`;
    const hit = this.dynFitsFns.get(key);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType([this.dyn.dynRef()], [I32]), `%w.dyn.fits:${key}`);
    this.dynFitsFns.set(key, idx);
    const w = this.newWalker(1);
    if (!this.emitDynFitsBody(w, t, loc, lenient, width)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** The one place that keeps a dynamic value out of an opened type: both
   * helpers above and below call themselves for all that a type holds. */
  stopAtOpened(t: IrType, loc: SrcLoc | undefined): void {
    if (t.kind === "record" && this.recordShapes.get(t.shapeId)?.openedPlain === true) throw new OpenedCheck(loc);
  },

  /** A shape's fields in the order the CHECK and MATCH walkers visit
   * them: positional for a tuple, CANONICAL (the sorted list that IS the
   * shape's identity) otherwise. See `dynFieldOrder` for why the two
   * directions deliberately disagree. */
  tupleOrCanonical(shape: IrRecordShape): typeof shape.fields {
    return shape.tuple ? this.tupleFieldOrder(shape) : shape.fields;
  },

  /** The undefined arm's tag for a union-typed field, or -1. The
   * optional-field rule everywhere in the walkers: an ABSENT key IS that
   * arm rather than a failure. */
  undefinedArmTag2(t: IrType): number {
    return t.kind === "union" ? this.undefinedArmTag(t.unionId) : -1;
  },

  /** Push `true` iff a RUNTIME key (pushed by `pushKey`, repeatable —
   * called once per declared field) names one of `fields`'s declared
   * NAMES — the skip test width-CAPTURE's dynCheck/dynMatch record arms
   * need when scanning a source dyn object's raw entries, so a declared
   * field's own entry is validated once (by the declared-field loop
   * above) rather than a second time as an overflow entry. Ports the C
   * reference's `skip` memcmp OR-chain (emit-walkers.ts's dynCheck/
   * dynMatch record cases) to a runtime string compare, since the loop
   * key here is never a compile-time literal. No declared fields at all
   * (a PURE `Record<string, V>` shape) pushes `false` — nothing to skip. */
  emitDeclaredKeySkip(c: Code, fields: readonly { name: string }[], pushKey: (c: Code) => void): void {
    if (fields.length === 0) {
      c.i32Const(0);
      return;
    }
    fields.forEach((f, i) => {
      pushKey(c);
      this.pushStrLitInto(c, f.name);
      c.call(this.strEqHelper());
      if (i > 0) c.i32Or();
    });
  },

  /** %w.dyn.check:<typeKey> — the validating extractor (C's sc_dc_N):
   * validate the dyn tree against T and BUILD the typed value, or throw
   * the catchable path-annotated TypeError. Plain records are WIDTH-
   * TOLERANT (only declared fields are looked up; extras are never
   * examined — this is check-and-extract, not shape equality); a hybrid
   * (index-signature) shape instead CAPTURES every undeclared key into
   * the overflow map, validating each against the signature's value type
   * (increment 17 stage C). */
  dynCheckHelper(t: IrType, loc: SrcLoc | undefined): number | null {
    this.stopAtOpened(t, loc);
    const key = typeKey(t);
    const hit = this.dynCheckFns.get(key);
    if (hit !== undefined) return hit;
    const val = this.mapType(t, loc);
    if (val === null) return null;
    const idx = this.mb.declareFunc(
      this.mb.funcType([this.dyn.dynRef(), this.dyn.pathRef()], [val]),
      `%w.dyn.check:${key}`,
    );
    this.dynCheckFns.set(key, idx);
    const w = this.newWalker(2);
    if (!this.emitDynCheckBody(w, t, loc, val)) return this.walkerDead(idx);
    this.mb.setBody(idx, w.locals, w.c.bytes());
    return idx;
  },

  /** `check_fail(path, "<want>", got)` then the dummy return — the walker
   * form of the failure the scalar dynCheck emits inline. */
  emitWalkerFail(
    w: WalkerCtx,
    want: string,
    result: ValType | null,
    pushPath: (c: Code) => void,
    pushGot: (c: Code) => void,
  ): void {
    const c = w.c;
    pushPath(c);
    this.pushStrLitInto(c, want);
    pushGot(c);
    c.call(this.dyn.checkFail());
    this.pushZeroInto(c, result);
    c.return_();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    pushZeroInto: (typeof dynWalkerKitPart)["pushZeroInto"];
    emitWalkerPending: (typeof dynWalkerKitPart)["emitWalkerPending"];
    dynDescOf: (typeof dynWalkerKitPart)["dynDescOf"];
    dynFieldOrder: (typeof dynWalkerKitPart)["dynFieldOrder"];
    tupleFieldOrder: (typeof dynWalkerKitPart)["tupleFieldOrder"];
    newWalker: (typeof dynWalkerKitPart)["newWalker"];
    wlocal: (typeof dynWalkerKitPart)["wlocal"];
    walkerDead: (typeof dynWalkerKitPart)["walkerDead"];
    dynFromHelper: (typeof dynWalkerKitPart)["dynFromHelper"];
    dynMatchHelper: (typeof dynWalkerKitPart)["dynMatchHelper"];
    optionalUndefArmed: (typeof dynWalkerKitPart)["optionalUndefArmed"];
    failOnUndefEntry: (typeof dynWalkerKitPart)["failOnUndefEntry"];
    emitKindIs: (typeof dynWalkerKitPart)["emitKindIs"];
    dynFitsHelper: (typeof dynWalkerKitPart)["dynFitsHelper"];
    stopAtOpened: (typeof dynWalkerKitPart)["stopAtOpened"];
    tupleOrCanonical: (typeof dynWalkerKitPart)["tupleOrCanonical"];
    undefinedArmTag2: (typeof dynWalkerKitPart)["undefinedArmTag2"];
    emitDeclaredKeySkip: (typeof dynWalkerKitPart)["emitDeclaredKeySkip"];
    dynCheckHelper: (typeof dynWalkerKitPart)["dynCheckHelper"];
    emitWalkerFail: (typeof dynWalkerKitPart)["emitWalkerFail"];
  }
}
