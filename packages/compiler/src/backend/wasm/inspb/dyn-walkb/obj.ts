/* dynV's OBJ arm (inspb/dyn-walk.ts runs it after arr.ts): its kindArm runs the guards
 * here, objForms (obj-forms.ts), obj-shortcuts.ts, obj-collections.ts, obj-entries.ts and
 * the close here, in that order. */
import { DK, OBJ_PROTO_MAP } from "../../dynb/layout.js";
import { NULL_PROTO } from "../consts.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame, ObjFrame } from "./frame.js";
import { objForms } from "./obj-forms.js";
import { emitObjShortcuts } from "./obj-shortcuts.js";
import { emitObjCollections } from "./obj-collections.js";
import { emitObjOwnEntries } from "./obj-entries.js";

/** OBJ: the guards, the forms, the shortcuts, the collections' entries, the own entries
 * and the close, in order, inside one kindArm. */
export function emitObjArm(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, K } = f;
  this.kindArm(c, K, [DK.OBJ], () => {
    emitObjGuards.call(this, f);
    const o: ObjFrame = { ...f, ...objForms.call(this, f) };
    emitObjShortcuts.call(this, o);
    emitObjCollections.call(this, o);
    emitObjOwnEntries.call(this, o);
    emitObjClose.call(this, o);
  });
}

/** The OBJ arm's guards: globalThis, class views, the payload and its identity, the
 * URL fence, then the error and RegExp forms. */
export function emitObjGuards(this: InspectBuilder, f: DynWalkFrame): void {
  const { c, dyn, strT, D, RECURSE, DEPTH, O, identity } = f;
  if (dyn.errProtoLive) {
    // GH #647: String.prototype, Number.prototype and Boolean.prototype have
    // no enumerable property and print as a plain empty object.
    c.localGet(D);
    c.call(dyn.isErrProto());
    c.i32Const(2);
    c.i32GeS();
    c.ifVoid();
    this.hiddenFence(c, "String.prototype, Number.prototype or Boolean.prototype");
    dyn.pushNewObj(c, false);
    c.localSet(O);
    dyn.boxObj(c, (x) => x.localGet(O));
    c.localSet(D);
    c.end();
  }
  // Units U3 + U4: globalThis's box (its keys are a stand-in)
  dyn.globalReflectGuard(c, (x) => x.localGet(D));
  dyn.classViewPrintFence(c, D, (x) => {
    x.refNull(strT);
    x.return_();
  });
  dyn.objPayload(c, (x) => x.localGet(D));
  c.localSet(O);
  identity(O);
  if (dyn.urlLive) {
    // Unit I: Node prints a URL as its full URL { href: ..., ... }
    // record, which is not built — refused by name.
    c.localGet(O);
    c.refTest(dyn.objUrlT());
    c.ifVoid();
    this.deps.fence(c, (x) => this.deps.lit(x, "inspecting a URL held in a dynamic value is not supported yet"));
    c.refNull(this.deps.strType());
    c.return_();
    c.end();
  }
  if (this.deps.errDyn !== undefined) {
    // GH #137: an error held in a dynamic value prints as one
    // (S027's stackless bracket form), not as its encoding. The test
    // is the encoding's link to its error (errLinkOf), which user
    // data cannot spell: a parsed `{"%error": true}` prints as the
    // object it is.
    c.localGet(O);
    c.call(dyn.errLinkOf());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.localGet(D);
    c.localGet(RECURSE);
    c.localGet(DEPTH);
    c.call(this.dynError());
    c.return_();
    c.end();
  }
  if (dyn.regexLive) {
    // Unit F1: an island RegExp prints as its literal, Node's form.
    c.localGet(O);
    c.refTest(dyn.objRegexT());
    c.ifVoid();
    c.localGet(O);
    c.call(dyn.regexStr());
    c.return_();
    c.end();
  }
}

/** The OBJ arm's brace (with its class text), the close and the `<ref *N>` wrap. */
export function emitObjClose(this: InspectBuilder, o: ObjFrame): void {
  const { c, dyn, strRef, D, NP, R, MK2, OID, deeper, builtins, byProto, npOr } = o;
  // The class text is part of the opening brace, as Node builds it
  // (braces[0] = "Map(0) {" or "[Object: null prototype] {", base
  // ''), which is what its line-width test counts.
  this.deps.lit(c, "");
  if (builtins && dyn.builtinTablesLive) {
    // GH #183/#185: the Map's own size in its brace.
    c.localGet(NP);
    c.i32Const(OBJ_PROTO_MAP);
    c.i32Eq();
    c.ifResult(strRef);
    c.globalGet(this.len());
    c.localSet(MK2);
    this.deps.lit(c, "Map(");
    c.call(this.ibPuts());
    c.localGet(D);
    c.call(dyn.builtinMapSize());
    c.call(this.deps.f64ToStr());
    c.call(this.ibPuts());
    this.deps.lit(c, ") {");
    c.call(this.ibPuts());
    c.localGet(MK2);
    c.call(this.ibTake());
    c.else_();
    byProto((name) => `${name} {`, npOr(`${NULL_PROTO} {`, "{"));
    c.end();
  } else {
    byProto((name) => (name === "Map" ? "Map(0) {" : `${name} {`), npOr(`${NULL_PROTO} {`, "{"));
  }
  this.deps.lit(c, "}");
  deeper();
  c.i32Const(0); // no array extras: properties never grid-group
  c.i32Const(0);
  c.call(this.endV());
  c.localSet(R);
  c.localGet(OID);
  c.localGet(R);
  c.call(this.refWrapV());
  c.return_();
}
