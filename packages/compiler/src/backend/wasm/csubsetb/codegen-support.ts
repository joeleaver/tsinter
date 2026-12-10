/* What the C subset's code generation (csubset.ts's CCompiler and FnGen)
 * shares: the type predicates, the usual arithmetic conversions, the
 * symbol and frame records, an instantiated unit's needs (CExt) and the
 * `goto` search. */
import type { ValType } from "../module.js";
import type { CT, Stmt, CConst } from "./ast.js";
import { CSubsetError } from "./error.js";

/* ── code generation ───────────────────────────────────────────────────────── */

export const isInt = (t: CT): boolean => t === "int" || t === "uint" || t === "i64" || t === "u64";
export const is64 = (t: CT): boolean => t === "i64" || t === "u64";
export const isUnsigned = (t: CT): boolean => t === "uint" || t === "u64";

/** C11 6.3.1.8 over this subset's types. */
export function usual(a: CT, b: CT, line: number): CT {
  if (!(a === "double" || isInt(a)) || !(b === "double" || isInt(b))) {
    throw new CSubsetError(`line ${line}: arithmetic on an array`);
  }
  if (a === "double" || b === "double") return "double";
  if (a === "u64" || b === "u64") return "u64";
  if (a === "i64" || b === "i64") return "i64"; // long holds every int and uint
  if (a === "uint" || b === "uint") return "uint";
  return "int";
}

export type Sym =
  | { kind: "local"; idx: number; t: CT }
  | { kind: "const"; c: CConst };

export interface Frame {
  /** what `break` targets (loop exits, switch exits), or a goto label's loop */
  kind: "break" | "label" | "plain";
  label?: string;
}

/** What a unit written over `elem_t` (one element type, instantiated per use) needs
 * from the module it is compiled into (timsort-src.ts). `elem_t` is the element's
 * value type, `elem_t*` a GC array of them with `arrayType`, and `ctx_t` an opaque
 * reference passed through. Calls: the `externs`, by name, are module functions;
 * `ea_new(n)` / `ia_new(n)` are array.new_default; `ea_copy(dst, dstPos, src, srcPos,
 * n)` is array.copy (answering 0); `sort_threw()` is the module's pending-exception
 * test. */
export interface CExt {
  elem: ValType;
  arrayType: number;
  /** i8 / i16 storage: elements read with array.get_u */
  packed: boolean;
  ctx: ValType;
  externs: Record<string, { params: CT[]; ret: CT; index: number }>;
  excKindGlobal: number;
}

/** Whether `s` contains a `goto label`. */
export function hasGoto(s: Stmt, label: string): boolean {
  switch (s.k) {
    case "goto":
      return s.label === label;
    case "block":
      return s.body.some((b) => hasGoto(b, label));
    case "if":
      return hasGoto(s.t, label) || (s.e !== undefined && hasGoto(s.e, label));
    case "while":
    case "do":
    case "for":
      return hasGoto(s.body, label);
    case "switch":
      return s.clauses.some((cl) => cl.body.some((b) => hasGoto(b, label)));
    case "label":
      return hasGoto(s.s, label);
    default:
      return false;
  }
}
