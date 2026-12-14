/* DynBuilder part: the island's RegExp box (Unit F1): its payload, the
 * write fences that keep a RegExp's and a URL's members read-only, and
 * its keyed reads and string form.
 *
 * Installed on DynBuilder.prototype by installPart (dyn.ts). */
import { Code } from "../code.js";
import { RE_F_DYN_BOX, RE_F_LAST_INDEX } from "../regex-value.js";
import { I32 } from "../module.js";
import { DK, DYN_KIND, OBJ_PROTO_PLAIN, EQ_HEAP } from "./layout.js";
import { REGEX_ACCESSORS, REGEX_PROTO_FNS } from "./names.js";
import type { DynBuilder } from "../dyn.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const dynRegexPart = {
  /** Unit F1: `$dynObjRegex <: $dynObj` — an island RegExp: an ordinary
   * (empty) OBJ payload, so own-key surfaces answer as for any object
   * (`Object.keys`, JSON's `{}`), carrying the compiled static regex. */
  objRegexT(): number {
    if (this.objRegexType !== null) return this.objRegexType;
    const objT = this.objT();
    const held = this.deps.regex!.reType();
    this.objRegexType = this.mb.subStructType(
      "dyn:objRegex",
      [
        // A subtype repeats its supertype's fields first.
        ...this.objBaseFields(),
        // Typed by what it holds: each payload subtype is its own singleton
        // recursion group, so two subtypes of one shape would canonicalize
        // to ONE type and a ref.test could not tell a URL from a RegExp.
        { storage: { kind: "ref", nullable: true, typeIndex: held }, mutable: false },
      ],
      objT,
    );
    return this.objRegexType;
  },

  /** Box the static regex ref the caller pushes as an island RegExp: the
   * value's own box (regexBox), so a regex shared into dynamic code is
   * one dynamic value however often it crosses. */
  boxRegex(c: Code, pushRe: (c: Code) => void): void {
    pushRe(c);
    c.call(this.regexBox());
  },

  /** %w.dyn.regexBox(re) -> dyn: the box cached on the regex value
   * (regex-value.ts dynBox), built at its first crossing. The box holds
   * the SAME regex — identity and lastIndex are the typed value's. */
  regexBox(): number {
    const reT = this.deps.regex!.reType();
    return this.cached("regexBox", [{ kind: "ref", nullable: true, typeIndex: reT }], [this.dynRef()], (idx) => {
      const c = new Code();
      const B = 1;
      // A RegExp-typed slot's undefined (S119) crosses as undefined.
      c.localGet(0);
      c.refIsNull();
      c.ifVoid();
      c.globalGet(this.undefinedGlobal());
      c.return_();
      c.end();
      c.localGet(0);
      c.structGet(reT, RE_F_DYN_BOX);
      c.localTee(B);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(B);
      c.refCast(this.dynT());
      c.return_();
      c.end();
      this.boxObj(c, (x) => {
        this.pushObjBase(x, OBJ_PROTO_PLAIN, false);
        x.localGet(0);
        x.structNew(this.objRegexT());
      });
      c.localSet(B);
      c.localGet(0);
      c.localGet(B);
      c.structSet(reT, RE_F_DYN_BOX);
      c.localGet(B);
      c.refCast(this.dynT());
      this.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: EQ_HEAP }], c.bytes());
    });
  },

  /** Where island RegExps can exist: if the `$dyn` in local `d` (kind in
   * local `k`) is one, refuse the member write by name, push the enclosing
   * function's error answer and return. An island RegExp holds no own
   * members, so its readers stay exact. */
  regexWriteFence(c: Code, d: number, k: number, pushNull: (c: Code) => void): void {
    this.urlWriteFence(c, d, k, pushNull);
    if (!this.regexLive) return;
    c.localGet(k);
    c.i32Const(DK.OBJ);
    c.i32Eq();
    c.ifResult(I32);
    this.objPayload(c, (x) => x.localGet(d));
    c.refTest(this.objRegexT());
    c.else_();
    c.i32Const(0);
    c.end();
    c.ifVoid();
    this.deps.fence(c, (x) =>
      this.deps.lit(x, "assigning a member of an island RegExp is not supported yet"));
    pushNull(c);
    c.return_();
    c.end();
  },

  /** With an OBJ payload in local `o`, leaves i32: is it an island RegExp. */
  isRegexPayload(c: Code, o: number): void {
    c.localGet(o);
    c.refTest(this.objRegexT());
  },

  /** %w.dyn.regexOrNull(d) -> re: the compiled regex an island RegExp
   * holds, or null for any other dynamic value. */
  regexOrNull(): number {
    const reT = this.deps.regex!.reType();
    return this.cached("regexOrNull", [this.dynRef()], [{ kind: "ref", nullable: true, typeIndex: reT }], (idx) => {
      const c = new Code();
      c.localGet(0);
      c.structGet(this.dynT(), DYN_KIND);
      c.i32Const(DK.OBJ);
      c.i32Eq();
      c.ifVoid();
      this.objPayload(c, (x) => x.localGet(0));
      c.localTee(1);
      c.refTest(this.objRegexT());
      c.ifVoid();
      this.regexOf(c, 1);
      c.return_();
      c.end();
      c.end();
      c.refNull(reT);
      this.mb.setBody(idx, [this.objRef()], c.bytes());
    });
  },

  /** The static regex struct of an island RegExp payload in local `o`. */
  regexOf(c: Code, o: number): void {
    const rx = this.deps.regex!;
    c.localGet(o);
    c.refCast(this.objRegexT());
    c.structGet(this.objRegexT(), this.objPayloadSlot());
    c.refCast(rx.reType());
  },

  /** %w.dyn.regexKey(o, key) -> dyn, or null when `key` is no RegExp
   * member (the caller then reads the own table): the accessors answer
   * from the compiled regex, `lastIndex` from the value's own live field
   * (the typed value's: a shared RegExp is one object), the prototype
   * functions fence by name. */
  regexKey(): number {
    return this.cached("regexKey", [this.objRef(), this.deps.strRef()], [this.dynRef()], (idx) => {
      const rx = this.deps.regex!;
      const reT = rx.reType();
      const c = new Code();
      for (const [name, ch] of REGEX_ACCESSORS) {
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        if (ch === null) {
          this.boxStr(c, (x) => {
            this.regexOf(x, 0);
            x.structGet(reT, name === "source" ? 0 : 1);
          });
        } else {
          this.boxBool(c, (x) => {
            this.regexOf(x, 0);
            x.structGet(reT, 1);
            this.deps.lit(x, ch);
            x.f64Const(0);
            x.call(this.deps.strIndexOf());
            x.f64Const(0);
            x.f64Ge();
          });
        }
        c.return_();
        c.end();
      }
      c.localGet(1);
      this.deps.lit(c, "lastIndex");
      c.call(this.deps.strEq());
      c.ifVoid();
      this.boxNum(c, (x) => {
        this.regexOf(x, 0);
        x.structGet(reT, RE_F_LAST_INDEX);
      });
      c.return_();
      c.end();
      // `test` reads as its function value (regexMethodFn), so a
      // JavaScript source's `re.test(s)` — a read, then a call with `this`
      // the receiver — runs it.
      c.localGet(1);
      this.deps.lit(c, "test");
      c.call(this.deps.strEq());
      c.ifVoid();
      c.call(this.regexMethodFn("test"));
      c.return_();
      c.end();
      for (const name of REGEX_PROTO_FNS) {
        if (name === "test") continue;
        c.localGet(1);
        this.deps.lit(c, name);
        c.call(this.deps.strEq());
        c.ifVoid();
        this.deps.fence(c, (x) =>
          this.deps.lit(x, `'RegExp.prototype.${name}' read as a value on an island value is not supported yet`));
        c.refNull(this.dynT());
        c.return_();
        c.end();
      }
      c.refNull(this.dynT());
      this.mb.setBody(idx, [], c.bytes());
    });
  },

  /** %w.dyn.regexStr(o) -> str — `/source/flags`, RegExp.prototype.toString. */
  regexStr(): number {
    return this.cached("regexStr", [this.objRef()], [this.deps.strRef()], (idx) => {
      const reT = this.deps.regex!.reType();
      const c = new Code();
      this.deps.lit(c, "/");
      this.regexOf(c, 0);
      c.structGet(reT, 0);
      c.call(this.deps.concat());
      this.deps.lit(c, "/");
      c.call(this.deps.concat());
      this.regexOf(c, 0);
      c.structGet(reT, 1);
      c.call(this.deps.concat());
      this.mb.setBody(idx, [], c.bytes());
    });
  },
} satisfies ThisType<DynBuilder> & PartMethods;

declare module "../dyn.js" {
  interface DynBuilder {
    objRegexT: (typeof dynRegexPart)["objRegexT"];
    boxRegex: (typeof dynRegexPart)["boxRegex"];
    regexBox: (typeof dynRegexPart)["regexBox"];
    regexWriteFence: (typeof dynRegexPart)["regexWriteFence"];
    isRegexPayload: (typeof dynRegexPart)["isRegexPayload"];
    regexOrNull: (typeof dynRegexPart)["regexOrNull"];
    regexOf: (typeof dynRegexPart)["regexOf"];
    regexKey: (typeof dynRegexPart)["regexKey"];
    regexStr: (typeof dynRegexPart)["regexStr"];
  }
}
