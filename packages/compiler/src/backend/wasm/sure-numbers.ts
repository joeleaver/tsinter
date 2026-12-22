/* Which f64 values are surely numbers: never a slot's undefined, nor a NaN
 * arithmetic made of it, which keeps its payload (GH #934). A float store
 * converts every other value (assembler/undef/slot-undef.ts).
 *
 * A binding is sure where only plain writes change it (binding-writes.ts)
 * and every one writes a sure value, or where it is held as an i32. */
import type { IrExpr, IrModule } from "../../ir/nodes.js";
import { scanF64Bindings, type IrObject } from "./binding-writes.js";
import type { I32Plan } from "./i32.js";

export interface SureNumbers {
  globals: Set<string>;
  locals: Map<string, Set<string>>;
}

/** Is `e`'s value surely a number, given which bindings are? */
export function isSureNumber(e: IrExpr, sureBinding: (localId: string) => boolean): boolean {
  const sure = (x: IrExpr): boolean => isSureNumber(x, sureBinding);
  switch (e.kind) {
    case "numLit":
      return true;
    case "varRef":
    case "incDec":
      return sureBinding(e.localId);
    case "assignExpr":
      return sure(e.value);
    case "seqExpr":
      return sure(e.result);
    case "ternary":
      return sure(e.then) && sure(e.else_);
    case "unary":
      return e.op !== "-" || sure(e.operand);
    case "bin":
      // (The other operators are bitwise or comparisons.)
      if (e.op === "+" || e.op === "-" || e.op === "*" || e.op === "/" || e.op === "%" || e.op === "**") {
        return sure(e.left) && sure(e.right);
      }
      return true;
    case "libCall":
      return e.fn.startsWith("math.") && e.args.every(sure);
    case "bytesIntrinsic":
      // An element read quiets the undefined pattern it finds in the bytes.
      return e.method === "get" || e.method === "length" || e.method === "byteLength" || e.method === "byteOffset" ||
        e.method.startsWith("readNum") || e.method.startsWith("dvGet");
    case "arrIntrinsic":
    case "strIntrinsic":
      return e.method === "length";
    default:
      return false;
  }
}

export function planSureNumbers(mod: IrModule, i32: I32Plan): SureNumbers {
  const writes: { key: string; fn: string; value: IrExpr | null }[] = [];
  const { candidates, escaped, keyOf } = scanF64Bindings(mod, () => ({
    write: (o: IrObject, key, fn) => {
      // ++ and -- keep what the binding holds.
      if (o.kind !== "incDec") writes.push({ key, fn, value: (o.kind === "varDecl" ? o.init : o.value) as IrExpr | null });
    },
  }));
  // Every candidate with a write starts sure; one with a write that isn't
  // is dropped, until nothing changes.
  const sure = new Set(writes.map((w) => w.key).filter((k) => candidates.has(k) && !escaped.has(k)));
  const isI32 = (fn: string, id: string): boolean => i32.globals.has(id) || i32.locals.get(fn)?.has(id) === true;
  const sureIn = (fn: string) => (id: string): boolean => {
    const key = keyOf(fn, id);
    return isI32(fn, id) || (key !== null && sure.has(key));
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const w of writes) {
      if (!sure.has(w.key) || (w.value !== null && isSureNumber(w.value, sureIn(w.fn)))) continue;
      sure.delete(w.key);
      changed = true;
    }
  }
  const plan: SureNumbers = { globals: new Set(), locals: new Map() };
  for (const key of sure) {
    const sep = key.indexOf("\u0000");
    if (sep < 0) plan.globals.add(key);
    else {
      const fn = key.slice(0, sep);
      let ids = plan.locals.get(fn);
      if (ids === undefined) plan.locals.set(fn, (ids = new Set()));
      ids.add(key.slice(sep + 1));
    }
  }
  return plan;
}
