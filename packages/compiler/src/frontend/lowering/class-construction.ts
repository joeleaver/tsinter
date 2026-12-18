/* How far an instance is built (GH #307, SEMANTICS.md S125).
 *
 * Being an instance of D does not give an object D's fields: the class's own
 * fields exist once its constructor has defined them, after super()
 * returned. Until then (a rest in a base constructor, in a method it or a
 * field initializer calls) and for good where a constructor threw and the
 * instance leaked, the object has the base's fields only. An object rest
 * that copies a subclass's fields (class-rest-judge.ts) has to know, so the
 * instances of its static class S carry a hidden number:
 *
 *   0                  not even S's own fields are known to be there
 *   2 * depth(C) - 1   C's own fields are being defined: some are there
 *   2 * depth(C)       C's are there, and no class's further down
 *
 * with depth the length of the base chain. The constructors of S and of the
 * subclasses that add a field store it. A field with no initializer is there
 * from the define on, but holds undefined until the constructor assigns it,
 * which a plain `number` slot does not say: such a class counts as built
 * when its constructor returns.
 *
 * Only a program with such a rest has the field: it and the stores are
 * added to the finished IR (class-rest-judge.ts asks for them). */
import { BOOL, F64, type IrExpr, type IrStmt, type SrcLoc } from "../../ir/nodes.js";
import type { ClassInfo } from "./classes/class-info.js";
import type { Lowerer } from "./lowerer.js";
import { copiedByRest } from "./class-rest.js";
import { bin, num } from "./record-order/ir.js";
import { subclassesOf } from "./rest-keys.js";

/** Where a constructor gives the instance its class's own fields. */
export interface CtorInits {
  thisId: string;
  /** The statement before them (a derived class's super() call). */
  after: IrStmt | null;
  inits: readonly IrStmt[];
}

const depth = (c: ClassInfo): number => (c.base === null ? 1 : 1 + depth(c.base));

/** Does the class's constructor leave one of its fields to an assignment in
 * its own body? */
function assignsLater(info: ClassInfo): boolean {
  const params = new Set((info.paramProps ?? []).map((p) => p.name));
  return info.fieldOrder.some((f) => !f.initializer && copiedByRest(f.name) && !params.has(f.name));
}

/** The hidden field of `base`'s instances, with its stores added to the
 * constructors, or null where a constructor has no known place for one. */
export function builtField(L: Lowerer, functions: readonly { name: string; body: IrStmt[] }[], base: ClassInfo): string | null {
  const known = L.builtFields.get(base.def.name);
  if (known !== undefined) return known;
  const name = `#%built.${base.def.name}`;
  const subs = subclassesOf(L, base);
  const own = new Set(base.def.fields.map((f) => f.name));
  const marked = [base, ...subs.filter((c) => c.fieldOrder.some((f) => !own.has(f.name) && copiedByRest(f.name)))];
  const edits: (() => void)[] = [];
  for (const c of marked) {
    const ctor = functions.find((f) => f.name === `%${c.def.name}.constructor`);
    if (ctor === undefined) continue; // never constructed
    const at = L.ctorInits.get(c.def.name);
    // (A `seedOnly` define stores nothing and may be gone; a class with one
    // that is not a parameter property's is built at its end anyway.)
    const last = at === undefined ? null : at.inits.filter((s) => !(s.kind === "fieldSet" && s.seedOnly === true)).at(-1) ?? at.after;
    const start = at?.after ? ctor.body.indexOf(at.after) + 1 : 0;
    const end = last === null ? start : ctor.body.indexOf(last) + 1;
    if (at === undefined || (c !== base && start === 0) || (last !== null && end === 0)) {
      L.builtFields.set(base.def.name, null);
      return null;
    }
    const store = (value: number): IrStmt => {
      const loc = ctor.body[0]?.loc ?? c.def.loc;
      return { kind: "fieldSet", obj: { kind: "varRef", localId: at.thisId, type: { kind: "object", className: c.def.name }, loc }, className: c.def.name, field: name, value: num(value, loc), loc };
    };
    edits.push(() => {
      const done = 2 * depth(c);
      if (assignsLater(c)) {
        beforeReturns(ctor.body, () => store(done));
        ctor.body.push(store(done));
      } else ctor.body.splice(end, 0, store(done));
      if (c !== base) ctor.body.splice(start, 0, store(done - 1));
    });
  }
  for (const e of edits) e();
  const slot = base.def.fields.length;
  for (const c of [base, ...subs]) c.def.fields.splice(slot, 0, { name, type: F64 });
  L.builtFields.set(base.def.name, name);
  return name;
}

/** Puts a statement before every `return` of a function's own body. */
function beforeReturns(body: IrStmt[], make: () => IrStmt): void {
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (let i = n.length - 1; i >= 0; i--) {
        const at = n[i] as { kind?: unknown } | null;
        visit(at);
        if (at !== null && typeof at === "object" && at.kind === "return") n.splice(i, 0, make());
      }
      return;
    }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "loc") visit(v);
  };
  visit(body);
}

/** Is the instance `src` (read at the class `base`, whose hidden field is
 * `field`) known to have all of `c`'s fields, if it is an instance of `c`? */
export function isBuiltAs(base: ClassInfo, field: string, src: IrExpr, c: ClassInfo, loc: SrcLoc): IrExpr {
  return bin(">=", builtOf(base, field, src, loc), num(2 * depth(c), loc), loc);
}

/** Is which of `c`'s fields the instance `src` of `c` has not known: they
 * are being defined, or `base`'s own are? */
export function isBeingBuilt(base: ClassInfo, field: string, src: IrExpr, c: ClassInfo, loc: SrcLoc): IrExpr {
  const or = (left: IrExpr, right: IrExpr): IrExpr => ({ kind: "logical", op: "||", left, right, type: BOOL, loc });
  const own: IrExpr = { kind: "unary", op: "!", operand: isBuiltAs(base, field, src, base, loc), type: BOOL, loc };
  return or(own, bin("===", builtOf(base, field, src, loc), num(2 * depth(c) - 1, loc), loc));
}

function builtOf(base: ClassInfo, field: string, src: IrExpr, loc: SrcLoc): IrExpr {
  return { kind: "fieldGet", obj: src, className: base.def.name, field, type: F64, loc };
}
