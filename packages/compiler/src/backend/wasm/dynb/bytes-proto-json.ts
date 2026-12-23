/* `toJSON` of a typed array, Uint8Array or Buffer held in a dynamic value
 * whose prototype `Object.setPrototypeOf` replaced (GH #901), for
 * JSON.stringify (jsonb/to-json.ts).
 *
 * A member the prototype chain holds as an entry is called as Node calls it.
 * One that is no entry can't be: a class instance's method is bound to that
 * instance and would run with the wrong `this`, and a URL's or an Error
 * subclass's is not readable at all. JSON.stringify then writes the bytes
 * as if there were none (`hidden`). It never stops: a program may ignore
 * the text. */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { bytesLink } from "./bytes-proto.js";
import type { DynBuilder } from "../dyn.js";

const TO_JSON = "toJSON";

/** Pushes the entry `toJSON` on the chain of the link in local `link`, or
 * null. */
function pushEntry(d: DynBuilder, c: Code, link: number): void {
  d.objPayload(c, (x) => x.localGet(link));
  d.deps.lit(c, TO_JSON);
  c.call(d.memberLookup());
}

/** `%w.dyn.bytesToJson(v) → dyn`: the `toJSON` a byte array with a replaced
 * prototype inherits as an entry, a getter run with `v` as `this`;
 * undefined where there is none; null with an error pending. */
export function bytesToJson(d: DynBuilder): number {
  return d.cached("bytesToJson", [d.dynRef()], [d.dynRef()], (idx) => {
    const c = new Code();
    const M = 1;
    c.localGet(0);
    c.call(bytesLink(d));
    c.localSet(M);
    pushEntry(d, c, M);
    c.localTee(M);
    c.refIsNull();
    c.ifVoid();
    c.globalGet(d.undefinedGlobal());
    c.return_();
    c.end();
    d.resolveCellInto(c, 0, M, (x) => x.refNull(d.dynT()));
    c.localGet(M);
    d.mb.setBody(idx, [d.dynRef()], c.bytes());
  });
}

/** `%w.dyn.bytesToJsonHidden(v) → i32`: is `v` a byte array whose replaced
 * prototype has a `toJSON` that is no entry? */
export function bytesToJsonHidden(d: DynBuilder): number {
  return d.cached("bytesToJsonHidden", [d.dynRef()], [I32], (idx) => {
    const c = new Code();
    const [P, KEY, ERR] = [1, 2, 3];
    const yes = (): void => {
      c.ifVoid();
      c.i32Const(1);
      c.return_();
      c.end();
    };
    const no = (): void => {
      c.i32Const(0);
      c.return_();
    };
    c.localGet(0);
    c.call(bytesLink(d));
    c.localTee(P);
    c.refIsNull();
    c.ifVoid();
    no();
    c.end();
    pushEntry(d, c, P);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    no();
    c.end();
    d.deps.lit(c, TO_JSON);
    c.localSet(KEY);
    c.block();
    c.loop();
    c.localGet(P);
    c.call(d.om.protoBox());
    c.localTee(P);
    c.refIsNull();
    c.brIf(1);
    d.classViewHasMember(c, P, KEY);
    yes();
    if (d.urlLive) {
      d.objPayload(c, (x) => x.localGet(P));
      c.refTest(d.objUrlT());
      yes();
    }
    if (d.deps.errView !== undefined) {
      d.objPayload(c, (x) => x.localGet(P));
      c.localGet(KEY);
      c.call(d.errViewKind());
      c.f64Const(0);
      c.f64Ne();
      yes();
    }
    const declares = d.deps.errProtoDeclares;
    if (declares !== undefined) {
      d.objPayload(c, (x) => x.localGet(P));
      c.call(d.errLinkOf());
      c.localTee(ERR);
      c.refIsNull();
      c.i32Eqz();
      c.ifVoid();
      c.localGet(ERR);
      c.localGet(KEY);
      c.call(declares());
      yes();
      c.end();
    }
    c.br(0);
    c.end();
    c.end();
    c.i32Const(0);
    d.mb.setBody(idx, [d.dynRef(), d.deps.strRef(), ...(d.deps.errProtoDeclares === undefined ? [] : [{ kind: "ref", nullable: true, typeIndex: d.deps.errT() } as const])], c.bytes());
  });
}
