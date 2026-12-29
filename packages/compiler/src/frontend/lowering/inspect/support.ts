/* util.inspect's type support gate: which static types have an inspect
 * lowering (inspectSupport, the deepUnsupportedReason twin) and the
 * error-hierarchy gate (errorRenderable, isErrorClass). */
import { accessorInspectBlocker, accessorInspectedFields } from "./accessor-record.js";
import type { Lowerer } from "../lowerer.js";
import { nodeClassLabel, IrType, RUNTIME_ERROR_CLASSES, shapeHasAccessorSlots, shapeHasIteratorSlot } from "../../../ir/nodes.js";
import type { ClassInfo } from "../classes/class-info.js";
import { askBelow } from "../classes/late-classes.js";

/* ── type support ────────────────────────────────────────────────────── */

/** The error-hierarchy gate: `info`'s instances render through the
 * runtime's name/message/code slots, which subclasses inherit — sound
 * only when NO descendant adds declared fields (they would be own
 * properties Node prints). */
function errorRenderable(info: ClassInfo): boolean {
  // The builtin classes' name/message/code live in runtime slots (the
  // ScrError prefix insp.error reads), not IR fields; only USER-declared
  // fields are own properties the runtime rendering would miss. #private
  // fields are NOT own properties — Node never prints them — so they
  // don't disqualify.
  if (!info.builtinError && info.def.fields.some((f) => !f.name.startsWith("#"))) return false;
  return info.subclasses.every((s) => errorRenderable(s));
}

export function isErrorClass(L: Lowerer, className: string): boolean {
  if (RUNTIME_ERROR_CLASSES.has(className)) return true;
  return L.isSubclassOf(className, "%Error");
}

/** inspUnsupportedReason: the deepUnsupportedReason twin. Fences name the
 * FIRST unsupported constituent. `visiting` terminates recursive shapes
 * and records their existence (the depth-null gate). */
export function inspectSupport(L: Lowerer, t: IrType, visiting: Set<string>, out: { recursive: boolean }): string | null {
  switch (t.kind) {
    case "f64":
    case "string":
    case "bool":
    case "undefinedT":
    case "nullT":
    case "regex":
    case "symbol":
    case "bigint":
    case "dyn":
    case "jsval":
    case "arraybuffer":
      return null;
    case "array":
      return inspectSupport(L, t.elem, visiting, out);
    case "bytes":
      return "typed arrays inside composites have no inspect lowering yet (Buffer's <Buffer ..> form vs Uint8Array's is not recorded in the static type here)";
    case "record": {
      if (visiting.has(t.shapeId)) {
        out.recursive = true;
        return null;
      }
      visiting.add(t.shapeId);
      const shape = L.shapes.get(t.shapeId);
      if (!shape) return "this record shape has no inspect lowering";
      const nodeClass = nodeClassLabel(shape);
      if (nodeClass !== null) {
        return `${nodeClass} instances have no inspect lowering (Node prints the class's own form)`;
      }
      // An iterable record: Node prints its own SYMBOL key
      // (`[Symbol(Symbol.iterator)]: [Function: [Symbol.iterator]]`).
      if (shapeHasIteratorSlot(shape)) {
        return "records carrying a [Symbol.iterator] method have no inspect lowering yet (Node prints the symbol-keyed member — read the properties explicitly)";
      }
      if (shapeHasAccessorSlots(shape)) {
        // accessor-record.ts: labels for the accessors, the data fields
        // rendered as usual.
        const blocker = accessorInspectBlocker(shape);
        if (blocker !== null) return blocker;
        for (const f of accessorInspectedFields(shape)) {
          const why = inspectSupport(L, f.type, visiting, out);
          if (why !== null) return why;
        }
        visiting.delete(t.shapeId);
        return null;
      }
      if (shape.indexValue !== undefined) {
        // PURE index-signature shapes (Record<string, V> — no declared
        // fields) render like the dyn's objects: a runtime key walk
        // (recordOvfKeys), each key through insp.key's bare-or-quoted
        // ladder. Hybrids keep the fence — JS orders integer keys first
        // ACROSS the declared and overflow stores, an interleave the
        // declared-then-overflow walk cannot honor.
        // A hybrid (declared fields AND an index signature) prints its
        // declared fields, then its overflow keys — SEMANTICS.md S031's
        // declared-then-overflow order, as Object.keys answers it. A
        // declared integer-like field name keeps Object.keys' fence.
        if (shape.fields.some((f) => /^(0|[1-9][0-9]{0,9})$/.test(f.name) && Number(f.name) <= 4294967294)) {
          return "index-signature records with an integer-like declared field name have no inspect lowering yet (JS orders integer keys first, across declared and overflow keys)";
        }
        const why = inspectSupport(L, shape.indexValue, visiting, out);
        if (why !== null) return why;
        for (const f of shape.fields) {
          const fwhy = inspectSupport(L, f.type, visiting, out);
          if (fwhy !== null) return fwhy;
        }
        visiting.delete(t.shapeId);
        return null;
      }
      for (const f of shape.fields) {
        const why = inspectSupport(L, f.type, visiting, out);
        if (why !== null) return why;
      }
      visiting.delete(t.shapeId);
      return null;
    }
    case "map": {
      const keyWhy = inspectSupport(L, t.key, visiting, out);
      if (keyWhy !== null) return keyWhy;
      return inspectSupport(L, t.value, visiting, out);
    }
    case "set":
      return inspectSupport(L, t.elem, visiting, out);
    case "union": {
      const def = L.unions.get(t.unionId);
      if (!def) return "this union has no inspect lowering";
      if (visiting.has(t.unionId)) {
        out.recursive = true;
        return null;
      }
      visiting.add(t.unionId);
      for (const arm of def.arms) {
        const why = inspectSupport(L, arm, visiting, out);
        if (why !== null) return why;
      }
      visiting.delete(t.unionId);
      return null;
    }
    case "func":
      return "function values have no inspect lowering (no runtime name exists — Node prints '[Function: name]'; pass the function's declared identifier directly to util.inspect for the baked form)";
    case "object": {
      const info = L.classes.get(t.className);
      if (!info) return `class '${t.className}' has no inspect lowering`;
      if (isErrorClass(L, t.className)) {
        // (A class expression that is a CommonJS module's whole export may be
        // met later; every other class below an Error is known before any body.)
        return askBelow(L, info, "fields a print shows", () => errorRenderable(info))
          ? null
          : "error subclasses with declared fields have no inspect lowering yet (the extra own properties are runtime-dynamic)";
      }
      if (askBelow(L, info, "any body", () => info.subclasses.length > 0)) {
        return `inspect of '${t.className}' values is not lowered (the class has subclasses — the runtime value's constructor name and fields are dynamic)`;
      }
      if (visiting.has(t.className)) {
        out.recursive = true;
        return null;
      }
      visiting.add(t.className);
      // #private fields never print (Node omits them — not own
      // properties), so their types don't gate support.
      for (const f of info.def.fields) {
        if (f.name.startsWith("#")) continue;
        const why = inspectSupport(L, f.type, visiting, out);
        if (why !== null) return why;
      }
      visiting.delete(t.className);
      return null;
    }
    default:
      return `'${L.fmt(t)}' values have no inspect lowering`;
  }
}
