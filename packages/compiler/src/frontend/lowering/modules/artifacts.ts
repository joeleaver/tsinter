/* The module artifacts: the classes, records and unions the emitted IR module
 * carries, closed over everything the lowered code references. */
import type { Lowerer } from "../lowerer.js";
import { IrClassDef, IrFunction, IrRecordShape, IrUnionDef, RUNTIME_ERROR_CLASSES } from "../../../ir/nodes.js";
import type { ClassInfo } from "../classes/class-info.js";

/** The classes, records, and unions the emitted module carries: exactly
   * what the lowered functions and globals reference, closed transitively
   * over record fields, union arms, class field types, base chains, and
   * WHOLE hierarchies (hierarchy membership decides object layout:
   * dropping an unused subclass must not turn its base into a standalone
   * class at emit time). Registry entries interned while collecting
   * signatures nothing reaches stay out — an unreached type leaves no
   * trace. A referenced class with no registration had its collection
   * deferred: the reference flushes those diagnostics. Methods whose
   * bodies were not lowered leave the def's method list, so vtable slots
   * exist exactly for emitted overrides. */
  export function moduleArtifacts(L: Lowerer, functions: IrFunction[]): {
    classes: IrClassDef[];
    records: IrRecordShape[];
    unions: IrUnionDef[];
  } {
    const classNames = new Set<string>();
    const shapeIds = new Set<string>();
    const unionIds = new Set<string>();
    const pendingClasses: string[] = [];
    const pendingShapes: string[] = [];
    const pendingUnions: string[] = [];
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (node === null || typeof node !== "object") return;
      const rec = node as Record<string, unknown>;
      if (typeof rec["className"] === "string" && !classNames.has(rec["className"])) {
        classNames.add(rec["className"]);
        pendingClasses.push(rec["className"]);
      }
      if (typeof rec["shapeId"] === "string" && !shapeIds.has(rec["shapeId"])) {
        shapeIds.add(rec["shapeId"]);
        pendingShapes.push(rec["shapeId"]);
      }
      if (typeof rec["unionId"] === "string" && !unionIds.has(rec["unionId"])) {
        unionIds.add(rec["unionId"]);
        pendingUnions.push(rec["unionId"]);
      }
      for (const key of Object.keys(rec)) {
        if (key !== "loc") visit(rec[key]);
      }
    };
    visit(functions);
    visit(L.globalsList);
    // The builtin error classes ride EVERY module: the runtime's own throws
    // (JSON/dynCheck/regex failures) mint instances of them whether or not
    // user code mentions Error, and the uncaught printer tells Error
    // payloads apart by their preorder interval — which must therefore be
    // part of this program's numbering (backends stamp it into the
    // runtime's vtables at main).
    for (const name of RUNTIME_ERROR_CLASSES.keys()) {
      if (!classNames.has(name)) {
        classNames.add(name);
        pendingClasses.push(name);
      }
    }
    while (
      pendingClasses.length > 0 ||
      pendingShapes.length > 0 ||
      pendingUnions.length > 0
    ) {
      while (pendingShapes.length > 0) {
        // Declared fields AND the index-signature value type: an
        // overflow-valued shape (`{ [key: string]: {script?: string} }`)
        // references its value shape through indexValue alone.
        const shape = L.shapes.get(pendingShapes.pop()!);
        visit(shape?.fields);
        if (shape?.indexValue) visit(shape.indexValue);
      }
      while (pendingUnions.length > 0) visit(L.unions.get(pendingUnions.pop()!)?.arms);
      while (pendingClasses.length > 0) {
        const name = pendingClasses.pop()!;
        const info = L.classes.get(name);
        if (!info) {
          // Referenced by an emitted type but never registered: collection
          // deferred its diagnostics — a reached reference makes them count.
          L.flushDeferredClass(name);
          continue;
        }
        visit(info.def.fields);
        if (info.base) visit([{ className: info.base.def.name }]);
        if (L.inHierarchy(info)) {
          let root = info;
          while (root.base) root = root.base;
          const wholeTree = (c: ClassInfo): void => {
            visit([{ className: c.def.name }]);
            for (const s of c.subclasses) wholeTree(s);
          };
          wholeTree(root);
        }
      }
    }
    const reachable = L.reachable;
    return {
      classes: [...L.classes.values()]
        .map((c) => c.def)
        .filter((def) => classNames.has(def.name))
        .map((def) => {
          // Generic-class instantiations bypass the reachability gate
          // (demand-driven — every member of a demanded instantiation
          // lowers; see lowerClassMembers), so their defs keep every
          // method: the emitted functions all exist. ABSTRACT entries ride
          // the same rule (noteVirtualEdge marks the abstract declarer, so
          // a dispatched slot keeps its declaration; an unreferenced one
          // drops and the root-most CONCRETE declaration owns the slot).
          const methods =
            reachable === null || def.genericOf !== undefined
              ? (def.methods ?? [])
              : (def.methods?.filter((m) => reachable.has(`%${def.name}.${m}`)) ?? []);
          const abstractMethods = def.abstractMethods?.filter((m) => methods.includes(m)) ?? [];
          const rest = { ...def };
          delete rest.methods;
          delete rest.abstractMethods;
          return {
            ...rest,
            ...(methods.length > 0 ? { methods } : {}),
            ...(abstractMethods.length > 0 ? { abstractMethods } : {}),
          };
        }),
      records: L.shapes.shapes.filter((r) => shapeIds.has(r.id)),
      unions: L.unions.unions.filter((u) => unionIds.has(u.id))
        .map((u) => (L.shapes.opened?.isIn(u.arms) === true ? { ...u, exactTags: true as const } : u)),
    };
  }
