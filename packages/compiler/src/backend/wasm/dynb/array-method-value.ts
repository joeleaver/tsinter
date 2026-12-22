/* `.call` and `.apply` on a method of Array.prototype read off an array as a
 * value (GH #914, #951): the read answered undefined where Node answers the
 * method, so the call stops by name. */
import { Code } from "../code.js";
import { I32 } from "../module.js";
import { pushKindIn } from "./bytes-proto.js";
import { DK } from "./layout.js";
import type { DynBuilder } from "../dyn.js";

/** The methods that throw Node's TypeError without a function to call. */
const CALLBACK_FIRST = new Set([
  "every", "filter", "find", "findIndex", "findLast", "findLastIndex", "flatMap", "forEach", "map", "reduce", "reduceRight", "some",
]);

/** Pushes i32: local `member`, read off the value in local `holder` (null: a
 * proven array), is a method the read didn't answer. */
export function pushUnansweredMethod(d: DynBuilder, c: Code, member: number, holder: number | null): void {
  pushKindIn(d, c, member, [DK.UNDEF]);
  if (holder === null) return;
  pushKindIn(d, c, holder, [DK.ARR]);
  c.i32And();
}

/** `%w.dyn.arrayMethodStop:<name>:<via>(args)`: stops by name, except where
 * Node throws a TypeError as well: with no `this`, or no function for a
 * method that calls one. Then it returns and the caller throws its own. */
export function arrayMethodStop(d: DynBuilder, name: string, via: string): number {
  return d.cached(`arrayMethodStop:${name}:${via}`, [d.arrRef()], [], (idx) => {
    const c = new Code();
    const V = 1;
    const LIST = 2;
    const ARGC = 3;
    // V := element `i` of the vector in local `vec`, undefined past its end
    const elem = (vec: number, i: number): void => {
      d.arrLen(c, (x) => x.localGet(vec));
      c.localSet(ARGC);
      c.i32Const(i);
      c.localGet(ARGC);
      c.i32LtU();
      c.ifResult(d.dynRef());
      if (vec === LIST) d.arrGet(c, (x) => x.localGet(vec), (x) => x.i32Const(i));
      else d.arrOwn(c, (x) => x.localGet(vec), (x) => x.i32Const(i), "arg");
      c.else_();
      c.globalGet(d.undefinedGlobal());
      c.end();
      c.localSet(V);
    };
    const returnIf = (): void => {
      c.ifVoid();
      c.return_();
      c.end();
    };
    elem(0, 0);
    pushKindIn(d, c, V, [DK.UNDEF, DK.NULL]);
    returnIf();
    if (CALLBACK_FIRST.has(name)) {
      elem(0, 1);
      if (via === "apply") {
        pushKindIn(d, c, V, [DK.ARR]);
        c.i32Eqz();
        returnIf();
        d.arrPayload(c, (x) => x.localGet(V));
        c.localSet(LIST);
        elem(LIST, 0);
      }
      pushKindIn(d, c, V, [DK.FUNC]);
      c.i32Eqz();
      returnIf();
    }
    d.deps.fence(c, (x) => d.deps.lit(x, `Array.prototype.${name} read off an array as a value, then called through '.${via}', is not supported yet`));
    d.mb.setBody(idx, [d.dynRef(), d.arrRef(), I32], c.bytes());
  });
}
