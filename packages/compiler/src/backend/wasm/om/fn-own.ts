/* A function's built-in own properties as entries of its table: the
 * reflective operations (defineProperty, getOwnPropertyDescriptor) read
 * and change attributes there. A function box answers `name`, `length`
 * and, for String, Number and Boolean, `prototype` and Number's constants
 * itself until one of them asks. */
import { DK, DYN_KIND, FN_CLOS } from "../dynb/layout.js";
import { CONV_CONSTANT, CONV_METHOD, CONV_PROTOTYPE, pushConvFnKeyIs } from "../dynb/conv-fn-members.js";
import { I32 } from "../module.js";
import type { ObjModel } from "../objmodel.js";
import { F_HID, F_NC, F_RO } from "./layout.js";

/** `%w.om.fnSeed(fn, key, replaced)`: puts the built-in own property `key`
 * of a FUNC box into its table with Node's attributes, unless the table
 * has it. A static method's value has no model here: where the operation
 * does not replace it (`replaced` 0), it stops by name. */
export function fnSeed(om: ObjModel): number {
  const d = om.d;
  return om.fn("fnSeed", [d.dynRef(), om.strRef(), I32], [], [d.objRef()], (c) => {
    const T = 3;
    const pushRead = (): void => {
      c.localGet(0);
      c.localGet(1);
      c.i32Const(0);
      c.call(d.keyGet());
    };
    const seedIf = (pushTest: () => void, flags: number): void => {
      pushTest();
      c.ifVoid();
      om.pushHidden(c, T, (x) => x.localGet(1), pushRead, flags);
      c.return_();
      c.end();
    };
    c.localGet(0);
    c.structGet(d.dynT(), DYN_KIND);
    c.i32Const(DK.FUNC);
    c.i32Ne();
    c.ifVoid();
    c.return_();
    c.end();
    d.objPayload(c, (x) => {
      d.fnPayload(x, (y) => y.localGet(0));
      x.structGet(d.fnT(), FN_CLOS);
      x.call(om.k.fnPropsEnsure());
      x.structGet(om.k.fnPropsT(), 1);
    });
    c.localTee(T);
    c.localGet(1);
    c.call(om.ownEntry());
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    c.return_();
    c.end();
    seedIf(() => {
      ["name", "length"].forEach((key, i) => {
        c.localGet(1);
        om.lit(c, key);
        c.call(om.k.deps.strEq());
        if (i > 0) c.i32Or();
      });
    }, F_HID | F_RO);
    seedIf(() => pushConvFnKeyIs(d, c, CONV_PROTOTYPE, CONV_CONSTANT), F_HID | F_RO | F_NC);
    pushConvFnKeyIs(d, c, CONV_METHOD);
    c.ifVoid();
    c.localGet(2);
    c.i32Eqz();
    c.ifVoid();
    om.k.deps.fence(c, (x) => {
      om.lit(x, "the property descriptor of '");
      x.localGet(1);
      om.concat(x);
      om.lit(x, "' of a constructor held as a dynamic value is not supported yet");
      om.concat(x);
    });
    c.end();
    om.pushHidden(c, T, (x) => x.localGet(1), (x) => x.globalGet(d.undefinedGlobal()), F_HID);
    c.end();
  });
}
