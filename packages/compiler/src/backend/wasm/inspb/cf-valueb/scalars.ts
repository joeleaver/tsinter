/* cfValue's first arms (inspb/cf-value.ts runs this step first): the kind
 * read and the leaf kinds, each answered and returned at once. */
import { emitFlatCast } from "../../stringsb/flat.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import type { InspectBuilder } from "../../inspect.js";
import type { CfValueFrame } from "./frame.js";

/** Reads the kind into K, then answers and returns for BIGINT, UNDEF, NULL,
 * BOOL, NUM and STR. */
export function emitScalarArms(this: InspectBuilder, f: CfValueFrame): void {
  const { c, dynT, D, INDENT, K, putLit } = f;
  c.localGet(D);
  c.structGet(dynT, DYN_KIND);
  c.localSet(K);

  // BIGINT: `5n`, as inspect prints it
  const big = this.deps.big;
  if (big !== undefined) {
    c.localGet(K);
    c.i32Const(DK.BIGINT);
    c.i32Eq();
    c.ifVoid();
    c.localGet(D);
    c.structGet(dynT, DYN_REF);
    c.refCast(big.bigType());
    c.call(big.inspect());
    c.call(this.ibPuts());
    c.return_();
    c.end();
  }

  // UNDEF, NULL
  c.localGet(K);
  c.i32Const(DK.UNDEF);
  c.i32Eq();
  c.ifVoid();
  putLit("undefined");
  c.return_();
  c.end();
  c.localGet(K);
  c.i32Const(DK.NULL);
  c.i32Eq();
  c.ifVoid();
  putLit("null");
  c.return_();
  c.end();

  // BOOL — the shared num slot, exact (0/1).
  c.localGet(K);
  c.i32Const(DK.BOOL);
  c.i32Eq();
  c.ifVoid();
  c.localGet(D);
  c.structGet(dynT, DYN_NUM);
  c.f64Const(0);
  c.f64Ne();
  c.ifVoid();
  putLit("true");
  c.else_();
  putLit("false");
  c.end();
  c.return_();
  c.end();

  // NUM — Number::toString via the shared %w.inspF64 (the -0 exception
  // included; numericSeparator is false so no grouping ever applies).
  c.localGet(K);
  c.i32Const(DK.NUM);
  c.i32Eq();
  c.ifVoid();
  c.localGet(D);
  c.structGet(dynT, DYN_NUM);
  c.call(this.deps.inspF64());
  c.call(this.ibPuts());
  c.return_();
  c.end();

  // STR — A.3's handoff: set indentGlobal to THIS value's own indent
  // before calling insp.str, which reads it for both the 10000-cap-
  // independent split gate and the continuation indent.
  c.localGet(K);
  c.i32Const(DK.STR);
  c.i32Eq();
  c.ifVoid();
  c.localGet(INDENT);
  c.globalSet(this.indentGlobal());
  c.localGet(D);
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, this.deps.strType());
  c.call(this.str());
  c.call(this.ibPuts());
  c.return_();
  c.end();
}
