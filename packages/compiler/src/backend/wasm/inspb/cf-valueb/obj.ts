/* cfValue's OBJ arm (inspb/cf-value.ts runs it after arr.ts, last). */
import { DK, ENTRY_KEY, ENTRY_VALUE, OBJ_ENTRIES, OBJ_LEN, OBJ_PROTO, OBJ_PROTO_MAP } from "../../dynb/layout.js";
import { ASSERT_RENDER_DEPTH_OPTION } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { CfValueFrame } from "./frame.js";

/** OBJ: the cycle trap, the empty and elided forms, then the sorted entries. */
export function emitObjArm(this: InspectBuilder, f: CfValueFrame): void {
  const {
    c, dyn, D, INDENT, RT, K, OP, ONULLP, OLEN, OENTRIES, OI, OENTRY, OMARK, OSTRARR, SJ, SIDX, STMP, LINKED, putLit, putc,
    spaces,
  } = f;
  /** A byte array with a replaced prototype names the class it is now an
   * instance of (GH #914). */
  const putCtor = (): void => {
    if (LINKED === null) return;
    c.localGet(LINKED);
    c.ifVoid();
    c.localGet(D);
    c.call(dyn.om.ctorName());
    c.localTee(STMP);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(STMP);
    c.call(this.ibPuts());
    putc(" ");
    c.end();
    c.end();
  };
  // OBJ — empty and null-proto forms, then the depth gate, then
  // entries (A.4's sort). Every entry's TEXT (key + ": " + value) is
  // rendered into its own region and taken BEFORE the sort — the
  // sort compares full lines, not keys (A.4's own ndse-51 proof).
  c.localGet(K);
  c.i32Const(DK.OBJ);
  c.i32Eq();
  c.ifVoid();
  dyn.classViewPrintFence(c, D, (x) => x.return_());
  // CLAIM 0 (A.6) — see the ARR arm's own comment; identical
  // discipline, the SAME shared seen stack, the SAME named trap.
  c.localGet(D);
  c.call(this.cfSeenCheck());
  c.ifVoid();
  this.deps.fence(c, (x) => this.deps.lit(x, "cfValue: cyclic value encountered while rendering an assert.eqDyn failure message (SEMANTICS.md S058)"));
  c.end();
  c.localGet(D);
  c.call(this.seenPush());
  dyn.objPayload(c, (x) => x.localGet(D));
  c.localSet(OP);
  c.localGet(OP);
  c.structGet(dyn.objT(), OBJ_PROTO);
  c.localSet(ONULLP);
  if (dyn.builtinObjsLive) {
    // Board #218: Node's diff renders a Map / WeakMap / WeakSet with
    // its class text inside the sorted entry list; not built here.
    c.localGet(ONULLP);
    c.i32Const(OBJ_PROTO_MAP);
    c.i32GeU();
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "cfValue: an untyped Map, WeakMap or WeakSet in an assert failure message is not supported yet"));
    c.end();
  }
  c.localGet(OP);
  c.structGet(dyn.objT(), OBJ_LEN);
  c.localSet(OLEN);
  c.localGet(OLEN);
  c.i32Eqz();
  c.ifVoid();
  c.localGet(ONULLP);
  dyn.protoIsNull(c);
  c.ifVoid();
  putLit("[Object: null prototype] {}");
  c.else_();
  putCtor();
  putLit("{}");
  c.end();
  c.call(this.cfSeenPop());
  c.return_();
  c.end();
  c.localGet(RT);
  c.i32Const(ASSERT_RENDER_DEPTH_OPTION);
  c.i32GtS();
  c.ifVoid();
  c.localGet(ONULLP);
  dyn.protoIsNull(c);
  c.ifVoid();
  putLit("[Object: null prototype]");
  c.else_();
  putLit("[Object]");
  c.end();
  c.call(this.cfSeenPop());
  c.return_();
  c.end();
  c.localGet(OP);
  c.structGet(dyn.objT(), OBJ_ENTRIES);
  c.localSet(OENTRIES);
  c.localGet(OLEN);
  c.arrayNewDefault(this.cfEntryStrArr());
  c.localSet(OSTRARR);
  // Build each entry's TEXT (key + ": " + value) into its own
  // region and take it — the sort below compares these full lines,
  // not keys alone (A.4's own ndse-51 proof: the VALUE participates
  // because the comparator sees the whole rendered line).
  c.i32Const(0);
  c.localSet(OI);
  c.block();
  c.loop();
  c.localGet(OI);
  c.localGet(OLEN);
  c.i32GeS();
  c.brIf(1);
  this.pushMark(c);
  c.localSet(OMARK);
  c.localGet(OENTRIES);
  c.localGet(OI);
  c.arrayGet(dyn.entriesArrayType());
  c.localSet(OENTRY);
  c.localGet(OENTRY);
  c.structGet(dyn.entryT(), ENTRY_KEY);
  c.call(this.key());
  c.call(this.ibPuts());
  putLit(": ");
  c.localGet(OENTRY);
  c.structGet(dyn.entryT(), ENTRY_VALUE); dyn.guardCell(c);
  c.localGet(INDENT);
  c.i32Const(2);
  c.i32Add();
  c.localGet(RT);
  c.i32Const(1);
  c.i32Add();
  c.call(this.cfValue());
  c.localGet(OMARK);
  c.call(this.ibTake());
  c.localSet(STMP);
  c.localGet(OSTRARR);
  c.localGet(OI);
  c.localGet(STMP);
  c.arraySet(this.cfEntryStrArr());
  c.localGet(OI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(OI);
  c.br(0);
  c.end();
  c.end();
  // Insertion sort over OSTRARR[0..OLEN) by %w.strCmpU16 — stability
  // is unreachable (two entries can only tie if their full rendered
  // texts are equal, which needs two equal keys), so any
  // deterministic sort is correct and this is the smallest one
  // (A.4's own recommendation).
  c.i32Const(1);
  c.localSet(SJ);
  c.block();
  c.loop();
  c.localGet(SJ);
  c.localGet(OLEN);
  c.i32GeS();
  c.brIf(1);
  c.localGet(OSTRARR);
  c.localGet(SJ);
  c.arrayGet(this.cfEntryStrArr());
  c.localSet(STMP);
  c.localGet(SJ);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(SIDX);
  c.block();
  c.loop();
  c.localGet(SIDX);
  c.i32Const(0);
  c.i32LtS();
  c.brIf(1);
  c.localGet(OSTRARR);
  c.localGet(SIDX);
  c.arrayGet(this.cfEntryStrArr());
  c.localGet(STMP);
  c.call(this.deps.strCmpU16());
  c.i32Const(0);
  c.i32LeS();
  c.brIf(1);
  c.localGet(OSTRARR);
  c.localGet(SIDX);
  c.i32Const(1);
  c.i32Add();
  c.localGet(OSTRARR);
  c.localGet(SIDX);
  c.arrayGet(this.cfEntryStrArr());
  c.arraySet(this.cfEntryStrArr());
  c.localGet(SIDX);
  c.i32Const(1);
  c.i32Sub();
  c.localSet(SIDX);
  c.br(0);
  c.end();
  c.end();
  c.localGet(OSTRARR);
  c.localGet(SIDX);
  c.i32Const(1);
  c.i32Add();
  c.localGet(STMP);
  c.arraySet(this.cfEntryStrArr());
  c.localGet(SJ);
  c.i32Const(1);
  c.i32Add();
  c.localSet(SJ);
  c.br(0);
  c.end();
  c.end();
  // Emit: the null-proto prefix, the braces, and every SORTED entry.
  c.localGet(ONULLP);
  c.ifVoid();
  putLit("[Object: null prototype] ");
  c.end();
  putCtor();
  putc("{");
  c.i32Const(0);
  c.localSet(OI);
  c.block();
  c.loop();
  c.localGet(OI);
  c.localGet(OLEN);
  c.i32GeS();
  c.brIf(1);
  putc("\n");
  spaces(() => {
    c.localGet(INDENT);
    c.i32Const(2);
    c.i32Add();
  });
  c.localGet(OSTRARR);
  c.localGet(OI);
  c.arrayGet(this.cfEntryStrArr());
  c.call(this.ibPuts());
  c.localGet(OI);
  c.i32Const(1);
  c.i32Add();
  c.localGet(OLEN);
  c.i32Ne();
  c.ifVoid();
  putc(",");
  c.end();
  c.localGet(OI);
  c.i32Const(1);
  c.i32Add();
  c.localSet(OI);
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
