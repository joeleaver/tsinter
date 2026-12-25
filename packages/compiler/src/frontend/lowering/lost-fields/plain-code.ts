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

/** Does the function `name`, with all it calls, consist of plain code? */
export function runsPlainly(functions: readonly IrFunction[], name: string): boolean {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const seen = new Set<string>();
  const reach = (callee: string): boolean => {
    if (seen.has(callee)) return true;
    seen.add(callee);
    const fn = byName.get(callee);
    return fn !== undefined && fn.async !== true && fn.generator === undefined && fn.body.every(plain);
  };
  const plain = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every(plain);
    const node = n as Node;
    const kind = node["kind"];
    if (typeof kind === "string" && !PLAIN.has(kind)) {
      if (kind === "call") {
        if (!reach(node["callee"] as string)) return false;
      } else if (kind === "strConcat") {
        // (`+` of an undefined string and a number stops: S119 (h).)
        if (node["undefNaN"] !== undefined) return false;
      } else if (kind === "toString") {
        if (!isPrimitive(node["operand"])) return false;
      } else if (kind === "intrinsic") {
        const { name: what, args } = node as { name: string; args: unknown[] };
        if ((what !== "console.log" && what !== "console.error") || !args.every(isPrimitive)) return false;
      } else if (kind === "new") {
        // (One of the program's own classes runs its constructor.)
        if (!BUILTIN_ERRORS.has(node["className"] as string)) return false;
      } else if (kind === "libCall") {
        if (node["fn"] !== "error.new") return false;
      } else if (kind === "dynFrom") {
        if ((node["value"] as Node)["kind"] !== "unitLit") return false;
      } else if (kind === "arrIntrinsic") {
        if (node["method"] !== "push") return false;
      } else {
        return false;
      }
    }
    return Object.entries(node).every(([k, x]) => k === "type" || k === "loc" || plain(x));
  };
  return reach(name);
}

/** Do all functions the program puts into the slot `field` of a `shapeId`
 * record run plainly? */
export function slotRunsPlainly(functions: readonly IrFunction[], shapeId: string, field: string): boolean {
  const visit = (n: unknown): boolean => {
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every(visit);
    const node = n as Node;
    if (node["kind"] === "recordSet" && node["shapeId"] === shapeId && node["field"] === field) return false;
    if (node["kind"] === "recordLit" && (node["type"] as { shapeId?: string }).shapeId === shapeId) {
      for (const f of node["fields"] as { name: string; value: Node }[]) {
        if (f.name !== field || f.value["kind"] === "slotUndef") continue;
        if (f.value["kind"] !== "closure" || !runsPlainly(functions, f.value["fnName"] as string)) return false;
      }
    }
    return Object.entries(node).every(([k, x]) => k === "type" || k === "loc" || visit(x));
  };
  return functions.every((f) => visit(f.body));
}
