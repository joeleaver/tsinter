/* The OBJ arm's forms by prototype (obj.ts builds its ObjFrame from them). */
import type { Code } from "../../code.js";
import type { InspectBuilder } from "../../inspect.js";
import type { DynWalkFrame, ObjForms } from "./frame.js";

/** The OBJ arm's forms by prototype: `builtins`, `byProto` and `npOr`, which the later
 * OBJ steps read from ObjFrame. Emits nothing itself. */
export function objForms(this: InspectBuilder, f: DynWalkFrame): ObjForms {
  const { c, dyn, strRef, NP, CN, MK2 } = f;
  // Object.create(null)'s dictionary: Node prefixes the rendering
  // with the constructor-less base at EVERY depth, the empty form
  // included, and the beyond-depth answer IS the bare marker (where
  // a plain object says [Object]). `dyn.objCreateNullProto` builds
  // one (INC-27 U5); the arm was filled before that producer landed,
  // the dyn surface's standing rule that an arm is filled before the
  // payload that reaches it lands.
  // Board #218: in a module that builds an opaque container
  // stand-in, NP holds the proto CODE and every form below answers
  // as that class — Node's `Map(0) {}`, `WeakMap { <items unknown> }`
  // (a weak collection is never the empty form: its first entry is
  // the marker), `[Map]` beyond the depth, `[Map: ...]` for S029.
  // Elsewhere NP is the 0/1 flag and these are the plain forms.
  const builtins = dyn.builtinObjsLive;
  const byProto = (render: (name: string) => string, plain: (c: Code) => void): void => {
    if (builtins) dyn.pushByBuiltinProto(c, NP, render, plain);
    else plain(c);
  };
  const npOr = (nullForm: string, plainForm: string) => (x: Code): void => {
    x.localGet(NP);
    dyn.protoIsNull(x);
    x.ifResult(strRef);
    this.deps.lit(x, nullForm);
    x.else_();
    if (dyn.objModelLive) {
      // Units U3 + U4: an object whose chain names a constructor
      // prints it the way Node does (`Point { x: 1 }`, `[Point]`).
      const at = plainForm.indexOf("Object") >= 0 ? plainForm.indexOf("Object") : plainForm === "{}" || plainForm === "{" ? 0 : -1;
      if (at >= 0) {
        x.localGet(CN);
        x.refIsNull();
        x.ifResult(strRef);
        this.deps.lit(x, plainForm);
        x.else_();
        const head = plainForm.indexOf("Object") >= 0 ? plainForm.slice(0, at) : "";
        const tail = plainForm.indexOf("Object") >= 0 ? plainForm.slice(at + "Object".length) : " " + plainForm;
        x.globalGet(this.len());
        x.localSet(MK2);
        this.deps.lit(x, head);
        x.call(this.ibPuts());
        x.localGet(CN);
        x.call(this.ibPuts());
        this.deps.lit(x, tail);
        x.call(this.ibPuts());
        x.localGet(MK2);
        x.call(this.ibTake());
        x.end();
      } else {
        this.deps.lit(x, plainForm);
      }
    } else {
      this.deps.lit(x, plainForm);
    }
    x.end();
  };
  return { builtins, byProto, npOr };
}
