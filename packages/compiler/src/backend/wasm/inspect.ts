/* util.inspect's runtime half as emitted WasmGC code, in four parts: the
 * append buffer and the UTF-16 measures; Node's quoting ladder
 * (strEscape) behind the two leaf renderings that need no layout —
 * formatPrimitive's string arm (`insp.str`) and formatProperty's key arm
 * (`insp.key`); the LAYOUT ENGINE, which is a frame stack driving
 * reduceToSingleString and groupArrayElements plus the `<ref *N>` /
 * `[Circular *N]` protocol; and the error leaf. The frontend
 * (lowering/inspect/) owns the per-type TRAVERSAL and calls all of it
 * through `insp.*` libCalls — what lives here is everything a static type
 * cannot know.
 *
 * The dyn walker, the one runtime type whose shape lives in the value, is
 * the stage after this one.
 *
 * `scr_inspect.c` is the structural reference and NODE IS THE ORACLE. The
 * whole file was measured against Node v24.18 before it was written, and
 * three of the C's shapes dissolve or change here:
 *
 *  1. JS `.length` IS `array.len`. C carries `insp_utf16_len`, a WTF-8
 *     walk that adds 2 per astral code point; this tier stores code units
 *     (S002), so every length in Node's algorithm — the 10000 cap, the
 *     16-unit and breakLength gates — is the array length directly and
 *     the walk is deleted.
 *  2. THE 10000-UNIT CAP IS A PLAIN SLICE. C's `insp_utf16_offset` needs a
 *     `lone_high` dance to re-encode the high surrogate of an astral pair
 *     the cut splits. Node does `value.slice(0, 10000)`, which keeps that
 *     lone high half and lets strEscape render it `\ud83d` — measured:
 *     `inspect("a".repeat(9999) + "\u{1F600}" + "bcd")` ends
 *     `...aaa\ud83d'... 4 more characters`. Taking units [0, 10000) and
 *     running the ordinary ladder reproduces it with no special case.
 *  3. LONE SURROGATES ARE READ DIRECTLY. C decodes WTF-8 to find them;
 *     here an unpaired 0xd800-0xdfff unit IS the escape's input, and a
 *     PAIRED one is copied verbatim as two units.
 *
 * THE SPLIT GATE'S ARITHMETIC IS SIGNED, and that is a deliberate
 * departure from the C. Node tests `value.length > ctx.breakLength -
 * ctx.indentationLvl - 4` in JS numbers, so indentation past 76 makes the
 * bound negative and the answer "split"; C's `80 - g_indent - 4` is
 * size_t and wraps to a huge unsigned, answering "don't split". Default
 * options cap indentation near 8, so nothing observable reaches the
 * difference — but the oracle is Node, so the i32 compare here is signed.
 *
 * THE BUFFER IS ONE MODULE-GLOBAL ARRAY PLUS A FILL LENGTH, used as a
 * STACK OF REGIONS: a helper records `mark = len` on entry, appends, and
 * `ibTake(mark)` slices [mark, len) into a fresh string and truncates
 * back (inspect-buffer.ts; a big rendering put into a region is
 * REFERENCED rather than copied, and `ibTakeV` closes a region without
 * copying it out, which keeps a deep render linear in its output). That
 * is jsonb/buffer.ts's jb buffer plus one integer, and the integer is
 * the whole point — a fixed-base buffer can only ever hold ONE thing,
 * which is not enough for two reasons:
 *
 *   - THE ESCAPE LADDER APPENDS INTO ITS CALLER'S REGION. C's
 *     `insp_quote_into(b, ...)` takes the buffer to write into, and
 *     `scr_insp_error` uses exactly that to put `code: 'X'` inside an
 *     entry it is already building. So `quoteInto` here cannot be a
 *     "returns a string" helper, and the buffer has to be reachable
 *     without being threaded through every signature.
 *   - A NESTED RENDER MUST TAKE ONLY ITS OWN SLICE. Once stage B builds an
 *     entry (`key + ": " + value`) as a region, an `insp.str` called while
 *     that region is open has to hand back its own text, not the entry's
 *     prefix as well. `mark` is what makes that answerable.
 *
 * The C reference does NOT itself nest InspBufs, and the earlier claim
 * here that it did was wrong: `insp_group`'s per-row `line` buffers are
 * all taken before `scr_insp_end` opens its `out` (scr_inspect.c:481 runs
 * before 482), and `scr_insp_error`'s `base` is taken before `entry` is
 * opened. Its one two-live-buffer site is `scr_insp_str`'s `out` + `val`,
 * and this port deletes it — the chunk loop quotes RANGES of the original
 * string instead of materializing a truncated copy. So the mark is
 * justified by what the emitted code needs, not by the reference's shape.
 *
 * NON-REENTRANCY, the argument the globals need: the synthesized
 * traversals never call user code. util.inspect's escape hatches — a
 * getter, a custom `inspect` method, a `toString` — are all FRONTEND-
 * fenced (lowering/inspect/support.ts refuses accessor-carrying shapes, subclassed
 * classes, and function values by name), so no program can re-enter a
 * render mid-region. Nesting that DOES occur is LIFO and the mark handles
 * it: an entry's value string is taken (popping its region) before the
 * entry's own region closes.
 *
 * NOTHING HERE THROWS, so no call site needs a pending check.
 *
 * DISPLAY WIDTH IS A KNOWN DIVERGENCE (SEMANTICS.md S028), and what this
 * file implements is NODE'S NON-ICU TABLES APPLIED PER CODE POINT WITHOUT
 * NFC NORMALIZATION. Two axes, one of which is NOT a divergence and is
 * worth stating because it looks like one:
 *
 *   - NFC NORMALIZATION is omitted here and Node always applies it, in
 *     BOTH implementations — the non-ICU fallback (inspect.js:2695-2711)
 *     normalizes before walking these very tables, and the ICU path this
 *     build takes (2671-2688) normalizes before handing off to
 *     `icu.getStringWidth`. It can change the code point COUNT and not
 *     just widths: U+1D160 decomposes into three characters that do not
 *     recompose, so Node measures it 3 where a per-code-point walk says 1.
 *   - VT SEQUENCE STRIPPING IS NOT A DIVERGENCE, though the two
 *     implementations do it. `getStringWidth(str, removeControlChars)`
 *     takes the flag, and the only caller that matters here passes
 *     `ctx.colors` — false under the default options the frontend allows.
 *     Measured: `getStringWidth("\x1b[31mred\x1b[0m")` is 3 with stripping
 *     and 10 without, and 10 is what these tables answer. Skipping the
 *     strip is what MATCHES Node, not what breaks it.
 *   - the TABLES themselves are stale against ICU's East_Asian_Width data,
 *     which separates this file from the ICU path only. Measured over all
 *     1,114,112 code points, the two answers differ on 11148 of them, in
 *     480 contiguous ranges (482 if a range is split where the direction
 *     of disagreement changes — which happens only at U+1D160 and
 *     U+1D1BD, the two NFC-expanding musical symbols). 1812 code points
 *     are combining marks outside U+0300..U+036F that ICU calls zero-width
 *     and these tables call 1; 9013 are emoji ICU widened to 2 (U+231A,
 *     U+2648..U+2653, ...); 299 go the other way (U+3040, U+4DC0..U+4DFF,
 *     U+1B002 — unassigned code points the two guess differently).
 *
 * Width feeds ONLY grid grouping (Node calls getStringWidth from
 * groupArrayElements and nowhere else under these options — break-length
 * counts code UNITS), so an array of seven-plus short exotic entries is
 * the whole exposure. (scr_inspect.c:142-143 attributes the difference to
 * NFC alone; fixing the C is not this increment's business.) */
import { InspBuffer } from "./inspect-buffer.js";
import { ModuleBuilder, type ValType } from "./module.js";
import type { InspectDeps } from "./inspb/deps.js";
import { installPart } from "../../partial-class/install-part.js";
import { inspBufferPart } from "./inspb/buffer.js";
import { inspWidthPart } from "./inspb/width.js";
import { inspQuotePart } from "./inspb/quote.js";
import { inspLeavesPart } from "./inspb/leaves.js";
import { inspStackPart } from "./inspb/stack.js";
import { inspFramesPart } from "./inspb/frames.js";
import { inspGroupPart } from "./inspb/group.js";
import { inspEndPart } from "./inspb/end.js";
import { inspCircularPart } from "./inspb/circular.js";
import { inspErrorsPart } from "./inspb/errors.js";
import { inspDynPart } from "./inspb/dyn.js";
import { inspDynWalkPart } from "./inspb/dyn-walk.js";
import { inspAssertRenderPart } from "./inspb/assert-render.js";
import { inspCfValuePart } from "./inspb/cf-value.js";
import { inspMyersForwardPart } from "./inspb/myers-forward.js";
import { inspMyersBacktrackPart } from "./inspb/myers-backtrack.js";
import { inspDiffPrintPart } from "./inspb/diff-print.js";

export class InspectBuilder {
  indentG: number | null = null;
  cfEntryStrArrType: number | null = null;
  readonly fns = new Map<string, number>();

  constructor(
    readonly mb: ModuleBuilder,
    readonly deps: InspectDeps,
  ) {}

  cached(name: string, params: ValType[], results: ValType[], build: (idx: number) => void): number {
    const hit = this.fns.get(name);
    if (hit !== undefined) return hit;
    const idx = this.mb.declareFunc(this.mb.funcType(params, results), `%w.insp.${name}`);
    this.fns.set(name, idx);
    build(idx);
    return idx;
  }

  /* ── the append buffer (inspect-buffer.ts) ─────────────────────────── */

  ibField: InspBuffer | null = null;

  get ib(): InspBuffer {
    this.ibField ??= new InspBuffer(this.mb, {
      cached: (n, p, r, b) => this.cached(n, p, r, b),
      strType: () => this.deps.strType(),
      strRef: () => this.deps.strRef(),
      framesGlobal: () => this.nframes(),
    });
    return this.ibField;
  }

  /* ── the frame stack ──────────────────────────────────────────────────
   * C's `InspFrame` array becomes ONE FLAT ITEM STACK plus a small frame
   * table, which is sound because frames are strictly LIFO — begin/end
   * bracket a composite and the frontend's synthesized helpers nest them
   * the way the type nests. A frame is then just the index its items start
   * at, so `insp.entry` is a push onto the flat stack and `insp.end` reads
   * a contiguous span. C mallocs a per-frame item array instead; the flat
   * stack costs one allocation for the whole render.
   *
   * ENTRIES ARE FINISHED RENDERINGS, never open buffer regions. The
   * frontend guarantees it — lowering/inspect/helper.ts concatenates key, ": " and
   * the child's rendering into one value before calling insp.entry — and
   * the engine must keep it that way: an entry held open as a region would
   * sit under the marks that `insp.end` and grid rows take, and the LIFO
   * argument that makes the shared buffer sound would no longer hold. A
   * finished rendering is a flat string or an inspect-buffer.ts piece, so
   * the item stack is `(array (mut eqref))`. */

  itemsG: number | null = null;
  nitemsG: number | null = null;
  fbaseG: number | null = null;
  fnumG: number | null = null;
  nframesG: number | null = null;
  curDepthG: number | null = null;
  i32ArrT: number | null = null;

  traceArrT: number | null = null;

  /* ── circular references ──────────────────────────────────────────────
   * Node's formatValue keeps a SEEN stack (the values on the current
   * traversal path) and a CIRCULAR map (the ones found to repeat, numbered
   * in discovery order). A repeat renders `[Circular *N]`; every rendering
   * of a numbered value gets a `<ref *N> ` prefix. The frontend drives the
   * protocol for cycle-capable types only — circCheck before the empty and
   * depth answers, seenPush after begin, refWrap around end.
   *
   * Identity is `ref.eq` over eqref, the same comparison jsonb/circular.ts's
   * circular detection uses. The numbered table GROWS here; C caps it at 64
   * entries and then answers 0, which the frontend reads as "not circular"
   * and walks into the cycle again — unbounded recursion rather than a
   * wrong string. */

  seenG: number | null = null;
  nseenG: number | null = null;
  hiddenG: number | null = null;
  circG: number | null = null;
  ncircG: number | null = null;
  eqArrT: number | null = null;
}

/* InspectBuilder's methods that live in part files (inspb/, partial-class/install-part.ts). */
installPart(InspectBuilder, inspBufferPart);
installPart(InspectBuilder, inspWidthPart);
installPart(InspectBuilder, inspQuotePart);
installPart(InspectBuilder, inspLeavesPart);
installPart(InspectBuilder, inspStackPart);
installPart(InspectBuilder, inspFramesPart);
installPart(InspectBuilder, inspGroupPart);
installPart(InspectBuilder, inspEndPart);
installPart(InspectBuilder, inspCircularPart);
installPart(InspectBuilder, inspErrorsPart);
installPart(InspectBuilder, inspDynPart);
installPart(InspectBuilder, inspDynWalkPart);
installPart(InspectBuilder, inspAssertRenderPart);
installPart(InspectBuilder, inspCfValuePart);
installPart(InspectBuilder, inspMyersForwardPart);
installPart(InspectBuilder, inspMyersBacktrackPart);
installPart(InspectBuilder, inspDiffPrintPart);
