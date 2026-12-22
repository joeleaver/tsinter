/* cfValue's BYTES arm (inspb/cf-value.ts runs it after func.ts). */
import { BYTES_PAYLOAD_IS_BUFFER, DK } from "../../dynb/layout.js";
import { ASSERT_RENDER_DEPTH_OPTION } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { CfValueFrame } from "./frame.js";

/** BYTES: the empty and elided forms, then one byte per line. */
export function emitBytesArm(this: InspectBuilder, f: CfValueFrame): void {
  const { c, dyn, D, INDENT, RT, K, BREF, ISBUF, BLEN, BI, NULLED, putLit, putc, spaces } = f;
  /** Writes `plain`, or runs `nulled` where the prototype is now null. */
  const putNulled = (plain: string, nulled: () => void): void => {
    if (NULLED === null) {
      putLit(plain);
      return;
    }
    c.localGet(NULLED);
    c.ifVoid();
    nulled();
    c.else_();
    putLit(plain);
    c.end();
  };
  // BYTES — the isBuffer prototype gate, then content (A.2). EMPTY
  // is checked before the depth gate (matching ARR's own MEASURED
  // order — emptyarr1001 "a: []" — generalized here to BYTES/OBJ by
  // structural analogy, since real Node cannot reach rt=1001 via
  // ordinary nesting on this build to re-confirm it directly; see
  // ASSERT_RENDER_DEPTH_OPTION's own comment).
  c.localGet(K);
  c.i32Const(DK.BYTES);
  c.i32Eq();
  c.ifVoid();
  dyn.bytesPayloadBytes(c, (x) => x.localGet(D));
  c.localSet(BREF);
  dyn.bytesPayload(c, (x) => x.localGet(D));
  c.structGet(dyn.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
  if (NULLED !== null) {
    // With NULLED, the prototype is null (GH #914): a Uint8Array to Node,
    // whatever it was.
    c.localGet(NULLED);
    c.i32Eqz();
    c.i32And();
  }
  c.localSet(ISBUF);
  c.localGet(BREF);
  c.call(this.deps.bytesLen());
  c.i32TruncF64S();
  c.localSet(BLEN);
  c.localGet(BLEN);
  c.i32Eqz();
  c.ifVoid();
  c.localGet(ISBUF);
  c.ifVoid();
  putLit("Buffer(0) [Uint8Array] []");
  c.else_();
  putNulled("Uint8Array(0) []", () => {
    putLit("[Uint8Array(0): null prototype] [\n");
    spaces(() => {
      c.localGet(INDENT);
      c.i32Const(2);
      c.i32Add();
    });
    putc("\n");
    spaces(() => c.localGet(INDENT));
    putc("]");
  });
  c.end();
  c.return_();
  c.end();
  c.localGet(RT);
  c.i32Const(ASSERT_RENDER_DEPTH_OPTION);
  c.i32GtS();
  c.ifVoid();
  c.localGet(ISBUF);
  c.ifVoid();
  putLit("[Buffer]");
  c.else_();
  putNulled("[Uint8Array]", () => putLit("[Uint8Array: null prototype]"));
  c.end();
  c.return_();
  c.end();
  c.localGet(ISBUF);
  c.ifVoid();
  putLit("Buffer(");
  c.else_();
  putNulled("Uint8Array(", () => putLit("[Uint8Array("));
  c.end();
  c.localGet(BLEN);
  c.f64ConvertI32S();
  c.call(this.deps.inspF64());
  c.call(this.ibPuts());
  putNulled(")", () => putLit("): null prototype]"));
  c.localGet(ISBUF);
  c.ifVoid();
  putLit(" [Uint8Array]");
  c.end();
  putLit(" [");
  c.i32Const(0);
  c.localSet(BI);
  c.block();
  c.loop();
  c.localGet(BI);
  c.localGet(BLEN);
  c.i32GeS();
  c.brIf(1);
  putc("\n");
  spaces(() => {
    c.localGet(INDENT);
    c.i32Const(2);
    c.i32Add();
  });
  c.localGet(BREF);
  c.localGet(BI);
  c.f64ConvertI32S();
  c.call(this.deps.bytesGet());
  c.call(this.deps.inspF64());
  c.call(this.ibPuts());
  c.localGet(BI);
  c.i32Const(1);
  c.i32Add();
  c.localGet(BLEN);
  c.i32Ne();
  c.ifVoid();
  putc(",");
  c.end();
  c.localGet(BI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(BI);
  c.br(0);
  c.end();
  c.end();
  putc("\n");
  spaces(() => c.localGet(INDENT));
  putc("]");
  c.return_();
  c.end();
}
