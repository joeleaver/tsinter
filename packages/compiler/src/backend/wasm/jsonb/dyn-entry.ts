/* JsonBuilder part: JSON.stringify over a dyn root, around its walk:
 * putDyn's call channel (the toJSON key and skip globals), the walk's
 * depth, an Error's hidden members, the buffer swap around a toJSON
 * call, the kind test, and the entries stringifyDyn and util.format's
 * `%j`.
 *
 * Installed on JsonBuilder.prototype by installPart (json.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { MAX_DEPTH } from "./layout.js";
import type { JsonBuilder } from "../json.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const jbDynEntryPart = {
  /** `putDyn`'s CALL-CHANNEL for the two values a real extra parameter
   * would carry (review round 1, SB8/SB9) — a GLOBAL rather than a
   * signature change, to avoid renumbering `putDyn`'s ~15 existing
   * locals: the caller sets both immediately before `call`ing `putDyn`,
   * and `putDyn` consumes them IMMEDIATELY at entry, before any nested
   * call could overwrite them for an outer, still-pending frame — sound
   * because wasm execution is single-threaded and nothing suspends
   * mid-walk (this file's own NON-REENTRANCY argument, extended one
   * step: a global is safe to use as a parameter EXACTLY when it is
   * read-before-any-recursion, the same discipline `pos`/`src` already
   * lean on for the parser side). `jbToJsonKey` is the property name /
   * array index (as a string) / `""` at the root — SerializeJSONProperty's
   * own `key` argument to a found `toJSON`. `jbSkipToJson` is 1 where
   * the value's toJSON step is over: a toJSON CALL's own RESULT, and an
   * object member that `%w.json.toJson` has answered for (it sets the flag
   * itself: a URL or Buffer member keeps 0, since putDyn writes its
   * built-in toJSON's answer). The spec runs
   * SerializeJSONProperty's toJSON step ONCE per property (oracle-measured: `{toJSON:()=>({toJSON:()=>99})}`
   * stringifies as `{}`, NOT `99` — the result's OWN "toJSON" member is
   * just a dropped function property, never re-invoked, and a URL or Buffer
   * a toJSON returned lists its own keys, GH #945); the root and
   * array elements set it 0, since putDyn runs their toJSON.
   * PUBLIC: the emitter's own hybrid-record overflow-map walker (a
   * STATIC-record JSON writer whose `dyn`-typed index-signature values
   * fall through to `putDyn`) goes through emitToJsonMember, which sets
   * both, the same way putDyn's own members do. */
  jbToJsonKey(): number {
    this.jbToJsonKeyG ??= this.mb.addGlobal(this.deps.strRef(), true, (w) => {
      w.u8(0xd0);
      w.sleb(this.deps.strType());
    });
    return this.jbToJsonKeyG;
  },

  jbSkipToJson(): number {
    this.jbSkipToJsonG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.jbSkipToJsonG;
  },

  /** The stringify walker's recursion depth. Deliberately NOT the
   * parser's global: the two never run at once, but one counter serving
   * two unrelated state machines is a coupling with nothing to buy it. */
  jbDepth(): number {
    this.jbDepthG ??= this.mb.addGlobal(I32, true, (w) => {
      w.u8(0x41);
      w.sleb(0);
    });
    return this.jbDepthG;
  },

  /** depth += 1, and the cap check. Leaves nothing; the caller tests the
   * exception cell. A throwing exit does NOT decrement — the root entry
   * zeroes the counter, which is the parser's discipline too. */
  emitDepthEnter(c: Code): void {
    c.globalGet(this.jbDepth());
    c.i32Const(1);
    c.i32Add();
    c.globalSet(this.jbDepth());
    c.globalGet(this.jbDepth());
    c.i32Const(MAX_DEPTH);
    c.i32GtS();
    c.ifVoid();
    // SEMANTICS.md S026. Node throws this same RangeError with this same
    // message for deep nesting; only the depth it happens at differs.
    this.deps.throwError(c, "%RangeError", "RangeError", (x) =>
      this.deps.lit(x, "Maximum call stack size exceeded"),
    );
    c.i32Const(0);
    c.return_();
    c.end();
  },

  emitDepthLeave(c: Code): void {
    c.globalGet(this.jbDepth());
    c.i32Const(1);
    c.i32Sub();
    c.globalSet(this.jbDepth());
  },

  /** Unit B review: an Error's `name`, `message` and `stack` are
   * NON-enumerable own properties in Node (an assigned `stack` stays so),
   * so JSON.stringify of an Error answers its other own members only
   * (`{}`, or `{"code":...}`). The `%error` encoding stores the marker,
   * name and message as ordinary members (S021); in a module that can
   * build that encoding (the emitter asks after every function is walked
   * — dyn.ts fromError was built), putDyn's object arm is rebuilt to skip
   * those keys and `stack` of an error-encoded object; a `name` a program
   * made own (GH #193's marker) serializes in its place, and a `message`
   * written over "" stops by name (err-own.ts jsonEntry). The residue (a
   * user object carrying the marker loses those keys) is S021's and
   * S025's amendments. Every other module keeps putDyn byte-identical. */
  hideErrorMembers(): void {
    const idx = this.fns.get("putDyn");
    if (idx === undefined) return;
    this.buildPutDyn(idx, true);
  },

  /** The reentrancy bracket's buffer half (board #317): the outer walk's
   * buffer is SWAPPED OUT — its array and length parked in two locals,
   * the global left empty (null, 0) for whatever the user code runs, which
   * allocates afresh exactly as a first stringify does — and swapped back
   * in afterwards. It used to snapshot the text with jbFinish and replay it
   * with jbPuts: a copy of the whole output so far per toJSON call (and
   * per object when accessors are live), quadratic in the document. */
  emitJbSwapOut(c: Code, bufLocal: number, lenLocal: number): void {
    c.globalGet(this.jbBuf());
    c.localSet(bufLocal);
    c.globalGet(this.jbLen());
    c.localSet(lenLocal);
    c.refNull(this.deps.strType());
    c.globalSet(this.jbBuf());
    c.i32Const(0);
    c.globalSet(this.jbLen());
  },

  emitJbSwapIn(c: Code, bufLocal: number, lenLocal: number): void {
    c.localGet(bufLocal);
    c.globalSet(this.jbBuf());
    c.localGet(lenLocal);
    c.globalSet(this.jbLen());
  },

  /** `if (kind is one of ks) { body }` — the kind-dispatch shape dyn.ts
   * spells `arm`, repeated here so this file needs nothing from it but
   * the representation. */
  emitKindArm(c: Code, kindLocal: number, ks: number[], body: () => void): void {
    ks.forEach((k, i) => {
      c.localGet(kindLocal);
      c.i32Const(k);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    body();
    c.end();
  },

  /** `%w.json.stringifyDyn(d)` → the stringify text, or a pending
   * RangeError. THE entry point a dyn-rooted `JSON.stringify` lowers to.
   *
   * A root the walk DROPS answers the text "undefined" where Node answers
   * the undefined VALUE. That is the lowering's documented rule rather
   * than this walker's invention: tsc's own lib types the return `string`,
   * so no statically-typed consumer can tell the two apart. */
  stringifyDyn(): number {
    const dyn = this.deps.dyn();
    return this.cached("stringifyDyn", [dyn.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const PRESENT = 1;
      c.call(this.jbBegin()); // buffer, seen stack and depth all reset here
      // SB8: the ROOT's own key is "" (oracle-measured — SerializeJSONProperty's
      // top-level call passes the empty string, wrapping the root value
      // in a synthetic `{"": value}` holder).
      this.deps.lit(c, "");
      c.globalSet(this.jbToJsonKey());
      c.i32Const(0);
      c.globalSet(this.jbSkipToJson());
      c.localGet(0);
      c.call(this.putDyn());
      c.localSet(PRESENT);
      // The cell first, again: the caller's pending check unwinds, and
      // the buffer is left for the next site's prologue to reset.
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      c.localGet(PRESENT);
      c.i32Eqz();
      c.ifVoid();
      this.deps.lit(c, "undefined");
      c.return_();
      c.end();
      c.call(this.jbFinish());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },

  /** `%w.json.formatJ(d)` → util.format's `%j` over a dyn value —
   * `scr_dyn_format_j`, plus the one thing the C reference does not do.
   *
   * Node's `tryStringify` is `JSON.stringify` inside a try that answers
   * "[Circular]" for exactly ONE error — a TypeError whose first message
   * line matches the circular-structure text — and RETHROWS anything else.
   * So a cyclic tree prints the literal "[Circular]" with no `*N`
   * numbering (that numbering belongs to inspect, not to format), while a
   * tree deep enough to overflow the stringifier propagates its
   * RangeError: measured on Node 24.18, `format('%j', tree)` over a
   * loop-built 5000-deep tree throws where a cyclic one degrades. Both
   * halves land here: the circular flag decides which, the cell is taken
   * back down for the caught case, and the RangeError is left pending for
   * the site's check.
   *
   * A root the walk DROPS (undefined, a function) prints "undefined" —
   * Node's stringify returns the undefined VALUE and format's `${}` spells
   * it (measured both ways). */
  formatJ(): number {
    const dyn = this.deps.dyn();
    return this.cached("formatJ", [dyn.dynRef()], [this.deps.strRef()], (idx) => {
      const c = new Code();
      const PRESENT = 1;
      c.call(this.jbBegin());
      this.deps.lit(c, ""); // SB8: root key, same as stringifyDyn's own entry
      c.globalSet(this.jbToJsonKey());
      c.i32Const(0);
      c.globalSet(this.jbSkipToJson());
      c.localGet(0);
      c.call(this.putDyn());
      c.localSet(PRESENT);
      c.globalGet(this.deps.excKind());
      c.ifVoid();
      c.globalGet(this.circHit());
      c.ifVoid();
      this.deps.clearExc(c);
      this.deps.lit(c, "[Circular]");
      c.return_();
      c.end();
      c.refNull(this.deps.strType());
      c.return_();
      c.end();
      c.localGet(PRESENT);
      c.i32Eqz();
      c.ifVoid();
      this.deps.lit(c, "undefined");
      c.return_();
      c.end();
      c.call(this.jbFinish());
      this.mb.setBody(idx, [I32], c.bytes());
    });
  },
} satisfies ThisType<JsonBuilder> & PartMethods;

declare module "../json.js" {
  interface JsonBuilder {
    jbToJsonKey: (typeof jbDynEntryPart)["jbToJsonKey"];
    jbSkipToJson: (typeof jbDynEntryPart)["jbSkipToJson"];
    jbDepth: (typeof jbDynEntryPart)["jbDepth"];
    emitDepthEnter: (typeof jbDynEntryPart)["emitDepthEnter"];
    emitDepthLeave: (typeof jbDynEntryPart)["emitDepthLeave"];
    hideErrorMembers: (typeof jbDynEntryPart)["hideErrorMembers"];
    emitJbSwapOut: (typeof jbDynEntryPart)["emitJbSwapOut"];
    emitJbSwapIn: (typeof jbDynEntryPart)["emitJbSwapIn"];
    emitKindArm: (typeof jbDynEntryPart)["emitKindArm"];
    stringifyDyn: (typeof jbDynEntryPart)["stringifyDyn"];
    formatJ: (typeof jbDynEntryPart)["formatJ"];
  }
}
