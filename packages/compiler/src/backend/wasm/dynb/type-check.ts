/* DynBuilder part: the checked-dynamic exit's type check: the specific
 * type, the path's rendering, and the failure.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { emitFlatCast } from "../stringsb/flat.js";
import { emitLinkedBytesText } from "../dyn-arg-type.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import { F64, I32 } from "../module.js";
import {
  DK,
  DYN_KIND,
  DYN_NUM,
  DYN_REF,
  PATH_PARENT,
  PATH_KEY,
  PATH_INDEX,
  OBJ_PROTO,
  BYTES_PAYLOAD_IS_BUFFER,
} from "./layout.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynTypeCheckPart = {
  /** %w.dyn.specificType(d) → the ERR_INVALID_ARG_TYPE "Received ..."
   * clause, `determineSpecificType` (internal/errors.js) ported verbatim
   * — board #26, `error.argTypeThrow`'s renderer. A NULL box answers
   * "undefined" (kindName's own missing-member convention); this
   * function is never actually fed one — `got` is always an evaluated
   * expression — but the guard costs nothing and matches the template.
   *
   * Two of Node's switch arms are UNREACHABLE through this representation
   * and are not built: `bigint` and `symbol` have no DK kind at all (this
   * tier boxes neither), so no dyn value can ever carry one in. A class
   * instance never reaches here as an OBJ either — `emitDynFromBody`'s
   * object case refuses BY NAME for any class not rooted in `%Error`,
   * before `argTypeThrow`'s libCall node is even built — so OBJ here is
   * always a plain record, which is always "an instance of Object".
   *
   * HANDLE and JSVAL fall to the trailing BARE `unreachable` — no name,
   * code, or message, unlike `refuse`'s diagnosed refusals elsewhere in
   * this file; there is nothing to grep. kindName() answers JSVAL "an
   * island value" for ITS OWN consumer (checkFail's message, an already-
   * approximate internal diagnostic with no Node scenario to match in the
   * first place) — but THIS function feeds a message the corpus compares
   * to live Node byte-for-byte, and neither kind has a Node-exact answer
   * to target: no real TS source Node also compiles can hand either one
   * to this libCall's `got`. No Node-exact render, no approximation — the
   * trap is the loud answer, not a placeholder. */
  specificType(): number {
    return this.cached("specificType", [this.dynRef()], [this.deps.strRef()], (idx) => {
      const dynT = this.dynT();
      const c = new Code();
      const K = 1;
      const NUMV = 2;
      const S = 3;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "undefined");
      c.return_();
      c.end();
      emitLinkedBytesText(this, c);
      c.localGet(0);
      c.structGet(dynT, DYN_KIND);
      c.localSet(K);
      this.symArm(c, K, () => {
        this.deps.lit(c, "type symbol (");
        this.symPayload(c, 0);
        c.call(this.deps.sym!.toStr());
        c.call(this.deps.concat());
        this.deps.lit(c, ")");
        c.call(this.deps.concat());
      });
      this.bigArm(c, K, () => { this.deps.lit(c, "type bigint ("); this.bigPayload(c, 0); c.call(this.deps.big!.toStr10()); c.call(this.deps.concat()); this.deps.lit(c, "n)"); c.call(this.deps.concat()); });
      this.arm(c, K, [DK.NULL], () => this.deps.lit(c, "null"));
      this.arm(c, K, [DK.UNDEF], () => this.deps.lit(c, "undefined"));
      this.arm(c, K, [DK.ARR], () => this.deps.lit(c, "an instance of Array"));
      this.arm(c, K, [DK.OBJ], () => {
        if (this.builtinObjsLive) {
          // An opaque container stand-in names its class (board #218). K
          // is free: this arm returns.
          this.objPayload(c, (x) => x.localGet(0));
          c.structGet(this.objT(), OBJ_PROTO);
          c.localSet(K);
          this.pushByBuiltinProto(c, K, (name) => `an instance of ${name}`, (x) => this.deps.lit(x, "an instance of Object"));
        } else {
          this.deps.lit(c, "an instance of Object");
        }
      });
      this.arm(c, K, [DK.PROMISE], () => this.deps.lit(c, "an instance of Promise"));
      this.arm(c, K, [DK.BOOL], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.f64Const(0);
        c.f64Ne();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "type boolean (true)");
        c.else_();
        this.deps.lit(c, "type boolean (false)");
        c.end();
      });
      this.arm(c, K, [DK.NUM], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_NUM);
        c.localSet(NUMV);
        // `value === 0` catches BOTH zeros; `1 / value` sorts them the
        // same way Node's own check does (`-0` divides to `-Infinity`).
        c.localGet(NUMV);
        c.f64Const(0);
        c.f64Eq();
        c.ifVoid();
        c.f64Const(1);
        c.localGet(NUMV);
        c.f64Div();
        c.f64Const(Number.NEGATIVE_INFINITY);
        c.f64Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "type number (-0)");
        c.else_();
        this.deps.lit(c, "type number (0)");
        c.end();
        c.return_();
        c.end();
        // `value !== value` — NaN is the only f64 that fails self-equality.
        c.localGet(NUMV);
        c.localGet(NUMV);
        c.f64Ne();
        c.ifVoid();
        this.deps.lit(c, "type number (NaN)");
        c.return_();
        c.end();
        c.localGet(NUMV);
        c.f64Const(Number.POSITIVE_INFINITY);
        c.f64Eq();
        c.ifVoid();
        this.deps.lit(c, "type number (Infinity)");
        c.return_();
        c.end();
        c.localGet(NUMV);
        c.f64Const(Number.NEGATIVE_INFINITY);
        c.f64Eq();
        c.ifVoid();
        this.deps.lit(c, "type number (-Infinity)");
        c.return_();
        c.end();
        this.deps.lit(c, "type number (");
        c.localGet(NUMV);
        c.call(this.deps.f64ToStr());
        c.call(this.deps.concat());
        this.deps.lit(c, ")");
        c.call(this.deps.concat());
      });
      this.arm(c, K, [DK.STR], () => {
        c.localGet(0);
        c.structGet(dynT, DYN_REF);
        emitFlatCast(c, this.deps.strType());
        c.localSet(S);
        // `value.length > 28 && (value = value.slice(0, 25) + "...")` —
        // the quote check below runs on this (possibly truncated) value,
        // exactly Node's order, never the original.
        c.localGet(S);
        c.arrayLen();
        c.i32Const(28);
        c.i32GtU();
        c.ifVoid();
        c.localGet(S);
        c.f64Const(0);
        c.f64Const(25);
        c.call(this.deps.strSlice());
        this.deps.lit(c, "...");
        c.call(this.deps.concat());
        c.localSet(S);
        c.end();
        c.localGet(S);
        this.deps.lit(c, "'");
        c.f64Const(0);
        c.call(this.deps.strIndexOf());
        c.f64Const(-1);
        c.f64Eq();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "type string ('");
        c.localGet(S);
        c.call(this.deps.concat());
        this.deps.lit(c, "')");
        c.call(this.deps.concat());
        c.else_();
        this.deps.lit(c, "type string (");
        c.localGet(S);
        c.call(this.deps.jsonQuoteStr());
        c.call(this.deps.concat());
        this.deps.lit(c, ")");
        c.call(this.deps.concat());
        c.end();
      });
      this.arm(c, K, [DK.FUNC], () => {
        this.deps.lit(c, "function ");
        // errors.js's `value.name`: a read, so a redefined name shows
        c.localGet(0);
        c.call(this.fnNameProp());
        c.localTee(S);
        c.refIsNull();
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "");
        c.else_();
        c.localGet(S);
        c.end();
        c.call(this.deps.concat());
      });
      this.arm(c, K, [DK.BYTES], () => {
        if (this.deps.bytesMethods !== undefined) {
          c.localGet(0);
          c.structGet(dynT, DYN_REF);
          c.refTest(dataViewPayloadT(this));
          c.ifVoid();
          this.deps.lit(c, "an instance of DataView");
          c.return_();
          c.end();
        }
        this.bytesPayload(c, (x) => x.localGet(0));
        c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        c.ifResult(this.deps.strRef());
        this.deps.lit(c, "an instance of Buffer");
        c.else_();
        this.deps.lit(c, "an instance of Uint8Array");
        c.end();
      });
      // HANDLE and JSVAL are what's left — see the header note. INC-29
      // U1: a node:net handle is determineSpecificType's "an instance of
      // <constructor name>".
      if (this.deps.handle !== undefined) {
        this.arm(c, K, [DK.HANDLE], () => this.handleClassName(c, () => c.localGet(0), "an instance of "));
      }
      c.unreachable();
      this.mb.setBody(idx, [I32, F64, this.deps.strRef()], c.bytes());
    });
  },

  /** %w.dyn.pathRender(p) → the failure path, `scr_dyn_path_render`'s
   * grammar: `$` at the root, `.key` per object step, `[idx]` per array
   * step, rendered outermost-first by recursing into the parent. */
  pathRender(): number {
    return this.cached("pathRender", [this.pathRef()], [this.deps.strRef()], (idx) => {
      const pathT = this.pathT();
      const c = new Code();
      const HEAD = 1;
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      this.deps.lit(c, "$");
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(pathT, PATH_PARENT);
      c.call(idx); // the parent renders first
      c.localSet(HEAD);
      c.localGet(0);
      c.structGet(pathT, PATH_KEY);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(HEAD);
      this.deps.lit(c, ".");
      c.call(this.deps.concat());
      c.localGet(0);
      c.structGet(pathT, PATH_KEY);
      c.call(this.deps.concat());
      c.return_();
      c.end();
      c.localGet(HEAD);
      this.deps.lit(c, "[");
      c.call(this.deps.concat());
      c.localGet(0);
      c.structGet(pathT, PATH_INDEX);
      c.f64ConvertI32U(); // C's "%zu" — indices are non-negative
      c.call(this.deps.f64ToStr());
      c.call(this.deps.concat());
      this.deps.lit(c, "]");
      c.call(this.deps.concat());
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  },

  /** %w.dyn.checkFail(path, want, got) — `scr_dyn_check_fail`: render
   * "expected <want> at <path>, got <kind>" and END the program at that
   * fence (GH #86 review, SEMANTICS.md S122: a check Node never makes).
   * Never returns; the callers' unwinds after it are dead code. */
  checkFail(): number {
    return this.cached("checkFail", [this.pathRef(), this.deps.strRef(), this.dynRef()], [], (idx) => {
      const c = new Code();
      const MSG = 3;
      const concat = this.deps.concat();
      this.deps.lit(c, "expected ");
      c.localGet(1);
      c.call(concat);
      this.deps.lit(c, " at ");
      c.call(concat);
      c.localGet(0);
      c.call(this.pathRender());
      c.call(concat);
      this.deps.lit(c, ", got ");
      c.call(concat);
      c.localGet(2);
      c.call(this.kindName());
      c.call(concat);
      c.localSet(MSG);
      // GH #86 review (SEMANTICS.md S122): a check Node never makes — the
      // checked-dynamic boundary's mismatch ENDS the program.
      this.deps.fence(c, (w) => w.localGet(MSG), "SC1100");
      this.mb.setBody(idx, [this.deps.strRef()], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    specificType: (typeof dynTypeCheckPart)["specificType"];
    pathRender: (typeof dynTypeCheckPart)["pathRender"];
    checkFail: (typeof dynTypeCheckPart)["checkFail"];
  }
}
