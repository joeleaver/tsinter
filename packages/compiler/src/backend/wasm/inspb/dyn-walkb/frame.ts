/* The frame of `%w.insp.dyn`'s body (dynV, inspb/dyn-walk.ts): its Code, the dyn builder,
 * the type refs, its own function index, its locals and the shared closures. dynV builds it
 * once and hands it to each step in dyn-walkb/ in turn, then sets the body from its Code.
 * Passed explicitly, never a module-level singleton. */
import type { Code } from "../../code.js";
import type { DynBuilder } from "../../dyn.js";
import type { ValType } from "../../module.js";

/** The shared state of dynV's step emitters. Parameters D = 0, RECURSE = 1, DEPTH = 2; the
 * declared locals follow in setBody's order. */
export interface DynWalkFrame {
  /** The body under construction. */
  readonly c: Code;
  /** The dyn builder (this.deps.dyn()). */
  readonly dyn: DynBuilder;
  /** The dyn box's struct type index. */
  readonly dynT: number;
  /** The OBJ payload's struct type index. */
  readonly objT: number;
  /** The string type index. */
  readonly strT: number;
  /** The string ref type. */
  readonly strRef: ValType;
  /** dynV's own function index (the recursive call). */
  readonly idx: number;
  /** Param 0: the value to render. */
  readonly D: number;
  /** Param 1: the depth this value formats at (f64). */
  readonly RECURSE: number;
  /** Param 2: the depth limit (f64). */
  readonly DEPTH: number;
  /** Local 3: the value's kind. */
  readonly K: number;
  /** Local 4: an append-buffer region mark. */
  readonly MARK: number;
  /** Local 5: the ARR payload, or objWalk's entries vector. */
  readonly V: number;
  /** Local 6: the OBJ payload. */
  readonly O: number;
  /** Local 7: the element / entry count. */
  readonly N: number;
  /** Local 8: the loop index. */
  readonly I: number;
  /** Local 9: the elements shown. */
  readonly SHOWN: number;
  /** Local 10: whether the output outgrew maxArrayLength. */
  readonly MORE: number;
  /** Local 11: nullProto (the proto code where builtins are live, board #218). */
  readonly NP: number;
  /** Local 12: the circular id (f64). */
  readonly ID: number;
  /** Local 13: one element, or one [key, value] pair. */
  readonly E: number;
  /** Local 14: the pair's payload vector. */
  readonly P: number;
  /** Local 15: the key's rendering. */
  readonly KS: number;
  /** Local 16: the value's rendering. */
  readonly VS: number;
  /** Local 17: the composite's rendering. */
  readonly R: number;
  /** Local 18: objWalk's result box. */
  readonly ENTS: number;
  /** Local 19 (FUNC): the render name, keyGet(D, "name", 0). */
  readonly NAME: number;
  /** Local 20 (BYTES): the aliased $bytes ref. */
  readonly AB: number;
  /** Local 21 (BYTES): the "Uint8Array(N)" prefix. */
  readonly BASE: number;
  /** Local 22 (FUNC): FN_CLOS, the circCheck/seenPush/refWrap key. */
  readonly CLOS: number;
  /** Local 23 (FUNC): the "[Function: name]" piece. */
  readonly PREFIX: number;
  /** Local 24 (OBJ): the prototype chain's constructor name (null: none / Object). */
  readonly CN: number;
  /** Local 25 (OBJ): the region mark the class prefix renders in. */
  readonly MK2: number;
  /** Local 26: the circular identity (the payload, or a VIEW's token). */
  readonly OID: number;
  /** Local 27 (ARR): the output entries pushed. */
  readonly OC: number;
  /** Local 28 (ARR): the end of a run of holes. */
  readonly J: number;
  /** Local 29 (MAP): the key's rendering. */
  readonly KV: number;
  /** Local 30: the text before the braces of a byte array whose prototype was replaced, or null; declared only where one can be. */
  readonly BYTES_NAME: number;
  /** OID := the composite's circular identity (the payload, or a VIEW's token). */
  readonly identity: (payload: number) => void;
  /** Pushes recurse + 1, the depth children format at. */
  readonly deeper: () => void;
  /** Returns null when an exception is pending (a fence anywhere in the tree). */
  readonly bailIfPending: () => void;
  /** Returns `[Circular *N]` when the circular check just assigned an id. */
  readonly circularAnswer: () => void;
}

/** The OBJ arm's forms by prototype (obj-forms.ts). */
export interface ObjForms {
  /** dyn.builtinObjsLive: the module builds the opaque container stand-ins. */
  readonly builtins: boolean;
  /** Pushes the form by NP's builtin proto, or the plain one. */
  readonly byProto: (render: (name: string) => string, plain: (c: Code) => void) => void;
  /** The null-prototype form or the plain (class-named) one, by NP. */
  readonly npOr: (nullForm: string, plainForm: string) => (x: Code) => void;
}

/** The frame of the OBJ arm's steps after objForms. */
export interface ObjFrame extends DynWalkFrame, ObjForms {}
