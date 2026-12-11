/* The class graph shared by the WasmGC lanes (and, until milestone N4
 * deletes them, the C/LLVM ones): base/children links, the whole-program
 * preorder numbering behind O(1) instanceof, hierarchy membership and the
 * per-hierarchy virtual slot lists. Pure IR functions; lifted out of
 * backend/llvm/classes.ts unchanged (N4 PR 1). */
import type { IrClassDef, IrFunction, IrModule } from "../../ir/nodes.js";

/** One virtual method slot of a hierarchy: the ROOT-MOST declaring class
 * owns the slot; its declaration's IrFunction fixes the slot's ABI (the
 * frontend's override exactness makes every implementation identical). */
export interface LlVtSlot {
  method: string;
  declarer: LlClassMeta;
  fn: IrFunction;
}

/** Per-class node of the class graph — the CEmitter ClassMeta shape. */
export interface LlClassMeta {
  def: IrClassDef;
  base: LlClassMeta | null;
  children: LlClassMeta[];
  root: LlClassMeta;
  pre: number;
  post: number;
  hierarchy: boolean;
  /** Root classes: the hierarchy's slots in DFS-declaration order. */
  slots: LlVtSlot[];
}

/** The class graph: link base/children, number the forest in preorder
 * (roots and children in module class order — the SAME numbering the C
 * backend computes, so instanceof agrees between backends and with the
 * runtime's stamped error vtables), and compute each hierarchy's virtual
 * slots — a class's method gets a slot iff no ancestor declares it AND some
 * strict descendant redeclares it (whole-program devirtualization).
 * Ported from the CEmitter constructor. */
export function buildClassGraph(mod: IrModule, fnByName: Map<string, IrFunction>): Map<string, LlClassMeta> {
  const metaMap = new Map<string, LlClassMeta>();
  for (const cls of mod.classes ?? []) {
    metaMap.set(cls.name, {
      def: cls,
      base: null,
      children: [],
      root: undefined as unknown as LlClassMeta,
      pre: 0,
      post: 0,
      hierarchy: false,
      slots: [],
    });
  }
  for (const meta of metaMap.values()) {
    if (meta.def.base === undefined) continue;
    const base = metaMap.get(meta.def.base);
    if (!base) throw new Error(`llvm emitter bug: undeclared base class ${meta.def.base}`);
    meta.base = base;
    base.children.push(meta);
  }
  let preCounter = 0;
  const number = (meta: LlClassMeta, root: LlClassMeta): void => {
    meta.root = root;
    meta.pre = preCounter++;
    for (const c of meta.children) number(c, root);
    meta.post = preCounter - 1;
  };
  for (const meta of metaMap.values()) {
    if (meta.base === null) number(meta, meta);
    meta.hierarchy = meta.base !== null || meta.children.length > 0;
  }
  const declares = (m: LlClassMeta, method: string): boolean => m.def.methods?.includes(method) ?? false;
  const declaredBelow = (m: LlClassMeta, method: string): boolean =>
    m.children.some((c) => declares(c, method) || declaredBelow(c, method));
  const collectSlots = (m: LlClassMeta, root: LlClassMeta): void => {
    for (const method of m.def.methods ?? []) {
      let inherited = false;
      for (let a = m.base; a; a = a.base) inherited ||= declares(a, method);
      if (!inherited && declaredBelow(m, method)) {
        let fn = fnByName.get(`%${m.def.name}.${method}`);
        if (!fn && m.def.abstractMethods?.includes(method)) {
          // Abstract declarer: the slot ABI comes from any concrete
          // descendant implementation; none anywhere means the slot can
          // never dispatch (only abstract classes declare it) — skip.
          const findImpl = (c: LlClassMeta): IrFunction | undefined => {
            for (const child of c.children) {
              const f = declares(child, method) && !child.def.abstractMethods?.includes(method)
                ? fnByName.get(`%${child.def.name}.${method}`)
                : undefined;
              const found = f ?? findImpl(child);
              if (found) return found;
            }
            return undefined;
          };
          fn = findImpl(m);
          if (!fn) continue;
        }
        if (!fn) throw new Error(`llvm emitter bug: missing method function %${m.def.name}.${method}`);
        root.slots.push({ method, declarer: m, fn });
      }
    }
    for (const c of m.children) collectSlots(c, root);
  };
  for (const meta of metaMap.values()) {
    if (meta.base === null && meta.hierarchy) collectSlots(meta, meta);
  }
  return metaMap;
}

/** The root's slot list as seen by one class: the implementation the class
 * dispatches to, or null outside the slot's declaring subtree / on a
 * fully-abstract chain (vtEntriesFor, ported). */
export function vtEntriesFor(meta: LlClassMeta): { slot: LlVtSlot; impl: LlClassMeta | null }[] {
  return meta.root.slots.map((slot) => {
    if (!(slot.declarer.pre <= meta.pre && meta.pre <= slot.declarer.post)) {
      return { slot, impl: null };
    }
    for (let c: LlClassMeta | null = meta; c; c = c.base) {
      if (c.def.methods?.includes(slot.method) && !c.def.abstractMethods?.includes(slot.method)) {
        return { slot, impl: c };
      }
    }
    if (meta.def.abstract === true) return { slot, impl: null };
    throw new Error(`llvm emitter bug: no implementation of ${slot.method} for ${meta.def.name}`);
  });
}
