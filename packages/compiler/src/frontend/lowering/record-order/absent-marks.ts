/* Where a module can note an explicit undefined (SEMANTICS.md S119 (i), GH
 * #1066). Together with a missing key such a note makes `undef.fieldAbsent`
 * stop the program by name, so a module that has only one of them can ask as
 * often as it likes. */
import { isPlainField, notesNoUndef } from "../../../ir/stored-undef.js";
import type { IrExpr, IrFunction, IrModule, IrStmt } from "../../../ir/nodes.js";
import { eachNode, type Node } from "./held-state.js";

/** Is `v` never undefined? (A copy's read notes nothing where it is stored, but
 * a variable that holds what it gave can be undefined, and is noted.) */
const given = (v: Node, known: (id: string) => boolean): boolean => {
  if (v.kind === "ternary") return given(v["then"] as Node, known) && given(v["else_"] as Node, known);
  return v.kind !== "recordGet" && notesNoUndef(v, known);
};

/** The stores into plain record fields that may meet undefined. `otherwise`:
 * the functions something other than a plain call runs. */
export function undefStores(mod: IrModule, otherwise: ReadonlySet<string>): Node[] {
  const values = localValues(mod, otherwise);
  // Up from nothing known: a local is known once all it is ever given is.
  // (Fewer rounds than it takes only leave some unknown.)
  const known = new Map<string, Set<string>>(mod.functions.map((f) => [f.name, new Set()]));
  for (let grew = true, round = 0; grew && round < ROUNDS; round++) {
    grew = false;
    for (const [fn, locals] of values) {
      const has = known.get(fn)!;
      for (const [id, values] of locals) {
        if (has.has(id) || !values.every((g) => given(g.value, (x) => known.get(g.fn)!.has(x)))) continue;
        has.add(id);
        grew = true;
      }
    }
  }
  const out: Node[] = [];
  for (const f of mod.functions) {
    const has = known.get(f.name)!;
    const meets = (v: IrExpr): boolean => isPlainField(v.type) && !notesNoUndef(v, (x) => has.has(x));
    eachNode(f.body, (n) => {
      if (n.kind === "recordSet" ? meets(n["value"] as IrExpr) : n.kind === "recordLit" && (n["fields"] as { value: IrExpr; drop?: boolean }[]).some((x) => x.drop !== true && meets(x.value))) out.push(n);
    });
  }
  return out;
}

interface Given { value: Node; fn: string }

/** By function and local: every value the local is given. Left out are locals
 * that other code can write, that may be read before they have a value, or
 * that anything not listed here names. */
function localValues(mod: IrModule, otherwise: ReadonlySet<string>): Map<string, Map<string, Given[]>> {
  const fns = new Map(mod.functions.map((f) => [f.name, f] as const));
  const out = new Map<string, Map<string, Given[]>>();
  const closed = (f: IrFunction): boolean => !otherwise.has(f.name) && f.name !== mod.entry && f.async !== true && f.generator === undefined;
  for (const f of mod.functions) {
    const params = new Set(f.params.map((p) => p.localId));
    const ids = f.locals.filter((l) => l.boxed !== true && l.tdz !== true && (!params.has(l.id) || closed(f))).map((l) => l.id);
    out.set(f.name, new Map(ids.map((id) => [id, []])));
  }
  for (const f of mod.functions) {
    const mine = out.get(f.name)!;
    const drop = (id: string): void => void mine.delete(id);
    eachNode(f.body, (n) => {
      for (const [k, v] of Object.entries(n)) if (k !== "loc" && !(k === "localId" && LOCAL.has(n.kind))) names(v, drop);
      if (n.kind === "varDecl" || n.kind === "assign" || n.kind === "assignExpr") {
        const value = (n["init"] ?? n["value"]) as Node | null | undefined;
        if (value === null || value === undefined) drop(n["localId"] as string);
        else mine.get(n["localId"] as string)?.push({ value, fn: f.name });
      }
      // (the loop's other values are not looked at)
      if (n.kind === "forOf") {
        const list = n["iterable"] as Node;
        if (list.kind !== "arrayLit") drop(n["localId"] as string);
        else for (const value of list["elems"] as Node[]) mine.get(n["localId"] as string)?.push({ value, fn: f.name });
      }
      const callee = n.kind === "call" ? fns.get(n["callee"] as string) : undefined;
      callee?.params.forEach((p, i) => {
        const value = (n["args"] as Node[])[i];
        const theirs = out.get(callee.name)!;
        if (value === undefined) theirs.delete(p.localId);
        else theirs.get(p.localId)?.push({ value, fn: f.name });
      });
    });
  }
  // One that nothing gives a value has none.
  for (const locals of out.values()) for (const [id, values] of locals) if (values.length === 0) locals.delete(id);
  return out;
}

/** Every text in `v` that is not in a node of its own. */
function names(v: unknown, f: (name: string) => void): void {
  if (typeof v === "string") f(v);
  else if (v !== null && typeof v === "object" && typeof (v as Node).kind !== "string") for (const x of Object.values(v)) names(x, f);
}

const ROUNDS = 16;
const LOCAL: ReadonlySet<string> = new Set<IrExpr["kind"] | IrStmt["kind"]>(["varRef", "varDecl", "assign", "assignExpr", "forOf"]);
