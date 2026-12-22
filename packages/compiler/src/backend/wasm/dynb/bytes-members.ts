/* What a keyed read of a Uint8Array, Buffer or DataView held in a dynamic
 * value answers for a key that is not `length`, `byteLength` or an index
 * (key-getb/indexed-arms.ts's BYTES arm asks last, GH #893): the members
 * the value inherits from its prototypes.
 *
 * `BYTES_PER_ELEMENT` is a constant. `slice` and `at` are function values
 * where the module has their bodies (DynDeps.bytesMethods,
 * invoke-rawb/bytes.ts). Every other member of the receiver's prototype
 * chain stops by name, as the other typed arrays' do (typed-url.ts
 * typedKey); a name Node does not have reads undefined.
 *
 * `constructor` is not listed: a module that reads it by name has the BYTES
 * arm's constructor boxes, and the other reads keep SEMANTICS.md S015's
 * answers. */
import { Code } from "../code.js";
import { dataViewPayloadT } from "../dyn-typed-ctor.js";
import { I32 } from "../module.js";
import { pushKeyIn } from "./conv-fn-members.js";
import { BYTES_PAYLOAD_IS_BUFFER, DK, DYN_KIND, DYN_REF } from "./layout.js";
import { BUFFER_PROTO_MEMBERS, DATAVIEW_PROTO_MEMBERS, OBJECT_PROTO_KEYS, TYPED_PROTO_FNS } from "./names.js";
import type { DynBuilder } from "../dyn.js";

/** `%w.dyn.bytesMember(d, key) → $dyn`: the read above, for a BYTES `d`.
 * Only a module that builds a BYTES box gets the body: until boxBytes runs
 * (bytesBoxed) no such receiver exists, and the function answers undefined. */
export function bytesMember(d: DynBuilder): number {
  return d.cached("bytesMember", [d.dynRef(), d.deps.strRef()], [d.dynRef()], (idx) => {
    if (d.bytesBoxed) {
      buildBytesMember(d, idx);
      return;
    }
    const c = new Code();
    c.globalGet(d.undefinedGlobal());
    d.mb.setBody(idx, [], c.bytes());
    d.bytesMemberPending = idx;
  });
}

/** boxBytes's note that this module builds a BYTES box: gives a
 * bytesMember declared before it its real body. */
export function noteBytesBoxed(d: DynBuilder): void {
  d.bytesBoxed = true;
  const idx = d.bytesMemberPending;
  if (idx === null) return;
  d.bytesMemberPending = null;
  buildBytesMember(d, idx);
}

/** Pushes i32: is the BYTES value in local 0 a DataView. */
function pushIsDataView(d: DynBuilder, c: Code): void {
  c.localGet(0);
  c.structGet(d.dynT(), DYN_REF);
  c.refTest(dataViewPayloadT(d));
}

/** Pushes i32: the Buffer flag of the BYTES value in local 0. */
function pushIsBuffer(d: DynBuilder, c: Code): void {
  d.bytesPayload(c, (x) => x.localGet(0));
  c.structGet(d.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
}

function buildBytesMember(d: DynBuilder, idx: number): void {
  const c = new Code();
  const keyIs = (name: string, body: () => void): void => {
    c.localGet(1);
    d.deps.lit(c, name);
    c.call(d.deps.strEq());
    c.ifVoid();
    body();
    c.return_();
    c.end();
  };
  const stopOn = (names: readonly string[], cls: string, noun: string): void => {
    pushKeyIn(d, c, names);
    c.ifVoid();
    d.deps.fence(c, (x) => {
      d.deps.lit(x, `'${cls}.prototype.`);
      x.localGet(1);
      x.call(d.deps.concat());
      d.deps.lit(x, `' on ${noun} held in a dynamic value is not supported yet`);
      x.call(d.deps.concat());
    });
    c.refNull(d.dynT());
    c.return_();
    c.end();
  };
  pushIsDataView(d, c);
  c.ifVoid();
  stopOn(DATAVIEW_PROTO_MEMBERS, "DataView", "a DataView");
  stopOn(OBJECT_PROTO_KEYS, "Object", "a DataView");
  c.globalGet(d.undefinedGlobal());
  c.return_();
  c.end();
  keyIs("BYTES_PER_ELEMENT", () => d.boxNum(c, (x) => x.f64Const(1)));
  if (d.deps.bytesMethods !== undefined) {
    keyIs("slice", () => {
      pushIsBuffer(d, c);
      c.ifResult(d.dynRef());
      c.call(bytesMethodFn(d, "slice", "Buffer"));
      c.else_();
      c.call(bytesMethodFn(d, "slice", "TypedArray"));
      c.end();
    });
    keyIs("at", () => c.call(bytesMethodFn(d, "at", "TypedArray")));
  }
  pushIsBuffer(d, c);
  c.ifVoid();
  stopOn(BUFFER_PROTO_MEMBERS, "Buffer", "a Buffer");
  c.end();
  stopOn(TYPED_PROTO_FNS, "TypedArray", "a typed array");
  c.globalGet(d.undefinedGlobal());
  d.mb.setBody(idx, [], c.bytes());
}

/** The function value `<cls>.prototype.<method>` reads as. `slice` differs
 * by class (a Buffer's is a view), so each of the two runs on its own class
 * only; `at` is one function for both. Buffer's `slice` is JavaScript in
 * Node, so its text is not the native-code one: converting it to a string
 * stops by name. */
function bytesMethodFn(d: DynBuilder, method: "slice" | "at", cls: "Buffer" | "TypedArray"): number {
  return d.receiverMethodFn({
    label: `${cls}.prototype.${method}`,
    method,
    arity: method === "slice" ? 2 : 1,
    nativeText: cls === "TypedArray",
    receiver: cls === "Buffer" ? "Buffer held in a dynamic value" : "Uint8Array held in a dynamic value",
    pushIsReceiver: (c, r) => {
      c.localGet(r);
      c.structGet(d.dynT(), DYN_KIND);
      c.i32Const(DK.BYTES);
      c.i32Eq();
      c.ifResult(I32);
      c.localGet(r);
      c.structGet(d.dynT(), DYN_REF);
      c.refTest(dataViewPayloadT(d));
      c.i32Eqz();
      if (method === "slice") {
        d.bytesPayload(c, (x) => x.localGet(r));
        c.structGet(d.bytesPayloadT(), BYTES_PAYLOAD_IS_BUFFER);
        if (cls === "TypedArray") c.i32Eqz();
        c.i32And();
      }
      c.else_();
      c.i32Const(0);
      c.end();
    },
  });
}
