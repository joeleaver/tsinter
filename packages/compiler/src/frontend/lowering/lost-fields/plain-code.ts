/* Which functions surely run to their end, or throw as in Node.
 *
 * A rest that asks a copy for its original (rest-over-copy.ts) runs the
 * getters the copy had lost, as JavaScript does. A program without that ran
 * none of them, so one that would stop there by name (S122) must not run:
 * a getter is run only if everything it can reach is in the lists below.
 * They are short on purpose, and a kind they do not name counts as one that
 * may stop. */
import type { IrFunction, IrType } from "../../../ir/nodes.js";

type Node = Record<string, unknown>;

/** Statements, and expressions on typed values, that have no stop of their
 * own: a read of a missing member throws Node's TypeError (S119). An array
 * store is not here (it can make a hole, which others stop at), nor is
 * anything dynamic. */
const PLAIN: ReadonlySet<string> = new Set([
  "varDecl", "assign", "exprStmt", "if", "while", "doWhile", "for", "return", "break", "continue", "block", "throw", "tryCatch",
  "fieldSet", "recordSet",
  "numLit", "strLit", "boolLit", "unitLit", "slotUndef", "isUndef", "varRef", "selfRef", "bin", "unary", "incDec", "fieldIncDec",
  "assignExpr", "toBool", "logical", "strEq", "strCmp", "ternary", "nullish", "unionWrap", "unionIsTag", "seqExpr", "closure",
  "arrayLit", "recordLit", "recordGet", "fieldGet", "arrayGet", "upcast",
]);

const BUILTIN_ERRORS: ReadonlySet<string> = new Set(["%Error", "%TypeError", "%RangeError", "%SyntaxError"]);

const isPrimitive = (e: unknown): boolean => ["f64", "string", "bool"].includes((e as { type: IrType }).type.kind);

/** The plain functions of one program. */
export class PlainCode {
  private readonly byName: ReadonlyMap<string, IrFunction>;
  /** Those known to be plain, with all they call. */
  private readonly known = new Set<string>();
  /** What the program puts into each slot of a record, by shape and field;
   * null where some of it is no closure made there. */
  private slots: Map<string, Set<string> | null> | null = null;

  constructor(private readonly functions: readonly IrFunction[]) {
    this.byName = new Map(functions.map((f) => [f.name, f]));
  }

  /** The functions the program puts into the slot `field` of a `shapeId`
   * record; null where not all are known to run plainly. */
  inSlot(shapeId: string, field: string): readonly string[] | null {
    const names = (this.slots ??= this.collectSlots()).get(slotKey(shapeId, field));
    if (names === undefined) return [];
    return names !== null && [...names].every((name) => this.runsPlainly(name)) ? [...names] : null;
  }

  private collectSlots(): Map<string, Set<string> | null> {
    const slots = new Map<string, Set<string> | null>();
    const visit = (n: unknown): void => {
      if (n === null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(visit);
      const node = n as Node;
      if (node["kind"] === "recordSet") slots.set(slotKey(node["shapeId"] as string, node["field"] as string), null);
      if (node["kind"] === "recordLit") {
        for (const f of node["fields"] as { name: string; value: Node }[]) {
          const key = slotKey((node["type"] as { shapeId: string }).shapeId, f.name);
          const had = slots.get(key);
          if (had === null || f.value["kind"] === "slotUndef") continue;
          if (f.value["kind"] !== "closure") slots.set(key, null);
          else if (had === undefined) slots.set(key, new Set([f.value["fnName"] as string]));
          else had.add(f.value["fnName"] as string);
        }
      }
      for (const [k, x] of Object.entries(node)) if (k !== "type" && k !== "loc") visit(x);
    };
    for (const f of this.functions) visit(f.body);
    return slots;
  }

  /** Does the function `name`, with all it calls, consist of plain code? */
  private runsPlainly(name: string): boolean {
    const seen = new Set([name]);
    for (const callee of seen) {
      if (this.known.has(callee)) continue;
      const fn = this.byName.get(callee);
      if (fn === undefined || fn.async === true || fn.generator !== undefined || !isPlain(fn.body, (next) => seen.add(next))) return false;
    }
    for (const callee of seen) this.known.add(callee);
    return true;
  }
}

const slotKey = (shapeId: string, field: string): string => `${shapeId}\0${field}`;

/** Is `n` plain, but for the functions it calls? `call` is told of those. */
function isPlain(n: unknown, call: (callee: string) => void): boolean {
  if (n === null || typeof n !== "object") return true;
  if (Array.isArray(n)) return n.every((x) => isPlain(x, call));
  const node = n as Node;
  const kind = node["kind"];
  if (typeof kind === "string" && !PLAIN.has(kind)) {
    switch (kind) {
      case "call": call(node["callee"] as string); break;
      // (`+` of an undefined string and a number stops: S119 (h).)
      case "strConcat": if (node["undefNaN"] !== undefined) return false; break;
      case "toString": if (!isPrimitive(node["operand"])) return false; break;
      case "intrinsic": {
        const { name: what, args } = node as { name: string; args: unknown[] };
        if ((what !== "console.log" && what !== "console.error") || !args.every(isPrimitive)) return false;
        break;
      }
      // (One of the program's own classes runs its constructor.)
      case "new": if (!BUILTIN_ERRORS.has(node["className"] as string)) return false; break;
      case "libCall": if (node["fn"] !== "error.new") return false; break;
      case "dynFrom": if ((node["value"] as Node)["kind"] !== "unitLit") return false; break;
      case "arrIntrinsic": if (node["method"] !== "push") return false; break;
      default: return false;
    }
  }
  return Object.entries(node).every(([k, x]) => k === "type" || k === "loc" || isPlain(x, call));
}
