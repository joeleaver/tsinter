/* InspectBuilder part: assert's recursive failure-message printer (cfValue).
 *
 * Installed on InspectBuilder.prototype by installPart (inspect.ts). */
import { Code } from "../code.js";
import { emitCfItem } from "../inspect-arr-items.js";
import { emitFlatCast } from "../stringsb/flat.js";
import {
  BYTES_PAYLOAD_IS_BUFFER,
  DK,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  ENTRY_KEY,
  ENTRY_VALUE,
  FN_CLOS,
  OBJ_ENTRIES,
  OBJ_LEN,
  OBJ_PROTO,
  OBJ_PROTO_MAP,
} from "../dynb/layout.js";
import { I32, type ValType } from "../module.js";
import { ASSERT_RENDER_DEPTH_OPTION, EQ_REF } from "./consts.js";
import type { InspectBuilder } from "../inspect.js";
import type { PartMethods } from "../assembler/install-part.js";

export const inspCfValuePart = {
  /** `%w.assert.cfValue(d, indent, rt) -> void` — increment 23 P2a's
   * dedicated recursive printer for `assert.eqDyn`'s failure message
   * (design-p2.txt A.1-A.6). Deliberately NOT inspect.ts's own layout
   * engine (`begin`/`entry`/`moreItems`/`end`, the frame stack, the
   * `<ref *N>` protocol): under assertion_error.js's `compact: false`,
   * `reduceToSingleString` collapses to a five-line layout rule with
   * BOTH grouping and single-lining dead, so threading that mode
   * through the shared layout engine would add a live branch to every
   * OTHER call site (console.log, `%o`/`%O`) for a mechanism only this
   * caller needs — design-p2.txt A.0's own verdict. What IS reused,
   * unchanged: `pushMark`/`ibPutc`/`ibPuts`/`ibSpaces`/`ibTake`/
   * `indentGlobal` (the append-buffer leaf pieces), `%w.insp.str` (the
   * string arm, INCLUDING its 10000-cap and multi-line split),
   * `%w.insp.key` (the key ladder), and `%w.strCmpU16` (the entry
   * sort comparator). `indent` is the column this value's OWN
   * continuation lines start at; `rt` is Node's own `recurseTimes`, 0
   * at the top level — the two move together in THIS design but are
   * not interchangeable (A.1: the `insp.str` handoff needs `indent`,
   * the elision gate needs `rt`).
   *
   * CYCLES — A SCOPED-DOWN DECISION FROM A.6's OWN RECOMMENDATION
   * (flagged at freeze, not silently taken): design-p2.txt A.6
   * recommends a dedicated SEEN STACK with a NAMED TRAP on re-entering
   * a value already being rendered, distinct from ordinary depth
   * elision — reach is "zero in the six" either way, since `eqDyn`
   * itself still refuses by name through the whole of P2 (H-2's
   * split: P2b, not P2a, wires the libCall), so NO compiled program
   * can reach this renderer AT ALL yet, cyclic or not. This pass
   * builds the cheaper property instead: RT alone is already a hard
   * bound on recursion (every ARR/OBJ arm increments it before
   * recursing, and the elision gate below fires by RT > 1000
   * regardless of WHY the nesting is that deep), so a genuine cycle
   * degrades to the SAME `[Object]`/`[Array]` elision text an
   * ordinary very-deep-but-finite structure would get, rather than a
   * distinct named trap — no crash, no wrong-but-silent divergence
   * from the elision path's own already-registered behavior, just a
   * COARSER signal than A.6's own ideal. The dedicated seen-stack
   * (a growable dyn-ref vector, push on ARR/OBJ entry, pop on every
   * exit — B.4's OWN discipline, one level up) is real, understood,
   * and deferred to whenever `eqDyn` actually becomes reachable (P2b
   * or later), where a cycle first becomes an observable shape rather
   * than a hypothetical one. */
  cfValue(): number {
    const dyn = this.deps.dyn();
    return this.cached("cfValue", [dyn.dynRef(), I32, I32], [], (idx) => {
      const dynT = dyn.dynT();
      const strRefT = this.deps.strRef();
      const entriesRefT: ValType = { kind: "ref", nullable: true, typeIndex: dyn.entriesArrayType() };
      const strArrRefT: ValType = { kind: "ref", nullable: true, typeIndex: this.cfEntryStrArr() };
      const D = 0;
      const INDENT = 1;
      const RT = 2;
      const K = 3;
      // local 4: unused since P4 (was FN_NAME's raw read; the FUNC arm
      // now sources its render name through keyGet — see FNM below).
      const BREF = 5;
      const ISBUF = 6;
      const BLEN = 7;
      const BI = 8;
      const AVEC = 9;
      const ALEN = 10;
      const AI = 11;
      const OP = 12;
      const ONULLP = 13;
      const OLEN = 14;
      const OENTRIES = 15;
      const OI = 16;
      const OENTRY = 17;
      const OMARK = 18;
      const OSTRARR = 19;
      const SJ = 20;
      const SIDX = 21;
      const STMP = 22;
      // P4 SITE D: the FUNC arm's own locals — a separate namespace from
      // the OBJ arm's O*/S* locals above (FUNC's entries come from
      // objWalk's [key,value] PAIRS, not a raw $entry array, so the
      // unwrapping shape differs even though the sort/emit pipeline is
      // the same one, reused).
      const FNM = 23; // the render name: keyGet(D,"name",0)
      const FCLOS = 24; // FN_CLOS — the cfSeenCheck/seenPush key
      const FENTS = 25; // objWalk's boxed ARR result
      const FVEC = 26; // FENTS unwrapped to its raw ARR payload
      const FLEN = 27;
      const FI = 28;
      const FPAIR = 29; // one [key,value] pair, as a dyn ARR value
      const FPP = 30; // FPAIR unwrapped to its raw ARR payload
      const FMARK = 31;
      const FSTRARR = 32;
      const FSJ = 33;
      const FSIDX = 34;
      const FSTMP = 35;
      const AJ = 36; // the ARR arm's hole-run end (GH #214 H1)
      const c = new Code();
      const putLit = (s: string): void => {
        this.deps.lit(c, s);
        c.call(this.ibPuts());
      };
      const putc = (ch: string): void => {
        c.i32Const(ch.charCodeAt(0));
        c.call(this.ibPutc());
      };
      const spaces = (pushN: () => void): void => {
        pushN();
        c.call(this.ibSpaces());
      };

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

      // FUNC — P4/board #98: name = keyGet(d,"name",0) (tables THEN
      // FN_NAME's fallback — the SAME ONE-helper precedence the LOG
      // renderer's own FUNC arm uses, so a REDEFINED `name` renders
      // here too), plus an optional SORTED, multi-line property block
      // for the ENUMERABLE own properties (H-4) — compact:false+sorted,
      // laid out through the SAME sort/emit pipeline the OBJ arm below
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
      // the OBJ arm below.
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
      // Insertion sort, IDENTICAL to the OBJ arm's own below (A.4's own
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
      putLit("Uint8Array(0) []");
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
      putLit("[Uint8Array]");
      c.end();
      c.return_();
      c.end();
      c.localGet(ISBUF);
      c.ifVoid();
      putLit("Buffer(");
      c.else_();
      putLit("Uint8Array(");
      c.end();
      c.localGet(BLEN);
      c.f64ConvertI32S();
      c.call(this.deps.inspF64());
      c.call(this.ibPuts());
      putLit(")");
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

      // Exhaustive over DK's 12 kinds; every arm above returns. The
      // remaining three (HANDLE, PROMISE, JSVAL) trap — A.5's own
      // recommendation, a BARE unreachable with no placeholder: none is
      // constructible on this tier reaching this call (JSVAL never,
      // 0.1; HANDLE has no producer; PROMISE's producer cannot reach
      // eqDyn — none of the six does), and a knowingly-wrong placeholder
      // string would need an S-entry to authorize a divergence that buys
      // no claim, which A.5 explicitly rejects porting C's forms for.
      c.unreachable();

      this.mb.setBody(
        idx,
        [
          I32, strRefT, this.deps.bytesRefU8(), I32, I32, I32, dyn.arrRef(), I32, I32, dyn.objRef(), I32, I32,
          entriesRefT, I32, dyn.entryRef(), I32, strArrRefT, I32, I32, strRefT,
          // P4 SITE D — the FUNC arm's own locals (FNM..FSTMP, 23-35).
          strRefT, EQ_REF, dyn.dynRef(), dyn.arrRef(), I32, I32, dyn.dynRef(), dyn.arrRef(), I32, strArrRefT, I32,
          I32, strRefT, I32,
        ],
        c.bytes(),
      );
    });
  },
} satisfies ThisType<InspectBuilder> & PartMethods;

declare module "../inspect.js" {
  interface InspectBuilder {
    cfValue: (typeof inspCfValuePart)["cfValue"];
  }
}
