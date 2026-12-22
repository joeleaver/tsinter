/* The void verifier: a `() => void` call's value is never read by a place
 * that does not know it is one (SEMANTICS.md S083).
 *
 * In void mode a used void call's value, and a `void` variable or
 * parameter, have the IR kind voidResult (void-narrow.ts). This pass walks
 * the lowered program before voidResult is erased (void-erase.ts) and
 * refuses (SC1090) any voidResult-typed expression whose parent is not one
 * of the places that carry it as it is:
 *
 *   a store into a voidResult place   a variable's initializer or an
 *                                     assignment to it, an argument for a
 *                                     voidResult parameter (of a function,
 *                                     a function value, a constructor or
 *                                     a method)
 *   a value passing it through        a sequence's result, a ternary's
 *                                     branch, both typed voidResult
 *   a statement that drops it         an expression statement (one marked
 *                                     `gives` hands it to the caller of a
 *                                     void function, void-results.ts)
 *
 * Every other consumer reads it through a door of void-narrow.ts, whose
 * results are no voidResult. So a consumer that was never taught about
 * voidResult refuses the program by name here, instead of reading what the
 * function gave as undefined. */
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrFunction, IrType, SrcLoc } from "../../../ir/nodes.js";
import { unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";

type Node = Record<string, unknown>;

const isExpr = (v: unknown): v is IrExpr => typeof v === "object" && v !== null && !Array.isArray(v) && "kind" in v && "type" in v && "loc" in v;
const isVoidResult = (t: IrType | undefined): boolean => t?.kind === "voidResult";

/** Refuses each untaught read in `functions` (the whole lowered program). */
export function verifyVoidResults(L: Lowerer, functions: readonly IrFunction[]): void {
  for (const { loc, by } of untaughtReads(L, functions)) {
    const d = unsupportedDiag("SC1090", loc, `a '() => void' function's result used by an operation that cannot take the value it returned ('${by}')`);
    L.voidReads.refused.push(d);
    L.pushDiag(d);
  }
}

/** The voidResult expressions read by a place that was not taught to keep
 * or to read one, with the IR kind and field of that place. */
export function untaughtReads(L: Lowerer, functions: readonly IrFunction[]): { loc: SrcLoc; by: string }[] {
  const found: { loc: SrcLoc; by: string }[] = [];
  const byName = new Map(functions.map((f) => [f.name, f]));
  const globals = new Map(L.globalsList.map((g) => [g.id, g.type]));
  for (const fn of functions) {
    const locals = new Map<string, IrType>(globals);
    for (const p of fn.params) locals.set(p.localId, p.type);
    for (const l of fn.locals) locals.set(l.id, l.type);
    /** The parameter type `args[i]` of `parent` is passed for, if known. */
    const paramType = (parent: Node, i: number): IrType | undefined => {
      if (parent["kind"] === "call") return byName.get(parent["callee"] as string)?.params[i]?.type;
      // A constructor's own parameters follow `this`; a method's receiver
      // is its first argument as its first parameter (a `super(...)` is a
      // plain call of the base constructor, `this` first).
      if (parent["kind"] === "new") return byName.get(`%${parent["className"] as string}.constructor`)?.params[i + 1]?.type;
      if (parent["kind"] === "virtualCall") return byName.get(`%${parent["className"] as string}.${parent["method"] as string}`)?.params[i]?.type;
      if (parent["kind"] === "callValue") {
        const t = (parent["callee"] as IrExpr).type;
        return t.kind === "func" ? t.params[i] : undefined;
      }
      return undefined;
    };
    const carries = (parent: Node, key: string, index: number): boolean => {
      switch (parent["kind"]) {
        case "varDecl":
          return key === "init" && isVoidResult(locals.get(parent["localId"] as string));
        // (An assignment's own value is a voidResult too, or the view of
        // it a door of void-narrow.ts reads.)
        case "assign":
        case "assignExpr":
          return key === "value" && isVoidResult(locals.get(parent["localId"] as string));
        case "seqExpr":
          return key === "result" && isVoidResult(parent["type"] as IrType);
        case "ternary":
          return key !== "cond" && isVoidResult(parent["type"] as IrType);
        case "exprStmt":
          return true;
        case "call":
        case "callValue":
        case "new":
        case "virtualCall":
          return key === "args" && isVoidResult(paramType(parent, index));
        default:
          return false;
      }
    };
    const visit = (node: unknown): void => {
      if (node === null || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const parent = node as Node;
      for (const key of Object.keys(parent)) {
        if (key === "type" || key === "loc") continue;
        const child = parent[key];
        const kids = Array.isArray(child) ? child : [child];
        kids.forEach((kid, index) => {
          if (isExpr(kid) && isVoidResult(kid.type) && !carries(parent, key, index)) {
            found.push({ loc: kid.loc, by: `${String(parent["kind"])}.${key}` });
          }
        });
        visit(child);
      }
    };
    visit(fn.body);
  }
  return found;
}
