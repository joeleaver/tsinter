/* dynV's first step (inspb/dyn-walk.ts runs it first): the kind read and the scalar arms. */
import { emitCellLabel } from "../../dyn-carried-cells.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame } from "./frame.js";

/** The kind read, the typed-array fence and the scalar arms (NULL, the getter cell,
 * SYMBOL, BIGINT, UNDEF, BOOL, NUM, STR). */
export function emitScalarArms(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, dyn, dynT, strT, strRef, D, K } = f;
  c.localGet(D);
  c.structGet(dynT, DYN_KIND);
  c.localSet(K);

  if (dyn.typedLive) {
    // Unit I: Node prints `Uint32Array(2) [ 7, 900000001 ]`; not built
    // for a typed array held in a dynamic value — refused by name.
    dyn.isTyped(c, D, K);
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "inspecting a typed array held in a dynamic value is not supported yet"));
    c.refNull(this.deps.strType());
    c.return_();
    c.end();
  }
  /* The scalar arms: no frame, no recursion, no circular state. */
  this.kindArm(c, K, [DK.NULL], () => {
    this.deps.lit(c, "null");
    c.return_();
  });
  if (dyn.accessorsLive) {
    // Unit A2: an island getter member, reached only as an entry of
    // the OBJ arm's raw walk — Node prints `[Getter]` and never runs it.
    this.kindArm(c, K, [DK.JSVAL], () => {
      if (dyn.objModelLive) {
        // Units U3 + U4: `[Getter/Setter]` / `[Setter]` too.
        c.localGet(D);
        c.call(dyn.om.cellText());
      } else if (dyn.carriedLive) {
        c.localGet(D);
        emitCellLabel(dyn, c);
      } else {
        this.deps.lit(c, "[Getter]");
      }
      c.return_();
    });
  }
  if (dyn.symLive) {
    // a symbol: `Symbol(desc)`, as inspect prints it
    this.kindArm(c, K, [DK.SYMBOL], () => {
      dyn.symPayload(c, D);
      c.call(dyn.symToStr());
      c.return_();
    });
  }
  const big = this.deps.big;
  if (big !== undefined) {
    this.kindArm(c, K, [DK.BIGINT], () => {
      c.localGet(D);
      c.structGet(dynT, DYN_REF);
      c.refCast(big.bigType());
      c.call(big.inspect());
      c.return_();
    });
  }
  this.kindArm(c, K, [DK.UNDEF], () => {
    this.deps.lit(c, "undefined");
    c.return_();
  });
  this.kindArm(c, K, [DK.BOOL], () => {
    // The flag widened into the num slot at box time (dyn.ts).
    c.localGet(D);
    c.structGet(dynT, DYN_NUM);
    c.f64Const(0);
    c.f64Ne();
    c.ifResult(strRef);
    this.deps.lit(c, "true");
    c.else_();
    this.deps.lit(c, "false");
    c.end();
    c.return_();
  });
  this.kindArm(c, K, [DK.NUM], () => {
    c.localGet(D);
    c.structGet(dynT, DYN_NUM);
    c.call(this.deps.inspF64());
    c.return_();
  });
  this.kindArm(c, K, [DK.STR], () => {
    // A dyn string INSIDE a composite quotes like any other string;
    // only the top-level %s/console.log position passes it verbatim,
    // which is `insp.dynS`'s whole job.
    c.localGet(D);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, strT);
    c.call(this.str());
    c.return_();
  });
}
