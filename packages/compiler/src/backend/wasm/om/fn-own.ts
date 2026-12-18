/* A function's built-in own properties as entries of its table: the
 * reflective operations (defineProperty, getOwnPropertyDescriptor) read
 * and change attributes there. A function box answers `name`, `length`
 * and, for String, Number and Boolean, `prototype` and Number's constants
 * itself until one of them asks. */
import { DK, DYN_KIND, FN_CLOS } from "../dynb/layout.js";
import { KEY_CONSTANT, KEY_GETTER, KEY_LIMIT, KEY_METHOD, KEY_PROTOTYPE, KEY_SHOWN, KEY_UNKNOWN, pushBuiltinKeyIs } from "../dynb/builtin-ctor-keys.js";
import { convStaticFn } from "../dynb/conv-fn-members.js";
import type { ObjModel } from "../objmodel.js";
import { F_HID, F_NC, F_RO } from "./layout.js";

/** `%w.om.fnSeed(fn, key)`: puts the built-in own property `key` of a FUNC
 * box into its table with Node's attributes, unless the table has it. A
 * static method's value is a function whose call stops by name
 * (convStaticFn). */
export function fnSeed(om: ObjModel): number {
  const d = om.d;
  return om.fn("fnSeed", [d.dynRef(), om.strRef()], [], [d.objRef()], (c) => {
    const T = 2;
    const pushRead = (): void => {
      c.localGet(0);
      c.localGet(1);
      c.i32Const(0);
      c.call(d.keyGet());
    };
    const seedIf = (pushTest: () => void, flags: number, pushValue: () => void = pushRead): void => {
      pushTest();
      c.ifVoid();
      om.pushHidden(c, T, (x) => x.localGet(1), pushValue, flags);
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
    pushBuiltinKeyIs(d, c, KEY_SHOWN, KEY_LIMIT, KEY_GETTER, KEY_UNKNOWN);
    c.ifVoid();
    d.deps.fence(c, (x) => {
      om.lit(x, "the descriptor of '");
      x.localGet(1);
      d.keyText(x);
      om.concat(x);
      om.lit(x, "' on a constructor read from a dynamic value is not supported yet");
      om.concat(x);
    });
    c.end();
    seedIf(() => pushBuiltinKeyIs(d, c, KEY_PROTOTYPE, KEY_CONSTANT), F_HID | F_RO | F_NC);
    seedIf(() => pushBuiltinKeyIs(d, c, KEY_METHOD), F_HID, () => {
      c.localGet(0);
      c.localGet(1);
      c.call(convStaticFn(d));
    });
  });
}
