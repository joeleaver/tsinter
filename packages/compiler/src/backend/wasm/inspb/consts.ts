/* util.inspect's constants: Node's inspect defaults (maxStringLength,
 * maxArrayLength, breakLength, compact, kMinLineLength), this tier's
 * dyn-walker depth cap (S029) and assert's render depth, the fixed
 * texts, and the eq heap type. What inspect.ts's InspectBuilder and its
 * parts (inspb/) share. */
import type { ValType } from "../module.js";

/** Node's `ctx.maxStringLength` default (inspectDefaultOptions). */
export const MAX_STRING_LENGTH = 10000;

/** Node's `ctx.maxArrayLength` default — the entry count past which an
 * array renders `... N more items` instead. Plain objects are never
 * truncated (Node truncates arrays and iterables only). */
export const MAX_ARRAY_LENGTH = 100;

/** The dyn walker's recursion cap — SEMANTICS.md S029. Node degrades
 * instead of failing here, at a stack-dependent depth measured between
 * 929 and 1421 levels; 1000 sits inside that band and matches the two
 * other capped walks (S013's parser, S026's stringifier). */
export const MAX_DYN_DEPTH = 1000;

/** `assertion_error.js`'s own `depth: 1000` OPTION (increment 23 P2a,
 * design-p2.txt A.1) — cfValue's elision threshold, ported FAITHFULLY as
 * `rt > 1000` (Node's `recurseTimes > ctx.depth`). Deliberately a
 * SEPARATE constant from `MAX_DYN_DEPTH` even though both are 1000
 * today: that one is this tier's OWN substitute for Node's unbounded,
 * stack-dependent crash point (S029 — a divergence chosen to land near
 * Node's observed 929-2450 range), while this one is a literal port of
 * a real Node OPTION VALUE — the two numbers coincide by accident, not
 * because they mean the same thing, and must not be merged into one
 * constant on the strength of that coincidence. OWN RE-MEASUREMENT
 * (own probe, scratchpad/inc23/impl-p2a/renderer-depth.mjs): on THIS
 * Node build, `inspect(nestObj(1000, leaf), { depth: 1000, ...
 * assertion_error's other options })` already hits Node's own V8
 * stack-exhaustion safety net (the SAME phenomenon S029 documents for
 * the OTHER walker) before ever reaching the `rt > 1000` boundary this
 * option would otherwise draw — so the four elision forms below are, on
 * this measured Node, unreachable via ordinary nesting. The threshold
 * is implemented anyway, faithfully, because the OPTION is real (S029's
 * own reasoning: reproduce the mechanism Node documents, not the exact
 * unreproducible crash point) — see the pending P2a S-entry (drafted in
 * plan.txt, filed at freeze) for the full account. */
export const ASSERT_RENDER_DEPTH_OPTION = 1000;

/** Node's `handleMaxCallStackSize` text, whose `constructorName` is the
 * composite's own — `Object`, `Array`, or (Node's own doubled-bracket
 * quirk) the whole `[Object: null prototype]` base. */
export const INTERRUPTED = ": Inspection interrupted prematurely. Maximum call stack size exceeded.]";

/** The null-prototype dictionary's base, which Node prints ahead of the
 * braces at every depth (`formatValue`'s constructor-less base). */
export const NULL_PROTO = "[Object: null prototype]";

/** Node's `kMinLineLength` (inspect.js:258) — the floor below which
 * formatPrimitive never splits a string, whatever the indentation. */
export const MIN_LINE_LENGTH = 16;

/** Node's `ctx.breakLength` default. */
export const BREAK_LENGTH = 80;

/** Node's `ctx.compact` default — the depth window inside which a
 * composite may still collapse onto one line, and (times four) the column
 * ceiling for grid grouping. */
export const COMPACT = 3;

/** The abstract `eq` heap type's s33 encoding (jsonb/layout.ts's EQ_HEAP). Every GC
 * struct and array is a subtype, and unlike `any` it admits `ref.eq` —
 * which is what the circular machinery compares. */
export const EQ_HEAP = -0x13;
export const EQ_REF: ValType = { kind: "ref", nullable: true, typeIndex: EQ_HEAP };
