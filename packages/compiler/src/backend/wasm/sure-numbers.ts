/* Which f64 values are surely numbers: never a slot's undefined, nor a NaN
 * arithmetic made of it, which keeps its payload (GH #934). A float store
 * converts every other value (assembler/undef/slot-undef.ts), and so does
 * boxing one as a dynamic value (DynBuilder.boxNum; GH #939).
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
      switch (e.fn) {
        // Those convert their operands, and a box holds no slot's NaN.
        case "math.fround": case "math.f16round": case "math.clz32": case "math.imul":
        case "dyn.toNumber": case "dyn.numberCall": case "dyn.argNumber":
          return true;
        default:
          return e.fn.startsWith("math.") && e.args.every(sure);
      }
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

/** Is `e`'s value surely no signaling NaN, given which bindings are not?
 * A slot's undefined is one, and so may be a number read from bytes; what
 * computes or converts quiets it. */
export function isQuietNumber(e: IrExpr, quietBinding: (localId: string) => boolean): boolean {
  const quiet = (x: IrExpr): boolean => isQuietNumber(x, quietBinding);
  switch (e.kind) {
    case "numLit":
    case "bin":
    case "unary": // (Assembler.emitNegatedNaN)
      return true;
    case "varRef":
      return quietBinding(e.localId);
    case "assignExpr":
      return quiet(e.value);
    case "seqExpr":
      return quiet(e.result);
    case "ternary":
      return quiet(e.then) && quiet(e.else_);
    case "libCall":
      switch (e.fn) {
        case "math.fround": case "math.f16round": case "math.clz32": case "math.imul": case "math.sqrt":
        case "math.floor": case "math.ceil": case "math.trunc":
          return true;
        default:
          return e.fn === "math.abs" && e.args.every(quiet);
      }
    case "bytesIntrinsic":
      return e.method === "length" || e.method === "byteLength" || e.method === "byteOffset";
    case "arrIntrinsic":
    case "strIntrinsic":
      return e.method === "length";
    default:
      return false;
  }
}

interface Write {
  key: string;
  fn: string;
  value: IrExpr | null;
}

/** The bindings `holds` (isSureNumber or isQuietNumber) is true of. */
export function planSureNumbers(mod: IrModule, i32: I32Plan, holds: typeof isSureNumber = isSureNumber): SureNumbers {
  const writes: Write[] = [];
  const { candidates, escaped, keyOf } = scanF64Bindings(mod, () => ({
    write: (o: IrObject, key, fn) => {
      // ++ and -- keep what the binding holds.
      if (o.kind !== "incDec") writes.push({ key, fn, value: (o.kind === "varDecl" ? o.init : o.value) as IrExpr | null });
    },
  }));
  // Every candidate with a write starts sure; one with a write that isn't
  // is dropped, and the writes that read it are looked at again.
  const sure = new Set(writes.map((w) => w.key).filter((k) => candidates.has(k) && !escaped.has(k)));
  const isI32 = (fn: string, id: string): boolean => i32.globals.has(id) || i32.locals.get(fn)?.has(id) === true;
  const readers = new Map<string, Write[]>();
  const queue = [...writes];
  for (let next = 0; next < queue.length; next++) {
    const w = queue[next]!;
    if (!sure.has(w.key)) continue;
    const read = (id: string): boolean => {
      if (isI32(w.fn, id)) return true;
      const key = keyOf(w.fn, id);
      if (key === null || !sure.has(key)) return false;
      const known = readers.get(key);
      if (known === undefined) readers.set(key, [w]);
      else known.push(w);
      return true;
    };
    if (w.value !== null && holds(w.value, read)) continue;
    sure.delete(w.key);
    for (const reader of readers.get(w.key) ?? []) queue.push(reader);
    readers.delete(w.key);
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
