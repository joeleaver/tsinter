/* dynV's BYTES arm (inspb/dyn-walk.ts runs it last, after obj.ts). */
import { bytesProtoLive, pushHasBytesLink } from "../../dynb/bytes-proto.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK } from "../../dynb/layout.js";
import { I32 } from "../../module.js";
import { MAX_ARRAY_LENGTH, MAX_DYN_DEPTH, INTERRUPTED } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import { pushByNullProto, pushPrintsAsBuffer } from "./bytes-proto.js";
import type { DynWalkFrame } from "./frame.js";

// BYTES has a real arm (increment 18 stage C: dyn↔bytes crossing made
// one constructible) — the isBuffer flag decides between TWO
// genuinely different renderings, not a shared shape with a tweak:
//  - Buffer: `bufferForm`'s own hex form, self-contained, no
//    recursion/depth/circular concerns (see that function's header).
//  - plain Uint8Array: array-shaped (grid grouping, the depth
//    cutoff, the S029 interrupted marker) — the SAME begin/entry/end
//    pipeline the ARR arm (arr.ts) uses, just sourcing elements from
//    bytes instead of a dyn vector, and skipping circCheck/seenPush/
//    refWrap because a `$bytes` payload holds only raw bytes and can
//    never itself be part of a cycle (S014's bytes amendment argues
//    the same acyclic-by-construction point).
export function emitBytesArm(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, dyn, strRef, D, RECURSE, DEPTH, K, MARK, N, I, SHOWN, MORE, AB, BASE, deeper } = f;
  this.kindArm(c, K, [DK.BYTES], () => {
    if (this.deps.showHidden === true) {
      // %o of a Uint8Array lists BYTES_PER_ELEMENT, length,
      // byteLength, byteOffset and buffer; a Buffer keeps its
      // <Buffer ..> form.
      dyn.bytesPayload(c, (x) => x.localGet(D));
      c.structGet(dyn.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
      c.i32Eqz();
      c.ifVoid();
      this.hiddenFence(c, "a Uint8Array value");
      c.end();
    }
    pushPrintsAsBuffer.call(this, f);
    c.ifResult(strRef);
    dyn.bytesPayloadBytes(c, (x) => x.localGet(D));
    c.call(this.bufferForm());
    c.else_();
    dyn.bytesPayloadBytes(c, (x) => x.localGet(D));
    c.localSet(AB);
    dyn.bytesLenI32(c, (x) => x.localGet(AB));
    c.localSet(N);
    // An EMPTY typed array bypasses the depth cutoff entirely — same
    // as a plain empty array (measured: `{a:{b:{c:[]}}}` at default
    // depth still prints `[]`, not `[Array]`; `{a:{b:{c:new
    // Uint8Array(0)}}}` still prints `Uint8Array(0) []`) — so this
    // check, like the ARR arm's own N===0 shortcut (arr.ts), comes
    // BEFORE the depth check, not after.
    // One whose prototype is now null has that cutoff (GH #914).
    c.localGet(N);
    c.i32Eqz();
    if (bytesProtoLive(dyn)) {
      pushHasBytesLink(dyn, c, D);
      c.localGet(RECURSE);
      c.localGet(DEPTH);
      c.f64Gt();
      c.i32And();
      c.i32Eqz();
      c.i32And();
    }
    c.ifResult(strRef);
    if (bytesProtoLive(dyn)) {
      // That one also counts as a level for the objects around it.
      pushHasBytesLink(dyn, c, D);
      c.ifVoid();
      deeper();
      c.globalSet(this.curDepth());
      c.end();
    }
    pushByNullProto.call(this, f, "Uint8Array(0) []", "[Uint8Array(0): null prototype] [  ]");
    c.else_();
    c.localGet(RECURSE);
    c.localGet(DEPTH);
    c.f64Gt();
    c.ifResult(strRef);
    pushByNullProto.call(this, f, "[Uint8Array]", "[Uint8Array: null prototype]");
    c.else_();
    c.localGet(RECURSE);
    c.f64Const(MAX_DYN_DEPTH);
    c.f64Gt();
    c.ifResult(strRef);
    pushByNullProto.call(this, f, `[Uint8Array${INTERRUPTED}`, `[[Uint8Array: null prototype]${INTERRUPTED}`);
    c.else_();
    // The "Uint8Array(N)" prefix, built through the append buffer
    // directly (there is no static literal for a runtime count). NO
    // trailing space here — `end()`'s `emitBasePrefix` adds its own
    // (`base ? \`${base} \` : ''`), so one baked in here would double
    // it (measured against Node the hard way — the first build of
    // this arm printed "Uint8Array(3)  [" and this comment is why).
    c.globalGet(this.len());
    c.localSet(MARK);
    pushByNullProto.call(this, f, "Uint8Array(", "[Uint8Array(");
    c.call(this.ibPuts());
    c.localGet(N);
    c.f64ConvertI32U();
    c.call(this.deps.f64ToStr());
    c.call(this.ibPuts());
    if (bytesProtoLive(dyn)) {
      pushByNullProto.call(this, f, ")", "): null prototype]");
      c.call(this.ibPuts());
    } else {
      c.i32Const(0x29); // ')'
      c.call(this.ibPutc());
    }
    c.localGet(MARK);
    c.call(this.ibTake());
    c.localSet(BASE);
    deeper();
    c.call(this.begin());
    c.localGet(N);
    c.i32Const(MAX_ARRAY_LENGTH);
    c.i32LtS();
    c.ifResult(I32);
    c.localGet(N);
    c.else_();
    c.i32Const(MAX_ARRAY_LENGTH);
    c.end();
    c.localSet(SHOWN);
    c.i32Const(0);
    c.localSet(I);
    c.block();
    c.loop();
    c.localGet(I);
    c.localGet(SHOWN);
    c.i32GeS();
    c.brIf(1);
    c.localGet(AB);
    c.localGet(I);
    c.f64ConvertI32U();
    c.call(this.deps.bytesGet());
    c.call(this.deps.f64ToStr());
    c.i32Const(1); // isNum: every byte element is a number
    c.call(this.entry());
    c.localGet(I);
    c.i32Const(1);
    c.i32Add();
    c.localSet(I);
    c.br(0);
    c.end();
    c.end();
    c.localGet(N);
    c.i32Const(MAX_ARRAY_LENGTH);
    c.i32GtS();
    c.localSet(MORE);
    c.localGet(MORE);
    c.ifVoid();
    c.localGet(N);
    c.i32Const(MAX_ARRAY_LENGTH);
    c.i32Sub();
    c.f64ConvertI32S();
    c.call(this.moreItems());
    c.i32Const(1); // the first-dropped element is numeric too
    c.call(this.entry());
    c.end();
    c.localGet(BASE);
    this.deps.lit(c, "[");
    this.deps.lit(c, "]");
    deeper();
    c.i32Const(1); // arrayExtras: grid grouping applies
    c.localGet(MORE);
    c.call(this.end());
    c.end(); // interrupted-check ifResult
    c.end(); // depth-cutoff ifResult
    c.end(); // N===0 ifResult
    c.end(); // isBuffer ifResult
    c.return_();
  });
}
