/* [[Set]] on a function held as a dynamic value: an assignment
 * (`f.x = 1`, `f[k] = v`, Object.assign onto it) meets the properties
 * Node's function owns. `name` and `length` are read-only on every
 * function, `prototype` on a built-in constructor, Number's constants on
 * Number; an accessor or read-only property the program defined keeps its
 * attributes. Every other key lands in the function's own table
 * (fn-props.ts). */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import type { DynBuilder } from "../dyn.js";
import { F_HID, F_RO } from "../om/layout.js";
import { TYPED_CTOR_SIG } from "../dyn-typed-ctor.js";
import { KEY_CONSTANT, KEY_GETTER, KEY_LIMIT, KEY_METHOD, KEY_SHOWN, pushBuiltinKeyIs } from "./builtin-ctor-keys.js";
import { ENTRY_VALUE, FN_CLOS, FN_SIG } from "./layout.js";

/** The FN_SIG values of the built-in constructors' boxes: their
 * `prototype` is read-only. */
const BUILTIN_CTOR_SIGS = [-2, -4, -6, -7, TYPED_CTOR_SIG];

/** Writes to these reach an accessor of Function.prototype or
 * Object.prototype in Node (a throw in strict code, or a new prototype). */
const INHERITED_ACCESSORS = ["arguments", "caller", "__proto__"];

/** `%w.dyn.fnSet(fn, key, value, sloppy)`: the write; a rejected one
 * throws Node's TypeError in strict code and does nothing in sloppy code. */
export function fnSet(d: DynBuilder): number {
  const dynRef = d.dynRef();
  return d.cached("fnSet", [dynRef, d.deps.strRef(), dynRef, I32], [], (idx) => {
    const om = d.objModelLive;
    const c = new Code();
    const KEY = 1;
    const V = 2;
    const SLOPPY = 3;
    const FP = 4;
    const T = 5;
    const IDX = 6;
    const E = 7;
    const keyIs = (...keys: string[]): void => {
      keys.forEach((key, i) => {
        c.localGet(KEY);
        d.deps.lit(c, key);
        c.call(d.deps.strEq());
        if (i > 0) c.i32Or();
      });
    };
    const reject = (before: string, between: string, after: string): void => {
      c.localGet(SLOPPY);
      c.i32Eqz();
      c.ifVoid();
      d.deps.throwTypeError(c, (x) => {
        d.deps.lit(x, before);
        x.localGet(KEY);
        d.keyText(x);
        x.call(d.deps.concat());
        d.deps.lit(x, between);
        x.call(d.deps.concat());
        x.localGet(0);
        x.call(d.toStr());
        x.call(d.deps.concat());
        d.deps.lit(x, after);
        x.call(d.deps.concat());
      });
      c.end();
      c.return_();
    };
    const readOnly = (): void => reject("Cannot assign to read only property '", "' of function '", "'");
    const pushTable = (field: number): void => d.objPayload(c, (x) => {
      x.localGet(FP);
      x.structGet(d.fnPropsT(), field);
    });

    keyIs("prototype");
    c.ifVoid();
    BUILTIN_CTOR_SIGS.forEach((sig, i) => {
      d.fnPayload(c, (x) => x.localGet(0));
      c.structGet(d.fnT(), FN_SIG);
      c.i32Const(sig);
      c.i32Eq();
      if (i > 0) c.i32Or();
    });
    c.ifVoid();
    readOnly();
    c.end();
    if (om) {
      // The function's own `prototype`, made on first use, so the write
      // replaces it and keeps it non-enumerable.
      c.localGet(0);
      c.call(d.om.fnPrototype());
      c.drop();
    }
    c.end();

    // A property the function's table already holds.
    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_CLOS);
    c.call(d.fnPropsFind());
    c.localTee(FP);
    c.refIsNull();
    c.i32Eqz();
    c.ifVoid();
    if (om) {
      pushTable(1);
      c.localTee(T);
      c.localGet(KEY);
      c.call(d.om.ownIdx());
      c.localTee(IDX);
      c.i32Const(-1);
      c.i32Ne();
      c.ifVoid();
      d.om.pushEntryAt(c, T, IDX);
      c.localTee(E);
      c.structGet(d.entryT(), ENTRY_VALUE);
      d.isAccessorCell(c);
      c.ifVoid();
      c.localGet(0);
      c.localGet(E);
      c.structGet(d.entryT(), ENTRY_VALUE);
      c.localGet(V);
      c.call(d.om.callSetter());
      c.i32Eqz();
      c.ifVoid();
      reject("Cannot set property ", " of ", " which has only a getter");
      c.end();
      c.return_();
      c.end();
      c.localGet(E);
      d.om.entryFlags(c);
      c.i32Const(F_RO);
      c.i32And();
      c.ifVoid();
      readOnly();
      c.end();
      c.localGet(T);
      c.localGet(KEY);
      c.localGet(V);
      c.call(d.objPutW());
      c.return_();
      c.end();
    } else {
      for (const field of [1, 2]) {
        pushTable(field);
        c.localGet(KEY);
        c.call(d.objGet());
        c.refIsNull();
        c.i32Eqz();
        c.ifVoid();
        pushTable(field);
        c.localGet(KEY);
        c.localGet(V);
        c.call(d.objPut());
        c.return_();
        c.end();
      }
    }
    c.end();

    // What Node's function owns and its table here does not record.
    keyIs("name", "length");
    pushBuiltinKeyIs(d, c, KEY_CONSTANT, KEY_SHOWN);
    c.i32Or();
    c.ifVoid();
    readOnly();
    c.end();
    pushBuiltinKeyIs(d, c, KEY_GETTER);
    c.ifVoid();
    reject("Cannot set property ", " of ", " which has only a getter");
    c.end();
    keyIs(...INHERITED_ACCESSORS);
    c.ifVoid();
    d.deps.fence(c, (x) => {
      d.deps.lit(x, "assigning '");
      x.localGet(KEY);
      x.call(d.deps.concat());
      d.deps.lit(x, "' of a function held as a dynamic value (an inherited accessor) is not supported yet");
      x.call(d.deps.concat());
    });
    c.return_();
    c.end();

    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_CLOS);
    c.call(d.fnPropsEnsure());
    c.localSet(FP);
    // A replaced static method stays non-enumerable; a new key is an
    // ordinary enumerable property.
    pushBuiltinKeyIs(d, c, KEY_METHOD);
    c.ifVoid();
    if (om) {
      pushTable(1);
      c.localSet(T);
      d.om.pushHidden(c, T, (x) => x.localGet(KEY), (x) => x.localGet(V), F_HID);
    } else {
      pushTable(2);
      c.localGet(KEY);
      c.localGet(V);
      c.call(d.objPut());
    }
    c.return_();
    c.end();
    pushTable(1);
    c.localGet(KEY);
    c.localGet(V);
    c.call(om ? d.objPutW() : d.objPut());
    d.mb.setBody(
      idx,
      [{ kind: "ref", nullable: true, typeIndex: d.fnPropsT() }, d.objRef(), I32, d.entryRef()],
      c.bytes(),
    );
  });
}

/** `%w.dyn.fnOwnEnumerable(fn, key) → i32`: does the function own `key`
 * as an enumerable property? Its table says, or else what Node created:
 * of that, Error.stackTraceLimit and DOMException's constants are. */
export function fnOwnEnumerable(d: DynBuilder): number {
  return d.cached("fnOwnEnumerable", [d.dynRef(), d.deps.strRef()], [I32], (idx) => {
    const c = new Code();
    const FP = 2;
    const E = 3;
    const answerBuiltin = (): void => {
      pushBuiltinKeyIs(d, c, KEY_SHOWN, KEY_LIMIT);
      c.return_();
    };
    d.fnPayload(c, (x) => x.localGet(0));
    c.structGet(d.fnT(), FN_CLOS);
    c.call(d.fnPropsFind());
    c.localTee(FP);
    c.refIsNull();
    c.ifVoid();
    answerBuiltin();
    c.end();
    d.objPayload(c, (x) => {
      x.localGet(FP);
      x.structGet(d.fnPropsT(), 1);
    });
    c.localGet(1);
    if (d.objModelLive) {
      c.call(d.om.ownEntry());
      c.localTee(E);
      c.refIsNull();
      c.ifVoid();
      answerBuiltin();
      c.end();
      c.localGet(E);
      d.om.entryFlags(c);
      c.i32Const(F_HID);
      c.i32And();
      c.i32Eqz();
    } else {
      c.call(d.objGet());
      c.refIsNull();
      c.i32Eqz();
      pushBuiltinKeyIs(d, c, KEY_SHOWN, KEY_LIMIT);
      c.i32Or();
    }
    d.mb.setBody(idx, [{ kind: "ref", nullable: true, typeIndex: d.fnPropsT() }, d.entryRef()], c.bytes());
  });
}
