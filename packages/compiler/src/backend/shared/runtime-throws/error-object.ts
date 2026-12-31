/* The runtime calls of IrLibFnErrorObject (ir/nodes/lib-fn/error-object.ts): can each leave an
 * exception pending? The entries: ./entry.ts. The whole table: ../runtime-throws.ts. */
import type { IrLibFnErrorObject } from "../../../ir/nodes/lib-fn/error-object.js";
import { THROWS, cannot, fault, unsure, type RuntimeThrow } from "./entry.js";

const UNREAD = unsure("callers don't know", "no program of the corpus uses it, so it was not read");

export const ERROR_OBJECT_THROWS = {
  "error.new": cannot("fills a new error struct with strings it is given"),
  "error.newCoded": cannot("fills a new error struct with strings it is given"),
  // The compiler-resolved Node-parity throw: always throws, catchably.
  "error.nodeThrow": THROWS,
  // USVString coercion runs user toString/valueOf — throws propagate.
  "dyn.toStringCoerce": THROWS,
  // A read of a declare-d const nothing defines: always throws Node's catchable ReferenceError.
  "global.undefRead": THROWS,
  // A module-scope binding read/written before its declaration ran: Node's catchable TDZ
  // ReferenceError.
  "global.tdzCheck": THROWS,
  "class.name": cannot("reads the name stored in the class object"),
  "error.ctor": cannot("stores the name and message strings on the receiver"),
  "error.toString": unsure("callers don't know", "a view of a typed value is read through its compiled accessors, and one of them may refuse"),
  "error.newDom": unsure("callers don't know", "an options object that is a view of a typed value is read through its compiled accessors, and one of them may refuse"),
  "error.domCode": cannot("looks the name up in a fixed table of codes"),
  "error.domHasCause": cannot("reads one field of the DOMException struct"),
  "error.domCause": cannot("reads one field of the DOMException struct"),
  "error.domClone": THROWS,
  "dyn.errInstanceof": unsure("callers don't know", "a view of a typed value is read through its compiled accessors, and one of them may refuse"),
  "dyn.errInstanceofClass": UNREAD,
  "sym.keyStr": cannot("builds the key string from the number of the symbol"),
  "dyn.keyGuard": UNREAD,
  "dyn.keyText": cannot("turns a stored key into text, and symbol keys use their stored description"),
  "dyn.ownSymbols": fault("callers don't know", "undefined or null: Cannot convert undefined or null to object"),
  "error.stackReset": UNREAD,
  // the dyn Object walks throw on null/undefined receivers
  "dyn.objKeys": THROWS,
  "dyn.objEntriesSym": THROWS,
  "dyn.hasOwn": THROWS,
  "dyn.deepEqual": THROWS,
  "dyn.assign": THROWS,
  "dyn.assignExcept": THROWS,
  // a computed key's own toString
  "dyn.propKey": THROWS,
  "dyn.packPush": cannot("appends to a dynamic array that the compiler has just made"),
  // variadic Object.assign: spread flattening throws V8's spread-call TypeErrors; the final copy
  // throws ToObject on a nullish target
  "dyn.packPushSpread": THROWS,
  "dyn.packPushSpreadIter": THROWS,
  "dyn.assignAll": THROWS,
  "dyn.objCreateNullProto": cannot("makes a new empty object"),
  "om.defineProperty": THROWS,
  "om.defineProperties": THROWS,
  "om.getOwnPropertyDescriptor": THROWS,
  "om.getOwnPropertyDescriptors": THROWS,
  "om.getOwnPropertyNames": THROWS,
  "om.getPrototypeOf": THROWS,
  "om.setPrototypeOf": THROWS,
  "om.create": THROWS,
  "om.integrity": THROWS,
  "om.isIntegrity": THROWS,
  "om.delete": THROWS,
  "om.deleteDyn": THROWS,
  "om.forInKeys": THROWS,
  "om.objectProto": cannot("makes one stand-in object and hands it back each time"),
  "om.codegenFn": cannot("makes a function value once, and the EvalError waits for its call"),
  "om.instanceOf": THROWS,
  "om.bind": THROWS,
  "om.sloppy": UNREAD,
  "om.builtinValue": cannot("defines members on objects it has just made, and no definition there is refused"),
  "console.swapped": unsure("callers don't know", "a view of a typed value is read through its compiled accessors, and one of them may refuse"),
  "console.receiver": fault("callers don't know", "`console` deleted, or its getter throws: checked here, but the caller of the function does not check"),
  "console.call": fault("callers don't know", "a member that is not callable, or that throws: checked here, but the caller of the function does not check"),
  "console.builtin": cannot("only picks a branch, and the call inside does its own checks"),
  "console.stop": UNREAD,
  "console.voidResult": cannot("compares the kind with undefined, and any other result stops the program"),
  "om.dynClass": THROWS,
  "dyn.objValues": THROWS,
  "dyn.objEntries": THROWS,
  // structuredClone: option validation throws Node's TypeErrors, functions/handles the spec's
  // DataCloneError, cycles the scriptc fence; the zero-argument form always throws
  // ERR_MISSING_ARGS. The DOMException clone shares the option validation.
  "dyn.structuredClone": THROWS,
  "dyn.cloneMissing": THROWS,
} satisfies Readonly<Record<IrLibFnErrorObject, RuntimeThrow>>;
