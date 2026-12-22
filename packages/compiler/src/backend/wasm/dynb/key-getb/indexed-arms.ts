/* %w.dyn.keyGet's indexed arms: ARR, BYTES and STR, in that order
 * (dynb/key-get.ts runs them after the OBJ arm). */
import { emitFlatCast } from "../../stringsb/flat.js";
import { bytesMember } from "../bytes-members.js";
import { DK, DYN_REF, BYTES_PAYLOAD_IS_BUFFER } from "../layout.js";
import type { DynBuilder } from "../../dyn.js";
import type { KeyGetFrame } from "./frame.js";

/** The ARR arm: a tag call's `raw`, `length`, and an in-range index. */
export function emitArrArm(this: DynBuilder, f: KeyGetFrame): void {
  const { c, K, IDX } = f;
  this.arm(c, K, [DK.ARR], () => {
    if (this.tplLive) {
      // Unit A2: a tag call's strings array answers `raw`.
      c.localGet(1);
      this.deps.lit(c, "raw");
      c.call(this.deps.strEq());
      c.ifVoid();
      c.localGet(0);
      c.refTest(this.tplT());
      c.ifVoid();
      c.localGet(0);
      c.refCast(this.tplT());
      c.structGet(this.tplT(), 3);
      c.return_();
      c.end();
      c.end();
    }
    this.pushIsLength(c, (x) => x.localGet(1));
    c.ifVoid();
    this.boxNum(c, (x) => {
      this.arrLen(x, (y) => this.arrPayload(y, (z) => z.localGet(0)));
      x.f64ConvertI32U();
    });
    c.return_();
    c.end();
    c.localGet(1);
    c.call(this.canonIdx());
    c.localTee(IDX);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.localGet(IDX);
    this.arrLen(c, (x) => this.arrPayload(x, (y) => y.localGet(0)));
    c.i32LtU();
    c.ifVoid();
    this.arrGet(
      c,
      (x) => this.arrPayload(x, (y) => y.localGet(0)),
      (x) => x.localGet(IDX),
    );
    c.return_();
    c.end();
    c.end();
    c.globalGet(this.undefinedGlobal());
  });
}

/** The BYTES arm: `constructor`, `length` / `byteLength`, an index, and the
 * inherited members (bytes-members.ts). */
export function emitBytesArm(this: DynBuilder, f: KeyGetFrame): void {
  const { c, K, IDX } = f;
  // BYTES: the ARR arm with the element source swapped. "length"
  // still READS correctly here (this is keyGet, not hasOwn/objWalk
  // — being own-key-absent doesn't make it unreadable, exactly
  // like `"abc".length` reading fine despite string length also
  // being non-own on primitives' boxed form). "byteLength" reads
  // the SAME count: this tier's bytes<u8> representation is
  // ALWAYS single-byte elements (canExitIslandToType admits only
  // `elem === "u8"`), so a typed array's `.length` and
  // `.byteLength` are the identical number by construction —
  // measured against Node (both non-own, Object.hasOwn/keys agree
  // unaffected; only the READ gains the second spelling, increment
  // 21 gate 4's own jsExit-composite work newly reaching this
  // shape through an unchecked-overload `Uint8Array`-declared
  // island result).
  this.arm(c, K, [DK.BYTES], () => {
    if (this.deps.bytesCtor !== undefined) {
      // Unit I: `constructor` reads Uint8Array's (or Buffer's)
      // interned constructor FUNC (dyn.ts bytesCtorFn).
      c.localGet(1);
      this.deps.lit(c, "constructor");
      c.call(this.deps.strEq());
      c.ifVoid();
      this.bytesPayload(c, (x) => x.localGet(0));
      c.structGet(this.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
      c.ifResult(this.dynRef());
      c.call(this.bytesCtorFn("Buffer", 3));
      c.else_();
      c.call(this.bytesCtorFn("Uint8Array", 3));
      c.end();
      c.return_();
      c.end();
    }
    this.pushIsLength(c, (x) => x.localGet(1));
    c.localGet(1);
    this.deps.lit(c, "byteLength");
    c.call(this.deps.strEq());
    c.i32Or();
    c.ifVoid();
    this.boxNum(c, (x) => {
      this.bytesLenI32(x, (y) => this.bytesPayloadBytes(y, (z) => z.localGet(0)));
      x.f64ConvertI32U();
    });
    c.return_();
    c.end();
    c.localGet(1);
    c.call(this.canonIdx());
    c.localTee(IDX);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.localGet(IDX);
    this.bytesLenI32(c, (x) => this.bytesPayloadBytes(x, (y) => y.localGet(0)));
    c.i32LtU();
    c.ifVoid();
    this.boxNum(c, (x) => {
      this.bytesPayloadBytes(x, (y) => y.localGet(0));
      x.localGet(IDX);
      x.f64ConvertI32U();
      x.call(this.deps.bytesGet());
    });
    c.return_();
    c.end();
    c.globalGet(this.undefinedGlobal());
    c.return_();
    c.end();
    c.localGet(0);
    c.localGet(1);
    c.call(bytesMember(this));
  });
}

/** The STR arm: `length` and one code unit by index. */
export function emitStrArm(this: DynBuilder, f: KeyGetFrame): void {
  const { c, dynT, K, IDX, MSG } = f;
  this.arm(c, K, [DK.STR], () => {
    this.pushIsLength(c, (x) => x.localGet(1));
    c.ifVoid();
    this.boxNum(c, (x) => {
      x.localGet(0);
      x.structGet(dynT, DYN_REF);
      emitFlatCast(x, this.deps.strType());
      x.arrayLen();
      x.f64ConvertI32U();
    });
    c.return_();
    c.end();
    c.localGet(1);
    c.call(this.canonIdx());
    c.localTee(IDX);
    c.i32Const(0);
    c.i32GeS();
    c.ifVoid();
    c.localGet(IDX);
    c.localGet(0);
    c.structGet(dynT, DYN_REF);
    emitFlatCast(c, this.deps.strType());
    c.arrayLen();
    c.i32LtU();
    c.ifVoid();
    // One code unit as its own string — JS's "abc"[1].
    this.boxStr(c, (x) => {
      x.i32Const(1);
      x.arrayNewDefault(this.deps.strType());
      x.localSet(MSG);
      x.localGet(MSG);
      x.i32Const(0);
      x.localGet(0);
      x.structGet(dynT, DYN_REF);
      emitFlatCast(x, this.deps.strType());
      x.localGet(IDX);
      x.arrayGetU(this.deps.strType());
      x.arraySet(this.deps.strType());
      x.localGet(MSG);
    });
    c.return_();
    c.end();
    c.end();
    c.globalGet(this.undefinedGlobal());
  });
}
