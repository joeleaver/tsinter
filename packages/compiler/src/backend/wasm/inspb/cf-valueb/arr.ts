/* cfValue's ARR arm (inspb/cf-value.ts runs it after bytes.ts). */
import { emitCfItem } from "../../inspect-arr-items.js";
import { DK } from "../../dynb/layout.js";
import { ASSERT_RENDER_DEPTH_OPTION } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { CfValueFrame } from "./frame.js";

/** ARR: the cycle trap, the empty and elided forms, then one item per line. */
export function emitArrArm(this: InspectBuilder, f: CfValueFrame): void {
  const { c, dyn, D, INDENT, RT, K, AVEC, ALEN, AI, AJ, putLit, putc, spaces } = f;
  // ARR — empty checked before the depth gate (MEASURED, A.2).
  c.localGet(K);
  c.i32Const(DK.ARR);
  c.i32Eq();
  c.ifVoid();
  // CLAIM 0 (A.6, increment 23 P2b): a NAMED cycle trap. Re-entering
  // a value already on the CURRENT render path (the shared seen
  // stack cfValue and the console.log walker's own protocol both
  // use, never active on the same native stack at once) traps
  // loudly instead of recursing forever or silently degrading
  // through depth elision — a cyclic operand is a DIFFERENT shape
  // than a merely-very-deep one, and gets a different, honest
  // answer. Pushed here, popped on EVERY exit below (B.4's own
  // discipline, one level up). Named on stderr (S058's own amended
  // reach statement, memo-rows ruling): `deps.namedTrap` prints
  // "Uncaught " + this text via S007's shared reporter and traps —
  // UNCATCHABLE, never a bare `unreachable`.
  c.localGet(D);
  c.call(this.cfSeenCheck());
  c.ifVoid();
  this.deps.fence(c, (x) => this.deps.lit(x, "cfValue: cyclic value encountered while rendering an assert.eqDyn failure message (SEMANTICS.md S058)"));
  c.end();
  c.localGet(D);
  c.call(this.seenPush());
  dyn.arrPayload(c, (x) => x.localGet(D));
  c.localSet(AVEC);
  dyn.arrLen(c, (x) => x.localGet(AVEC));
  c.localSet(ALEN);
  c.localGet(ALEN);
  c.i32Eqz();
  c.ifVoid();
  putLit("[]");
  c.call(this.cfSeenPop());
  c.return_();
  c.end();
  c.localGet(RT);
  c.i32Const(ASSERT_RENDER_DEPTH_OPTION);
  c.i32GtS();
  c.ifVoid();
  putLit("[Array]");
  c.call(this.cfSeenPop());
  c.return_();
  c.end();
  putc("[");
  c.i32Const(0);
  c.localSet(AI);
  c.block();
  c.loop();
  c.localGet(AI);
  c.localGet(ALEN);
  c.i32GeS();
  c.brIf(1);
  putc("\n");
  spaces(() => {
    c.localGet(INDENT);
    c.i32Const(2);
    c.i32Add();
  });
  emitCfItem(this.arrItemsDeps(), { c, V: AVEC, N: ALEN, I: AI, J: AJ }, () => {
    dyn.arrHas(c, (x) => x.localGet(AVEC), (x) => x.localGet(AI));
    c.localGet(INDENT);
    c.i32Const(2);
    c.i32Add();
    c.localGet(RT);
    c.i32Const(1);
    c.i32Add();
    c.call(this.cfValue());
  });
  c.localGet(AI);
  c.i32Const(1);
  c.i32Add();
  c.localGet(ALEN);
  c.i32Ne();
  c.ifVoid();
  putc(",");
  c.end();
  c.localGet(AI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(AI);
  c.br(0);
  c.end();
  c.end();
  putc("\n");
  spaces(() => c.localGet(INDENT));
  putc("]");
  c.call(this.cfSeenPop());
  c.return_();
  c.end();
}
