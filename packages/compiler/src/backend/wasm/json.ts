/* JSON, both directions, as emitted WasmGC code: a recursive-descent
 * parser over the tier's UTF-16 string producing dyn trees (dyn.ts), and
 * the output BUFFER + escape/number/re-indent primitives the emitted
 * stringify serializers write through (the serializers themselves are
 * type-directed and live at the emitter, beside the dyn walkers). The
 * increment's design doc for this stage — read it before changing the
 * grammar or a message.
 *
 * THE ORACLE IS NODE, NOT THE C RUNTIME. The C runtime's parser was the
 * structural reference and this is a faithful port of its GRAMMAR, but
 * its error TEXTS are self-described as "approximate fidelity" and match
 * V8 in only 4 of 18 measured cases — it omits the `(line L column C)`
 * suffix everywhere, windows its snippet differently, and picks a
 * different message in a few places. Those texts are observable here (a
 * catch binding reads `e.message`), so this parser reproduces V8's
 * exactly and the native lanes' approximation is simply not inherited.
 * That is the same stance S002 takes for the string path, one layer up.
 *
 * STRINGS ARE UTF-16 AND LONE SURROGATES SURVIVE (S002). C decodes UTF-8
 * and maps unpaired surrogates to U+FFFD as a house policy; this tier
 * stores code units, so a `\uXXXX` escape appends its unit VERBATIM, a
 * surrogate pair written as two escapes combines for free, and raw
 * characters need no decoding at all. Simpler than C's path and closer to
 * Node's, which keeps the lone surrogate. Positions are code-unit indices
 * for the same reason — which is what V8 reports.
 *
 * PARSER STATE IS THREE MODULE GLOBALS (source, position, depth) rather
 * than a threaded struct, which is exactly C's pointer-to-ScrJsonP with
 * the pointer elided. Safe because a parse is never re-entrant: the
 * reviver argument — the one thing that could run user code mid-parse —
 * is FRONTEND-fenced (lowering/builtins/json.ts, "JSON.parse with a reviver") and
 * never reaches any backend.
 *
 * INC-25 P4 EXTENDS THIS WARNING: the formatters (toFixed/toFixed0/
 * toPrecision) REUSE the sdc exact-decimal buffer (jsonb/sdc-shift.ts) for their own
 * expansion (ASSIGN+ROUND-AT+READER), so the shared, non-reentrant state
 * a future reviver would corrupt is no longer just source/pos/depth — it
 * is the WHOLE digit buffer: `sdcBuf` (the 800-byte array) PLUS the four
 * scalars `nd`, `dp`, `trunc`, `neg`. A `JSON.parse` reviver that calls a
 * formatter mid-walk would mutate this shared state out from under the
 * parse (a formatter's in-buffer round is destructive). `putDyn`'s own
 * save/restore (jsonb/put-dyn.ts, SAVEDBUF/SAVEDSEEN/...) is the precedent for what
 * a reviver would need to do: a DEEP COPY of the digit array plus the
 * four scalars, saved on entry and restored on exit — not a saved
 * reference, since the buffer is mutated in place. UNREACHABLE TODAY:
 * revivers are frontend-fenced (the same fence named above), so this
 * text exists for whoever lifts that fence, not for a live hazard.
 *
 * THE DEPTH CAP IS A CATCHABLE ERROR, NOT A TRAP. Nesting deeper than
 * SCR_JSON_MAX_DEPTH (1000) throws a catchable RangeError through the
 * exception cell, exactly as `scr_throw_error` does natively — it is
 * deliberately NOT a member of the uncatchable-trap family (S003/S006/
 * S008), which exists for checks the may-throw analysis counts as aborts.
 * Node has no cap at all (its parser is iterative), so this is a real
 * divergence on every lane and it is registered as SEMANTICS.md S013.
 * Without the cap a recursive parser would exhaust the wasm stack at some
 * unspecified depth, which is a worse failure than a documented one.
 *
 * NUMBERS ARE CORRECTLY ROUNDED, in two stages, and the exactness
 * argument is the whole reason the second one exists:
 *
 *   1. Clinger's fast path, ported verbatim from `scr_json_number`: with
 *      at most 15 significant digits the mantissa is exact in a double
 *      (10^15 < 2^53) and 10^|exp10| for |exp10| <= 22 is exactly
 *      representable, so ONE multiply or divide is the only rounding and
 *      IEEE gives it correctly rounded.
 *   2. Simple Decimal Conversion otherwise. C hands those to `strtod`;
 *      wasm has no libc, and this case is NOT rare — `String(x)` emits
 *      the shortest round-trip form, which for ordinary doubles runs to
 *      16 or 17 significant digits (Math.PI, Number.MAX_SAFE_INTEGER,
 *      1/3, 0.1+0.2 all miss the 15-digit cap), so a measured 94% of
 *      round-tripped doubles land here. The full argument for why that
 *      path is correctly rounded — including why dropping digits past the
 *      buffer is safe — sits with the implementation below.
 *
 * Both stages are pinned by a 100k-case round-trip fuzz against Node
 * (random double bit patterns through JSON.stringify and back, asserting
 * bit equality) plus the hard set: subnormals, both ends of the
 * representable range, exact ties, long digit strings, and the exponent
 * overflow/underflow forms. */
import { Code } from "./code.js";
import type { DynBuilder } from "./dyn.js";
import { ModuleBuilder, type ValType } from "./module.js";
import { installPart } from "../../partial-class/install-part.js";
import { jbCursorPart } from "./jsonb/cursor.js";
import { jbErrorsPart } from "./jsonb/errors.js";
import { jbStringPart } from "./jsonb/string.js";
import { jbNumberPart } from "./jsonb/number.js";
import { jbValuePart } from "./jsonb/value.js";
import { jbSdcShiftPart } from "./jsonb/sdc-shift.js";
import { jbSdcRoundPart } from "./jsonb/sdc-round.js";
import { jbSdcPart } from "./jsonb/sdc.js";
import { jbFixedPart } from "./jsonb/fixed.js";
import { jbPrecisionPart } from "./jsonb/precision.js";
import { jbBufferPart } from "./jsonb/buffer.js";
import { jbIndentPart } from "./jsonb/indent.js";
import { jbCircularPart } from "./jsonb/circular.js";
import { jbDynEntryPart } from "./jsonb/dyn-entry.js";
import { jbPutDynPart } from "./jsonb/put-dyn.js";
import { jbToJsonPart } from "./jsonb/to-json.js";

export interface JsonDeps {
  /** A module that uses BigInt: a dynamic BIGINT throws Node's TypeError. */
  bigLive?: boolean;
  /** A module that names "toJSON": object members run theirs first. */
  toJsonLive?: boolean;
  strRef: () => ValType;
  strType: () => number;
  concat: () => number;
  f64ToStr: () => number;
  lit: (c: Code, s: string) => void;
  /** (str, str) -> i32 — only hideErrorMembers reads it. */
  strEq?: () => number;
  /** Fill the exception cell with a catchable error of the named builtin
   * class whose message `pushMessage` builds at runtime. The CALLER
   * unwinds; json.parse is may-throw-seeded so its callers' pending
   * checks come free. */
  throwError: (c: Code, className: string, name: string, pushMessage: (c: Code) => void) => void;
  /** GH #86: end the program at a runtime fence (a construct this build
   * cannot run): `pushMessage` leaves its text; the helper prints
   * `tsinter: unsupported: <text> [<code>]` (SC1090 by default; "" when
   * the text already carries its code) and traps — nothing catches it.
   * Code emitted after it is dead. */
  fence: (c: Code, pushMessage: (c: Code) => void, code?: string) => void;
  /** Is a pending exception set? (the cell's kind global). */
  excKind: () => number;
  /** CLEAR the exception cell — the kind tag, the payload ref and the
   * thrown class's interval position. util.format's `%j` is the one
   * consumer: it CATCHES the circular TypeError and prints "[Circular]"
   * (`tryStringify`), so it needs to take the cell back down the way a
   * `catch` clause does. */
  clearExc: (c: Code) => void;
  /** Push a fresh empty dyn VECTOR (the ARR payload) — %w.vec.newLen:dyn
   * at length 0. The vector machinery is the emitter's to intern. */
  newDynVec: (c: Code) => void;
  dyn: () => DynBuilder;
  /** The `$bytes` struct's wasm ref type — needed for putDyn's BYTES arm
   * local (the raw ref `dyn.bytesPayloadBytes` extracts). */
  bytesRefU8: () => ValType;
  /** %w.bytes.get:u8(bytes, f64 index) → f64 — the element read putDyn's
   * BYTES arm walks, same helper typedarrays.ts's own accessors use. */
  bytesGet: () => number;
}

export class JsonBuilder {
  srcG: number | null = null;
  posG: number | null = null;
  depthG: number | null = null;
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: JsonDeps,
  ) {}

  /** 10^0 .. 10^22 as an immutable global array of EXACT doubles — every
   * one of them is representable, which is the whole basis of the fast
   * path's single-rounding argument. `array.new_fixed` is a constant
   * expression, so this costs no runtime construction. */
  pow10G: number | null = null;
  pow10ArrT: number | null = null;

  /* ── Simple Decimal Conversion: the correctly-rounded fallback ─────────
   * The exactness argument, which is the only reason to prefer this over
   * a faster approximation:
   *
   *   The decimal digits are held EXACTLY in a base-10 buffer with a
   *   decimal-point position. `leftShift(k)` multiplies that value by 2^k
   *   and `rightShift(k)` divides by it; both are schoolbook operations on
   *   exact integers, so at every step the buffer still names the exact
   *   real number the literal did — no error has been introduced yet.
   *   Scaling by powers of two therefore lets us move the value into
   *   [1<<52, 1<<53) without approximating, and the ONLY rounding in the
   *   whole path is the final round-half-even, which acts on a residual we
   *   know exactly (the digits past the mantissa, plus a sticky bit for
   *   any we had to drop). A correctly-rounded result is what `strtod`
   *   promises, so this agrees with the native lanes and with V8.
   *
   *   TRUNCATION IS SAFE because of that sticky bit. The buffer holds 800
   *   digits, far past the ~767 a double can ever need; digits beyond it
   *   are dropped, but a dropped NONZERO digit sets `trunc`, and the
   *   half-way test consults `trunc` before it calls a tie. So a value
   *   that looks exactly half-way in the retained digits but is not really
   *   half-way still rounds up, which is the correct answer.
   *
   * VALIDATE THEN VALUE. The grammar walk in `jnumber` throws before any
   * of this runs, so a malformed literal never reaches the conversion —
   * the same order `scr_json_number` uses (its errors return NULL before
   * the strtod call). Note this does NOT cover trailing garbage after a
   * COMPLETE number (`123...890@`): that token is grammatical and its
   * value is genuinely needed to build the dyn box, so the caller reports
   * the garbage afterwards. It only looked like an ordering question
   * while the fallback was a trap.
   *
   * Ported from the algorithm Go's strconv/decimal.go implements; the
   * digit-count and shift bounds are re-derived in jsonb/sdc-bounds.ts rather than
   * inherited, and the leftShift avoids Go's `leftcheats` table by
   * carrying right-to-left into a buffer with computed headroom. */

  sdcBufG: number | null = null;
  sdcBufT: number | null = null;
  sdcNdG: number | null = null;
  sdcDpG: number | null = null;
  sdcTruncG: number | null = null;
  sdcNegG: number | null = null;

  /** log2(10^i) rounded down, for i in [0, 8] — how far we may shift in
   * one step while approaching the target range. */
  powtabG: number | null = null;
  powtabT: number | null = null;

  /* ── JSON.stringify: the output buffer ──────────────────────────────────
   * C's ScrJsonBuf, with the struct pointer elided the same way the
   * parser elides its ScrJsonP: TWO MODULE GLOBALS, a growing UTF-16
   * array and a fill length. The emitted type-directed serializers (the
   * emitter's `%w.json.write:<typeKey>` family, C's sc_jw_*) write
   * through these; `jbFinish` copies the filled prefix into an
   * exact-length string and hands it back.
   *
   * NON-REENTRANCY is the same argument the parser makes, and it HELD
   * for the globals to be sound as long as no user code could run
   * mid-walk. That is STILL true of the type-directed serializers this
   * section's own globals were built for: a `toJSON` method and a
   * replacer function are the two things that could reenter, and for a
   * STATIC record (a compile-time-known shape, never an arbitrary
   * method) both stay FRONTEND-fenced (lowering/builtins/json.ts) — they never
   * reach any backend, and a closure sitting in a serialized composite
   * is dropped UNCALLED, unconditionally.
   *
   * `putDyn` (jsonb/put-dyn.ts) is DIFFERENT and reuses these SAME globals anyway:
   * a `dyn`/island OBJECT can genuinely carry an own, callable `toJSON`
   * (review round 1, SB8/SB9), and calling it is calling ARBITRARY user
   * code, which CAN reenter `JSON.stringify` — Node has no shared state
   * for this to corrupt (each call owns its own local state); this tier
   * does, so `putDyn`'s own toJSON dispatch explicitly SAVES this
   * buffer's text (`jbFinish`, which snapshots-and-resets in one call)
   * before the callback runs and REPLAYS it (`jbPuts`) after — see that
   * method's own header for the full save/restore (buffer text, the
   * seen-stack, depth, and the circular-hit flag). The one nesting that
   * still needs NO special handling — `JSON.stringify({ a:
   * JSON.stringify(b) })` — remains not-reentrancy for the reason it
   * always was: the inner call finishes (and so resets the buffer)
   * while evaluating the ARGUMENT, strictly before the outer call's
   * prologue zeroes the length. Only a callback invoked FROM WITHIN an
   * in-progress walk (`toJSON`) is the new, real reentrancy case.
   *
   * The buffer SURVIVES finish (a stringify loop then allocates once
   * rather than doubling its way up every round), which is C's size-hint
   * discipline with the hint being the allocation itself — and bounded
   * the same way: one giant document must not pin a big array for the
   * module's lifetime, so a buffer grown past 2^16 units is dropped
   * instead of kept. */

  jbBufG: number | null = null;
  jbLenG: number | null = null;

  /* ── circular-structure detection ───────────────────────────────────────
   * A RECURSIVE type admits runtime reference cycles, and stringifying a
   * cyclic value throws V8's exact TypeError. The emitted walkers over
   * cycle-CAPABLE containers bracket their bodies with enter/leave and
   * stamp the current edge before each cycle-capable member; acyclic
   * types pay nothing at all. C's scr_jb_enter/leave/edge_* ported.
   *
   * Detection is STACK membership, not "seen anywhere": a DAG serializes
   * its shared subtree twice, exactly like Node, and only a path back to
   * an ANCESTOR is circular.
   *
   * The message mirrors V8's ConstructCircularStructureErrorMessage byte
   * for byte — the starting object where the repeat lands, one line per
   * hop up to the top of the stack, the middle elided as "..." when there
   * are more than three hops (first two and the last one survive), then
   * the closing edge. Constructor names are only ever 'Object' or
   * 'Array', which is all a JSON-safe type can be. Verified against Node
   * 24.18 on every shape the corpus program exercises plus the ellipsis
   * boundary, by diffing whole program outputs — not inferred from the C
   * source, which is merely where the algorithm came from. */

  seenEntT: number | null = null;
  seenArrT: number | null = null;
  seenG: number | null = null;
  seenLenG: number | null = null;
  circHitG: number | null = null;

  /* ── JSON.stringify over a DYN root ─────────────────────────────────────
   * The runtime walk the type-directed serializers exist to avoid. A dyn
   * value has no static type, so the tree's own kinds drive the walk —
   * C's `scr_dyn_json_write`, ported with three deliberate differences,
   * each argued where it happens:
   *
   *  - KEY ORDER IS JS OWN-KEY ORDER, not the entry table's. C walks
   *    `d->v.obj.entries` in insertion order, which reorders nothing;
   *    Node's stringify uses EnumerableOwnPropertyNames, so integer-like
   *    keys come out ascending FIRST whatever order they went in
   *    (`JSON.stringify(JSON.parse('{"2":1,"1":2}'))` is `{"1":2,"2":1}`
   *    in Node — measured, not assumed). This tier already answers that
   *    order for `Object.keys`, so the walk goes through the same
   *    `objWalk` rather than growing a second, subtly different copy of
   *    the rule. C's raw-order walk is a native-lane divergence, tracked
   *    separately.
   *  - NO PROBE BUFFER. C serializes each member into a scratch buffer
   *    first to discover whether it was absent, because a JSVAL member's
   *    presence is only known once the engine has been asked. No dyn tree
   *    here can hold a JSVAL, so absence is exactly `kind is UNDEF or
   *    FUNC` and a kind test decides it before a byte is written.
   *  - BYTES has a real arm (increment 18 stage C: dyn↔bytes crossing
   *    made one constructible). It rides neither jbEnter's seen stack nor
   *    its own depth frame — a $bytes payload holds only raw bytes and
   *    can never point back into the tree, so it cannot itself be part of
   *    a cycle (S014's bytes amendment argues the same acyclic-by-
   *    construction point). HANDLE and JSVAL stay `unreachable`; neither
   *    is constructible on this tier, and an honest trap beats a silently
   *    wrong answer if that ever stops being true.
   *
   * CYCLES are detected HERE, through the same `jbEnter`/`jbLeave` pair
   * the type-directed walkers use — so a cyclic dyn tree throws V8's
   * `TypeError: Converting circular structure to JSON` with the message
   * built byte for byte, edges and all, instead of running out of depth
   * and reporting a RangeError that was right about failing and wrong
   * about why. (S026 registered that gap and named this as the fix; the
   * entry now records that it closed. C detects nothing here and dies of
   * SIGSEGV on the same input — a native-lane bug tracked separately.)
   * IDENTITY IS THE PAYLOAD, not the `$dyn` box: a keyed write COPIES the
   * box while the vector and the `$dynObj` are shared, so the box would
   * miss every cycle a program can build.
   *
   * THE DEPTH CAP IS SEMANTICS.md S026. Both Node and this walker cap
   * stringify recursion and both report `RangeError: Maximum call stack
   * size exceeded` — the kind and the text agree exactly. What differs is
   * the LIMIT: 1000 here regardless of anything, implementation-defined
   * and stack-dependent there. The entry has the measurements. It rides
   * `jbEnter` too, so both walkers share one counter. */

  jbDepthG: number | null = null;
  jbToJsonKeyG: number | null = null;
  jbSkipToJsonG: number | null = null;
}

/* JsonBuilder's methods that live in part files (jsonb/, partial-class/install-part.ts). */
installPart(JsonBuilder, jbCursorPart);
installPart(JsonBuilder, jbErrorsPart);
installPart(JsonBuilder, jbStringPart);
installPart(JsonBuilder, jbNumberPart);
installPart(JsonBuilder, jbValuePart);
installPart(JsonBuilder, jbSdcShiftPart);
installPart(JsonBuilder, jbSdcRoundPart);
installPart(JsonBuilder, jbSdcPart);
installPart(JsonBuilder, jbFixedPart);
installPart(JsonBuilder, jbPrecisionPart);
installPart(JsonBuilder, jbBufferPart);
installPart(JsonBuilder, jbIndentPart);
installPart(JsonBuilder, jbCircularPart);
installPart(JsonBuilder, jbDynEntryPart);
installPart(JsonBuilder, jbPutDynPart);
installPart(JsonBuilder, jbToJsonPart);

/** One record KEY (or any compile-time-known string) as a quoted JSON
 * string literal, escaped by exactly the rule `jbPutStr` applies at
 * runtime — so the emitter can bake `"name":` into the label literal
 * instead of writing keys through the escape walk.
 *
 * Node escapes keys with the FULL rule, keys and values alike: the object
 * `{ 'a"b': 1 }` stringifies as `{"a\"b":1}` (verified against Node
 * 24.18). The C generator writes keys RAW through cStringLiteral, which
 * is a latent native-lane divergence for any key needing an escape; that
 * is C's bug to fix, not a rule to inherit. */
export function jsonQuote(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const u = s.charCodeAt(i);
    if (u === 0x22 || u === 0x5c) {
      out += `\\${s[i]}`;
      continue;
    }
    if (u < 0x20) {
      switch (u) {
        case 0x08: out += "\\b"; break;
        case 0x0c: out += "\\f"; break;
        case 0x0a: out += "\\n"; break;
        case 0x0d: out += "\\r"; break;
        case 0x09: out += "\\t"; break;
        default: out += `\\u${u.toString(16).padStart(4, "0")}`;
      }
      continue;
    }
    if ((u & 0xf800) === 0xd800) {
      const paired =
        (u & 0x0400) === 0
          ? i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00
          : i > 0 && (s.charCodeAt(i - 1) & 0xfc00) === 0xd800;
      if (!paired) {
        out += `\\u${u.toString(16).padStart(4, "0")}`;
        continue;
      }
    }
    out += s[i];
  }
  return `${out}"`;
}
