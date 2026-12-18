/* cfValue's FUNC arm (inspb/cf-value.ts runs it after scalars.ts). */
import { emitFlatCast } from "../../stringsb/flat.js";
import { DK, DYN_REF, FN_CLOS } from "../../dynb/layout.js";
import { ASSERT_RENDER_DEPTH_OPTION } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { CfValueFrame } from "./frame.js";

/** FUNC: the bracketed name, plus the sorted property block when the
 * function has own enumerable properties. */
export function emitFuncArm(this: InspectBuilder, f: CfValueFrame): void {
  const {
    c, dyn, dynT, D, INDENT, RT, K, FNM, FCLOS, FENTS, FVEC, FLEN, FI, FPAIR, FPP, FMARK, FSTRARR, FSJ, FSIDX, FSTMP,
    putLit, putc, spaces,
  } = f;
  // FUNC — P4/board #98: name = keyGet(d,"name",0) (tables THEN
  // FN_NAME's fallback — the SAME ONE-helper precedence the LOG
  // renderer's own FUNC arm uses, so a REDEFINED `name` renders
  // here too), plus an optional SORTED, multi-line property block
  // for the ENUMERABLE own properties (H-4) — compact:false+sorted,
  // laid out through the SAME sort/emit pipeline the OBJ arm (obj.ts)
  // uses (A.4's own ndse-51 proof: the sort compares full rendered
  // lines, not keys alone), fed by objWalk's pairs instead of a raw
  // $entry array.
  c.localGet(K);
  c.i32Const(DK.FUNC);
  c.i32Eq();
  c.ifVoid();
  c.localGet(D);
  this.deps.lit(c, "name");
  c.i32Const(0);
  c.call(dyn.keyGet());
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, this.deps.strType());
  c.localSet(FNM);

  c.localGet(D);
  c.i32Const(2); // Object.entries mode
  c.call(dyn.objWalk());
  c.localSet(FENTS);
  dyn.arrPayload(c, (x) => x.localGet(FENTS));
  c.localSet(FVEC);
  dyn.arrLen(c, (x) => x.localGet(FVEC));
  c.localSet(FLEN);

  // No own enumerable properties: the base alone — CURRENT
  // BEHAVIOUR, unchanged, no cycle tracking either (MEASURED: a
  // non-enumerable self-reference never surfaces a cycle at all,
  // the same finding the LOG renderer's own arm carries — Node's
  // real walker never visits a hidden property either).
  c.localGet(FLEN);
  c.i32Eqz();
  c.ifVoid();
  // GH #156: the header names the function's kind.
  putLit("[");
  c.localGet(D);
  c.call(this.fnKind());
  c.call(this.ibPuts());
  c.localGet(FNM);
  c.arrayLen();
  c.i32Eqz();
  c.ifVoid();
  putLit(" (anonymous)]");
  c.else_();
  putLit(": ");
  c.localGet(FNM);
  c.call(this.ibPuts());
  putLit("]");
  c.end();
  c.return_();
  c.end();

  // A function WITH own enumerable properties joins the SAME named
  // cycle-trap discipline (A.6) ARR/OBJ use, keyed on FN_CLOS — NOT
  // the dyn box, which is not stable across two boxings of the same
  // function (SITE A's own reason for keying its table on FN_CLOS
  // applies to this identity check identically).
  dyn.fnPayload(c, (x) => x.localGet(D));
  c.structGet(dyn.fnT(), FN_CLOS);
  dyn.pushFnIdent(c);
  c.localSet(FCLOS);
  c.localGet(FCLOS);
  c.call(this.cfSeenCheck());
  c.ifVoid();
  this.deps.fence(c, (x) => this.deps.lit(x, "cfValue: cyclic value encountered while rendering an assert.eqDyn failure message (SEMANTICS.md S058)"));
  c.end();
  c.localGet(FCLOS);
  c.call(this.seenPush());

  c.localGet(RT);
  c.i32Const(ASSERT_RENDER_DEPTH_OPTION);
  c.i32GtS();
  c.ifVoid();
  putLit("[");
  c.localGet(D);
  c.call(this.fnKind());
  c.call(this.ibPuts());
  putLit("]");
  c.call(this.cfSeenPop());
  c.return_();
  c.end();

  // Build each entry's TEXT (key + ": " + value) into its own
  // region and take it BEFORE the sort — identical discipline to
  // the OBJ arm (obj.ts).
  c.localGet(FLEN);
  c.arrayNewDefault(this.cfEntryStrArr());
  c.localSet(FSTRARR);
  c.i32Const(0);
  c.localSet(FI);
  c.block();
  c.loop();
  c.localGet(FI);
  c.localGet(FLEN);
  c.i32GeS();
  c.brIf(1);
  this.pushMark(c);
  c.localSet(FMARK);
  dyn.arrOwn(c, (x) => x.localGet(FVEC), (x) => x.localGet(FI), "pair");
  c.localSet(FPAIR);
  dyn.arrPayload(c, (x) => x.localGet(FPAIR));
  c.localSet(FPP);
  dyn.arrOwn(c, (x) => x.localGet(FPP), (x) => x.i32Const(0), "pair");
  c.structGet(dynT, DYN_REF);
  emitFlatCast(c, this.deps.strType());
  c.call(this.key());
  c.call(this.ibPuts());
  putLit(": ");
  dyn.arrOwn(c, (x) => x.localGet(FPP), (x) => x.i32Const(1), "pair");
  c.localGet(INDENT);
  c.i32Const(2);
  c.i32Add();
  c.localGet(RT);
  c.i32Const(1);
  c.i32Add();
  c.call(this.cfValue());
  c.localGet(FMARK);
  c.call(this.ibTake());
  c.localSet(FSTMP);
  c.localGet(FSTRARR);
  c.localGet(FI);
  c.localGet(FSTMP);
  c.arraySet(this.cfEntryStrArr());
  c.localGet(FI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(FI);
  c.br(0);
  c.end();
  c.end();
  // Insertion sort, IDENTICAL to the OBJ arm's own (obj.ts) (A.4's own
  // recommendation: stability is unreachable, so any deterministic
  // sort is correct and this is the smallest one).
  c.i32Const(1);
  c.localSet(FSJ);
  c.block();
  c.loop();
  c.localGet(FSJ);
  c.localGet(FLEN);
  c.i32GeS();
  c.brIf(1);
  c.localGet(FSTRARR);
  c.localGet(FSJ);
  c.arrayGet(this.cfEntryStrArr());
  c.localSet(FSTMP);
  c.localGet(FSJ);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(FSIDX);
  c.block();
  c.loop();
  c.localGet(FSIDX);
  c.i32Const(0);
  c.i32LtS();
  c.brIf(1);
  c.localGet(FSTRARR);
  c.localGet(FSIDX);
  c.arrayGet(this.cfEntryStrArr());
  c.localGet(FSTMP);
  c.call(this.deps.strCmpU16());
  c.i32Const(0);
  c.i32LeS();
  c.brIf(1);
  c.localGet(FSTRARR);
  c.localGet(FSIDX);
  c.i32Const(1);
  c.i32Add();
  c.localGet(FSTRARR);
  c.localGet(FSIDX);
  c.arrayGet(this.cfEntryStrArr());
  c.arraySet(this.cfEntryStrArr());
  c.localGet(FSIDX);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(FSIDX);
  c.br(0);
  c.end();
  c.end();
  c.localGet(FSTRARR);
  c.localGet(FSIDX);
  c.i32Const(1);
  c.i32Add();
  c.localGet(FSTMP);
  c.arraySet(this.cfEntryStrArr());
  c.localGet(FSJ);
  c.i32Const(1);
  c.i32Add();
  c.localSet(FSJ);
  c.br(0);
  c.end();
  c.end();
  // Emit: the name prefix, then the SORTED block.
  putLit("[");
  c.localGet(D);
  c.call(this.fnKind());
  c.call(this.ibPuts());
  c.localGet(FNM);
  c.arrayLen();
  c.i32Eqz();
  c.ifVoid();
  putLit(" (anonymous)] ");
  c.else_();
  putLit(": ");
  c.localGet(FNM);
  c.call(this.ibPuts());
  putLit("] ");
  c.end();
  putc("{");
  c.i32Const(0);
  c.localSet(FI);
  c.block();
  c.loop();
  c.localGet(FI);
  c.localGet(FLEN);
  c.i32GeS();
  c.brIf(1);
  putc("\n");
  spaces(() => {
    c.localGet(INDENT);
    c.i32Const(2);
    c.i32Add();
  });
  c.localGet(FSTRARR);
  c.localGet(FI);
  c.arrayGet(this.cfEntryStrArr());
  c.call(this.ibPuts());
  c.localGet(FI);
  c.i32Const(1);
  c.i32Add();
  c.localGet(FLEN);
  c.i32Ne();
  c.ifVoid();
  putc(",");
  c.end();
  c.localGet(FI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(FI);
  c.br(0);
  c.end();
  c.end();
  putc("\n");
  spaces(() => c.localGet(INDENT));
  putc("}");
  c.call(this.cfSeenPop());
  c.return_();
  c.end();
}
