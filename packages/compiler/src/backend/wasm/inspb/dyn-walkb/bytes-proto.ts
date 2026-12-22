/* dynV over a typed array, Uint8Array or Buffer whose prototype
 * `Object.setPrototypeOf` replaced (GH #914): the value printed in its place,
 * and the null-prototype forms of the BYTES arm (bytes.ts). Emits nothing in
 * a module where that cannot be. */
import { bytesName } from "../../dynb/bytes-proto-name.js";
import { bytesPrinted } from "../../dynb/bytes-proto-object.js";
import { bytesProtoLive, pushHasBytesLink } from "../../dynb/bytes-proto.js";
import { BYTES_PAYLOAD_IS_BUFFER } from "../../dynb/layout.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame } from "./frame.js";

/** Before the kind read: D becomes the object Node prints for it, and
 * BYTES_NAME the text before its braces. */
export function emitBytesProtoSubject(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, dyn, D, RECURSE, DEPTH, BYTES_NAME } = f;
  if (!bytesProtoLive(dyn)) return;
  if (this.deps.showHidden === true) {
    pushHasBytesLink(dyn, c, D);
    c.ifVoid();
    this.hiddenFence(c, "a typed array or Buffer whose prototype Object.setPrototypeOf replaced");
    c.end();
  }
  c.localGet(D);
  c.localGet(RECURSE);
  c.localGet(DEPTH);
  c.call(bytesName(dyn));
  c.localSet(BYTES_NAME);
  c.localGet(D);
  c.call(bytesPrinted(dyn, false));
  c.localSet(D);
}

/** After CN, the name the OBJ arm prints D after, was read off D's chain: the
 * object printed for a byte array takes the array's. */
export function emitBytesProtoName(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, dyn, CN, BYTES_NAME } = f;
  if (!bytesProtoLive(dyn)) return;
  c.localGet(BYTES_NAME);
  c.refIsNull();
  c.i32Eqz();
  c.ifVoid();
  c.localGet(BYTES_NAME);
  c.localSet(CN);
  c.end();
}

/** Pushes i32: D, of kind BYTES, prints as a Buffer. One whose prototype is
 * now null prints as a Uint8Array. */
export function pushPrintsAsBuffer(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, dyn, D } = f;
  dyn.bytesPayload(c, (x) => x.localGet(D));
  c.structGet(dyn.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
  if (!bytesProtoLive(dyn)) return;
  pushHasBytesLink(dyn, c, D);
  c.i32Eqz();
  c.i32And();
}

/** Pushes `plain`, or `nulled` where D's prototype is now null. */
export function pushByNullProto(this: InspectBuilder, f: DynWalkFrame, plain: string, nulled: string): void {
  const { c, dyn, D, strRef } = f;
  if (!bytesProtoLive(dyn)) {
    this.deps.lit(c, plain);
    return;
  }
  pushHasBytesLink(dyn, c, D);
  c.ifResult(strRef);
  this.deps.lit(c, nulled);
  c.else_();
  this.deps.lit(c, plain);
  c.end();
}
