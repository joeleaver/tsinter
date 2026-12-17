/* Assembler part: throwing. The Error a dyn `%error` object stands for
 * (fromDyn), a thrown value's dispatch on its static type, and the
 * X509Certificate parse failure.
 *
 * Installed on Assembler.prototype by installPart (emitter.ts). */
import { CI_PRE, CLASS_VT } from "../../classes.js";
import { DK, DYN_KIND, DYN_NUM, DYN_REF } from "../../dynb/layout.js";
import { PEM_ASN1, PEM_ASN1_FIELD_MISSING, PEM_ASN1_HEADER, PEM_ASN1_TOO_LONG, PEM_ASN1_WRONG_TAG, PEM_BAD_BASE64, PEM_BAD_END_LINE, PEM_NONCANON, PEM_TRAILING, PEM_UNSUPPORTED } from "../../tls-x509b/codes.js";
import { X509_BAD_TIME, X509_NO_START } from "../../crypto.js";
import { emitFlatCast } from "../../stringsb/flat.js";
import { Code } from "../../code.js";
import { I32, type ValType } from "../../module.js";
import type { WExpr } from "../../smb/wir.js";
import { EXC_F64, EXC_BOOL, EXC_STR, EXC_REF, EXC_OBJ, EQ_HEAP } from "../consts/layout.js";
import { FOREIGN_ERROR_TAG } from "../consts/surfaces.js";
import type { Assembler } from "../../emitter.js";
import type { PartMethods } from "../../../../partial-class/install-part.js";

export const errorsThrowPart = {
  /** %w.err.fromDyn(d) → the Error a dyn `%error` object stands for —
   * `scr_error_from_dyn` ported, the extraction half of fromError. A box
   * that came from a real error answers THAT instance (the shared
   * identity cache, so an error crossing out and back compares `===`); an
   * ALIEN `%error` object (one a program spelled itself — S025) rebuilds
   * an error from its name/message/code, the class chosen by the name as
   * C chooses it, and ENTERS the cache so its next crossing answers the
   * same box. The caller has already confirmed an OBJ carrying the
   * marker. */
  errFromDynHelper(): number {
    if (this.errFromDynFunc !== null) return this.errFromDynFunc;
    const dyn = this.dyn;
    const dynT = dyn.dynT();
    const exc = this.exc();
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([dyn.dynRef()], [errRef]), "%w.err.fromDyn");
    this.errFromDynFunc = idx;
    const c = new Code();
    const E = 1;
    const O = 2;
    const N = 3;
    const M = 4;
    const CD = 5;
    const V = 6;
    c.localGet(0);
    c.call(dyn.toError());
    c.localTee(E);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(E);
    c.return_();
    c.end();
    dyn.objPayload(c, (x) => x.localGet(0));
    c.localSet(O);
    // A member reads as a string only when it IS one (C's kind tests).
    const strMember = (key: string, into: number): void => {
      c.localGet(O);
      this.pushStrLitInto(c, key);
      c.call(dyn.objGet());
      c.localTee(V);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(V);
      c.structGet(dynT, DYN_KIND);
      c.i32Const(DK.STR);
      c.i32Eq();
      c.end();
      c.ifResult(this.strRef);
      c.localGet(V);
      c.structGet(dynT, DYN_REF);
      emitFlatCast(c, this.strType);
      c.else_();
      c.refNull(this.strType);
      c.end();
      c.localSet(into);
    };
    strMember("name", N);
    strMember("message", M);
    strMember("code", CD);
    // The class by name, then the builtin default name for a nameless one.
    // GH #141: a plain Error rebuilt from a marker-carrying object carries
    // the foreign tag (its `constructor` is not Error's in Node).
    const build = (className: string, lib: string): void => {
      c.globalGet(className === "%Error" ? this.classes.vtAliasGlobal("%Error", FOREIGN_ERROR_TAG) : this.classes.vtGlobal(className));
      c.localGet(N);
      c.refIsNull();
      c.ifResult(this.strRef);
      this.pushStrLitInto(c, lib);
      c.else_();
      c.localGet(N);
      c.end();
      c.localGet(M);
      c.refIsNull();
      c.ifResult(this.strRef);
      this.pushStrLitInto(c, "");
      c.else_();
      c.localGet(M);
      c.end();
      c.localGet(CD);
      c.refNull(EQ_HEAP); // ERR_BOX (GH #146)
      c.structNew(exc.errT);
      c.localSet(E);
    };
    const named = (lib: string): void => {
      c.localGet(N);
      c.refIsNull();
      c.ifResult(I32);
      c.i32Const(0);
      c.else_();
      c.localGet(N);
      this.pushStrLitInto(c, lib);
      c.call(this.strEqHelper());
      c.end();
    };
    named("TypeError");
    c.ifVoid();
    build("%TypeError", "TypeError");
    c.else_();
    named("RangeError");
    c.ifVoid();
    build("%RangeError", "RangeError");
    c.else_();
    named("SyntaxError");
    c.ifVoid();
    build("%SyntaxError", "SyntaxError");
    c.else_();
    build("%Error", "Error");
    c.end();
    c.end();
    c.end();
    c.localGet(E);
    c.localGet(0);
    c.call(dyn.errCachePut());
    c.localGet(E);
    this.mb.setBody(
      idx,
      [errRef, dyn.objRef(), this.strRef, this.strRef, this.strRef, dyn.dynRef()],
      c.bytes(),
    );
    return idx;
  },

  /** %w.err.throwDyn(d) — fill the cell from a DYNAMIC value, as the same
   * value thrown with its static type fills it. The caller emits the
   * unwind.
   *
   * GH #200: a dyn holding an Error (an `unknown` caught earlier and
   * rethrown, a stored rejection reason) must reach the catch as the Error
   * it is — EXC_OBJ with its class interval, exactly what `throw err` of an
   * Error-typed value writes — or `e instanceof Error` answers false and
   * `(e as Error)` fails its checked cast. toError reads the encoding's own
   * error back (no copy), so the catch's caughtToDyn hands the SAME dyn
   * back (`e === u` holds). GH #683: likewise a number, a string and a
   * boolean fill their own kinds, or `typeof e === "string"` on the catch
   * binding answers false. Anything else keeps the generic ref slot. */
  throwDynHelper(): number {
    if (this.throwDynFunc !== null) return this.throwDynFunc;
    const exc = this.exc();
    const dynRef = this.dyn.dynRef();
    const dynT = this.dyn.dynT();
    const errInfo = this.classInfo("%Error", undefined);
    if (errInfo === null) throw new Error("wasm emitter bug: %Error has no shape for a dynamic throw");
    const errRef: ValType = { kind: "ref", nullable: true, typeIndex: exc.errT };
    const idx = this.mb.declareFunc(this.mb.funcType([dynRef], []), "%w.err.throwDyn");
    this.throwDynFunc = idx;
    const c = new Code();
    const E = 1;
    const K = 2;
    c.localGet(0);
    c.call(this.dyn.toError());
    c.localTee(E);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(E);
    c.structGet(errInfo.struct, CLASS_VT);
    c.structGet(this.classes.ci(), CI_PRE);
    c.globalSet(exc.preG);
    c.localGet(E);
    c.globalSet(exc.refG);
    c.i32Const(EXC_OBJ);
    c.globalSet(exc.kindG);
    c.return_();
    c.end();
    c.localGet(0);
    c.structGet(dynT, DYN_KIND);
    c.localSet(K);
    const scalar = (dynKind: number, excKind: number): void => {
      c.localGet(K);
      c.i32Const(dynKind);
      c.i32Eq();
      c.ifVoid();
      c.localGet(0);
      c.structGet(dynT, DYN_NUM);
      c.globalSet(exc.f64G);
      c.i32Const(excKind);
      c.globalSet(exc.kindG);
      c.return_();
      c.end();
    };
    scalar(DK.NUM, EXC_F64);
    scalar(DK.BOOL, EXC_BOOL);
    c.localGet(K);
    c.i32Const(DK.STR);
    c.i32Eq();
    c.ifVoid();
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    c.globalSet(exc.refG);
    c.i32Const(EXC_STR);
    c.globalSet(exc.kindG);
    c.return_();
    c.end();
    c.localGet(0);
    c.globalSet(exc.refG);
    c.i32Const(EXC_REF);
    c.globalSet(exc.kindG);
    this.mb.setBody(idx, [errRef, I32], c.bytes());
    return idx;
  },

  /** Does the module throw a value the cell can hold only by a bare
   * reference (emitThrowValue's default arm, or a class instance that is no
   * Error)? */
  erasedThrowsLive(): boolean {
    return (this.erasedThrowsMemo ??= this.irNodeReachable(this.mod, (rec) => {
      const thrown = rec["kind"] === "throw" ? rec["value"] : rec["kind"] === "genResume" && rec["mode"] === "throw" ? rec["arg"] : null;
      if (thrown === null || typeof thrown !== "object") return false;
      const t = (thrown as WExpr).type;
      if (t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "dyn" || t.kind === "jsval") return false;
      if (t.kind !== "object") return true;
      return !this.isErrorClass(t.className);
    }));
  },

  /** Is the class %Error or below it? */
  isErrorClass(className: string): boolean {
    const root = this.classes.meta("%Error");
    const meta = this.classes.meta(className);
    return root !== undefined && meta !== undefined && meta.pre >= root.pre && meta.pre <= root.post;
  },

  /** A caught or rejected payload about to be read dynamically that has no
   * dynamic form: the frontend throws every typed value that has one as
   * that form (frontend/lowering/stmts/throw-value.ts), so what is left is
   * a Map, a Set, an instance of a class with no view. SEMANTICS.md S022:
   * the read ends the program by name. Leaves the stack polymorphic (the
   * fence never returns). A module that throws no such value cannot arrive
   * here and carries no text. */
  emitErasedThrownFence(c: Code): void {
    if (!this.erasedThrowsLive()) {
      c.unreachable();
      return;
    }
    this.emitFenceFatal(c, (x) => this.pushStrLitInto(x,
      "reading a caught value that has no dynamic form (a thrown Map or Set, say) is not supported yet (SEMANTICS.md S022)"));
  },

  /** Evaluate a thrown value and fill the cell from its STATIC type —
   * emit-stmts.ts's scr_throw_* dispatch, ported. The kind tag writes
   * LAST (the commit). The caller emits the unwind. */
  emitThrowValue(v: WExpr): void {
    const exc = this.exc();
    const code = this.fn.code;
    const t = v.type;
    switch (t.kind) {
      case "f64":
        this.walkExpr(v);
        code.globalSet(exc.f64G);
        code.i32Const(EXC_F64);
        code.globalSet(exc.kindG);
        return;
      case "bool":
        this.walkExpr(v);
        code.f64ConvertI32U();
        code.globalSet(exc.f64G);
        code.i32Const(EXC_BOOL);
        code.globalSet(exc.kindG);
        return;
      case "string":
        this.walkExpr(v);
        code.globalSet(exc.refG);
        code.i32Const(EXC_STR);
        code.globalSet(exc.kindG);
        return;
      case "object": {
        // ANY class instance. The cell records the thrown object's
        // DYNAMIC interval position beside the payload, and THAT is what
        // makes `catch (e) { e instanceof AppError }` work: an
        // Error-typed reference can hold any subclass, so the old
        // class-id compare could not tell user subclasses apart — and a
        // class unrelated to the one being tested for simply falls
        // outside the range instead of failing a cast.
        //
        const info = this.classInfo(t.className, v.loc);
        if (info === null) {
          code.unreachable();
          return;
        }
        const ref = this.classes.ref(info);
        const o = this.acquireScratch(ref);
        this.walkExpr(v);
        code.localSet(o);
        this.emitDynamicPre(o, info);
        code.globalSet(exc.preG);
        code.localGet(o);
        code.globalSet(exc.refG);
        code.i32Const(EXC_OBJ);
        code.globalSet(exc.kindG);
        this.releaseScratch(ref, o);
        return;
      }
      case "dyn":
      case "jsval": {
        this.walkExpr(v);
        code.call(this.throwDynHelper());
        return;
      }
      default: {
        // Any other representation rides the generic ref slot: a value
        // with no dynamic form (emitErasedThrownFence says which). mapType
        // refusing is the honest gate for out-of-tier value kinds.
        const soft = this.mapType(t, v.loc);
        if (soft === null || soft.kind !== "ref") {
          this.refuse(`throw:${t.kind}`, v.loc);
          code.unreachable();
          return;
        }
        this.walkExpr(v);
        code.globalSet(exc.refG);
        code.i32Const(EXC_REF);
        code.globalSet(exc.kindG);
        return;
      }
    }
  },

  /** The X509Certificate parse's failure (crypto.ts's error global): Node's
   * PEM errors, or a named fence (SEMANTICS.md S093); then the unwind. */
  emitX509Error(): void {
    const code = this.fn.code;
    const E = this.acquireScratch(I32);
    code.globalGet(this.crypto.errGlobal());
    code.localSet(E);
    const ossl: [number, string, string][] = [
      [X509_NO_START, "error:0480006C:PEM routines::no start line", "ERR_OSSL_PEM_NO_START_LINE"],
      [PEM_BAD_BASE64, "error:04800064:PEM routines::bad base64 decode", "ERR_OSSL_PEM_BAD_BASE64_DECODE"],
      [PEM_BAD_END_LINE, "error:04800066:PEM routines::bad end line", "ERR_OSSL_PEM_BAD_END_LINE"],
      // GH #86 review: the reasons the certificate's outer header decides
      [PEM_ASN1_HEADER, "error:0680007B:asn1 encoding routines::header too long", "ERR_OSSL_ASN1_HEADER_TOO_LONG"],
      [PEM_ASN1_TOO_LONG, "error:0680009B:asn1 encoding routines::too long", "ERR_OSSL_ASN1_TOO_LONG"],
      [PEM_ASN1_WRONG_TAG, "error:068000A8:asn1 encoding routines::wrong tag", "ERR_OSSL_ASN1_WRONG_TAG"],
      [PEM_ASN1_FIELD_MISSING, "error:06800079:asn1 encoding routines::field missing", "ERR_OSSL_ASN1_FIELD_MISSING"],
    ];
    const fences: [number, string][] = [
      [PEM_ASN1, "new crypto.X509Certificate of a PEM block whose body is not a certificate's DER"],
      [PEM_UNSUPPORTED, "new crypto.X509Certificate of a PEM block with header lines, a line over 253 bytes or an empty body"],
      [PEM_NONCANON, "new crypto.X509Certificate of a certificate whose DER OpenSSL would re-encode (a non-minimal or indefinite length inside it)"],
      [PEM_TRAILING, "new crypto.X509Certificate of a PEM block with bytes after the certificate (X509_CERT_AUX trust data)"],
      [X509_BAD_TIME, "X509Certificate.validFrom / validTo of a time that is not a canonical RFC 5280 UTCTime or GeneralizedTime"],
    ];
    for (const [k, msg, errCode] of ossl) {
      code.localGet(E);
      code.i32Const(k);
      code.i32Eq();
      this.openIf();
      this.emitSetCellErrorLit("%Error", "Error", msg, errCode);
      this.emitUnwind();
      this.close();
    }
    for (const [k, what] of fences) {
      code.localGet(E);
      code.i32Const(k);
      code.i32Eq();
      this.openIf();
      this.emitFenceFatal(this.fn.code, (fc) => this.pushStrLitInto(fc, `${what} is not supported yet (SEMANTICS.md S093)`), null);
      this.emitUnwind();
      this.close();
    }
    this.releaseScratch(I32, E);
    code.unreachable();
  },
} satisfies ThisType<Assembler> & PartMethods;

declare module "../../emitter.js" {
  interface Assembler {
    errFromDynHelper: (typeof errorsThrowPart)["errFromDynHelper"];
    throwDynHelper: (typeof errorsThrowPart)["throwDynHelper"];
    emitErasedThrownFence: (typeof errorsThrowPart)["emitErasedThrownFence"];
    erasedThrowsLive: (typeof errorsThrowPart)["erasedThrowsLive"];
    isErrorClass: (typeof errorsThrowPart)["isErrorClass"];
    emitThrowValue: (typeof errorsThrowPart)["emitThrowValue"];
    emitX509Error: (typeof errorsThrowPart)["emitX509Error"];
  }
}
