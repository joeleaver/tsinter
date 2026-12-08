/* IR validation — runs on every compile as the backstop for frontend bugs.
 * A violation is an internal compiler error (the frontend should never
 * produce invalid IR), but it still carries the user's source location:
 * an ICE that points at source is a gift to whoever debugs it.
 *
 * The module-level checks (validateModule) and the library-mode state the
 * function checks read. */
import {
  type IrClassDef,
  type IrFunction,
  type IrModule,
  type IrRecordShape,
  type IrType,
  type IrUnionDef,
  type SrcLoc,
  isSupportedIndexValue,
  isUnitType,
  typeEquals,
  unionFuncSetArmsOk,
} from "../nodes.js";
import { validateFunction } from "./function.js";

export interface IrValidationError {
  message: string;
  loc: SrcLoc;
}

/** Library mode's host imports, by "module.name" (validateModule sets it
 * for the duration of one validation). */
export let hostImports = new Map<string, NonNullable<IrModule["wasmLib"]>["imports"][number]>();

/** The WasmGC lanes emit a seqExpr's statements as an ordinary body inside
 * the expression, so an `if` may sit there (a member assignment used as a
 * value whose write guards its receiver); the C emission point cannot. */
export let seqIfOk = false;

export function validateModule(mod: IrModule): IrValidationError[] {
  hostImports = new Map((mod.wasmLib?.imports ?? []).map((i) => [`${i.module}.${i.name}`, i]));
  seqIfOk = mod.undefSlots === true;
  const errors: IrValidationError[] = [];
  const functionsByName = new Map<string, IrFunction>();
  for (const fn of mod.functions) {
    if (functionsByName.has(fn.name)) {
      errors.push({ message: `duplicate function "${fn.name}"`, loc: fn.loc });
    }
    if (fn.async && fn.generator !== undefined) {
      errors.push({ message: `function "${fn.name}" is both async and a generator (async generators are fenced)`, loc: fn.loc });
    }
    functionsByName.set(fn.name, fn);
  }
  const ffiByName = new Map<string, NonNullable<IrModule["ffiImports"]>[number]>();
  const ffiSymbols = new Set<string>();
  const moduleLoc: SrcLoc = { file: mod.sourceFile, start: 0, end: 0 };
  for (const entry of mod.ffiImports ?? []) {
    if (ffiByName.has(entry.name)) {
      errors.push({ message: `duplicate FFI binding "${entry.name}"`, loc: moduleLoc });
    }
    if (ffiSymbols.has(entry.symbol)) {
      errors.push({ message: `duplicate FFI symbol "${entry.symbol}"`, loc: moduleLoc });
    }
    ffiByName.set(entry.name, entry);
    ffiSymbols.add(entry.symbol);
  }
  // The lib section (library mode): every mapped function exists, is
  // synchronous, and its IR signature fits the declared marshalling
  // classes — the SC4xxx refusals ran before this landed on the module, so
  // a violation here is a compiler bug like any other validation error.
  if (mod.lib !== undefined) {
    const entryLoc: SrcLoc = { file: mod.sourceFile, start: 0, end: 0 };
    for (const e of mod.lib.exports) {
      const fn = functionsByName.get(e.fnName);
      if (!fn) {
        errors.push({ message: `library export "${e.symbol}": missing function "${e.fnName}"`, loc: entryLoc });
        continue;
      }
      if (fn.async === true || fn.generator !== undefined) {
        errors.push({ message: `library export "${e.symbol}": "${e.fnName}" is async/generator`, loc: fn.loc });
      }
      if (fn.captures !== undefined) {
        errors.push({ message: `library export "${e.symbol}": "${e.fnName}" captures an environment`, loc: fn.loc });
      }
      if (fn.params.length !== e.params.length) {
        errors.push({
          message: `library export "${e.symbol}": ${e.params.length} marshalling classes over ${fn.params.length} params`,
          loc: fn.loc,
        });
        continue;
      }
      const fits = (cls: string, t: IrType): boolean =>
        cls === "bool"
          ? t.kind === "bool"
          : cls === "string"
            ? t.kind === "string"
            : cls === "bytes"
              ? t.kind === "bytes" && t.elem === "u8"
              : t.kind === "f64"; // f64 + the integer plumbing classes
      e.params.forEach((cls, i) => {
        if (!fits(cls, fn.params[i]!.type)) {
          errors.push({
            message: `library export "${e.symbol}": param ${i} class "${cls}" over IR type "${fn.params[i]!.type.kind}"`,
            loc: fn.loc,
          });
        }
      });
      if (e.returns === "void" ? fn.returnType.kind !== "void" : !fits(e.returns, fn.returnType)) {
        errors.push({
          message: `library export "${e.symbol}": return class "${e.returns}" over IR type "${fn.returnType.kind}"`,
          loc: fn.loc,
        });
      }
    }
    if (!functionsByName.has(mod.entry)) {
      errors.push({ message: `library module missing its entry function "${mod.entry}"`, loc: entryLoc });
    }
  }
  const classesByName = new Map<string, IrClassDef>();
  for (const cls of mod.classes ?? []) {
    if (classesByName.has(cls.name)) {
      errors.push({ message: `duplicate class "${cls.name}"`, loc: cls.loc });
    }
    classesByName.set(cls.name, cls);
    const seen = new Set<string>();
    for (const f of cls.fields) {
      if (seen.has(f.name)) {
        errors.push({ message: `class ${cls.name}: duplicate field "${f.name}"`, loc: cls.loc });
      }
      seen.add(f.name);
      if (isUnitType(f.type)) {
        errors.push({ message: `class ${cls.name}: field "${f.name}" is ${f.type.kind}`, loc: cls.loc });
      }
    }
    // Constructor presence is checked at `new` sites (below): a class kept
    // only for its layout/type (reachability never constructs it) carries
    // no constructor function, and that is fine — nothing calls it.
    // ABSTRACT entries are declarations without bodies by definition — no
    // module function exists for them (and must not).
    for (const m of cls.abstractMethods ?? []) {
      if (!cls.methods?.includes(m)) {
        errors.push({ message: `class ${cls.name}: abstract method "${m}" not in methods`, loc: cls.loc });
      }
      if (functionsByName.has(`%${cls.name}.${m}`)) {
        errors.push({ message: `class ${cls.name}: abstract method "${m}" has a function`, loc: cls.loc });
      }
    }
    for (const m of cls.methods ?? []) {
      if (cls.abstractMethods?.includes(m)) continue;
      if (!functionsByName.has(`%${cls.name}.${m}`)) {
        errors.push({ message: `class ${cls.name}: missing method function "${m}"`, loc: cls.loc });
      }
    }
  }
  // Hierarchy invariants: bases exist, the graph is acyclic, and every
  // derived class's field list starts with its base's EXACTLY (the prefix
  // layout that makes upcasts pointer reinterprets).
  for (const cls of mod.classes ?? []) {
    if (cls.base === undefined) continue;
    const base = classesByName.get(cls.base);
    if (!base) {
      errors.push({ message: `class ${cls.name}: undeclared base "${cls.base}"`, loc: cls.loc });
      continue;
    }
    const seen = new Set<string>([cls.name]);
    for (let c: IrClassDef | undefined = base; c; c = c.base !== undefined ? classesByName.get(c.base) : undefined) {
      if (seen.has(c.name)) {
        errors.push({ message: `class ${cls.name}: cyclic extends chain`, loc: cls.loc });
        break;
      }
      seen.add(c.name);
    }
    if (
      cls.fields.length < base.fields.length ||
      base.fields.some(
        (f, i) => cls.fields[i]!.name !== f.name || !typeEquals(cls.fields[i]!.type, f.type),
      )
    ) {
      errors.push({
        message: `class ${cls.name}: fields are not a layout extension of base "${cls.base}"`,
        loc: cls.loc,
      });
    }
  }
  // Generic-class instantiations: the named FAMILY exists and is a proper
  // ancestor (the class object's interval is read off it — see IrClassDef).
  for (const cls of mod.classes ?? []) {
    if (cls.genericOf === undefined) continue;
    const family = classesByName.get(cls.genericOf);
    if (!family) {
      errors.push({ message: `class ${cls.name}: undeclared generic family "${cls.genericOf}"`, loc: cls.loc });
      continue;
    }
    let ancestor = false;
    const seen = new Set<string>();
    for (let c = cls.base !== undefined ? classesByName.get(cls.base) : undefined; c && !seen.has(c.name); c = c.base !== undefined ? classesByName.get(c.base) : undefined) {
      seen.add(c.name);
      if (c.name === cls.genericOf) {
        ancestor = true;
        break;
      }
    }
    if (!ancestor) {
      errors.push({ message: `class ${cls.name}: generic family "${cls.genericOf}" is not an ancestor`, loc: cls.loc });
    }
  }
  const noLoc: SrcLoc = { file: mod.sourceFile, start: 0, end: 0 };
  const recordsById = new Map<string, IrRecordShape>();
  for (const rec of mod.records ?? []) {
    if (recordsById.has(rec.id)) {
      errors.push({ message: `duplicate record shape "${rec.id}"`, loc: noLoc });
    }
    recordsById.set(rec.id, rec);
    const seen = new Set<string>();
    for (const f of rec.fields) {
      if (seen.has(f.name)) {
        errors.push({ message: `record ${rec.id}: duplicate field "${f.name}"`, loc: noLoc });
      }
      seen.add(f.name);
      // Unit kinds (undefinedT/nullT) exist only as union arms — a BARE
      // unit field is as malformed as a void one. dyn fields are VALID
      // (`[string, unknown]` entries tuples, `{ v: unknown }` records):
      // the slot holds a dyn value with the overflow map's plumbing.
      if (
        f.type.kind === "void" || f.type.kind === "jsval" ||
        isUnitType(f.type)
      ) {
        errors.push({ message: `record ${rec.id}: field "${f.name}" is ${f.type.kind}`, loc: noLoc });
      }
      if (f.type.kind === "record" && !new Set((mod.records ?? []).map((r) => r.id)).has(f.type.shapeId)) {
        errors.push({
          message: `record ${rec.id}: field "${f.name}" references undeclared shape "${f.type.shapeId}"`,
          loc: noLoc,
        });
      }
    }
    // Canonical order is the shape's identity — enforce it.
    const sorted = [...rec.fields].map((f) => f.name).sort();
    if (rec.fields.some((f, i) => f.name !== sorted[i])) {
      errors.push({ message: `record ${rec.id}: fields are not in canonical (sorted) order`, loc: noLoc });
    }
    // Tuple shapes carry exactly the positional fields "0".."n-1" (arity =
    // field count) — anything else has no honest index/JSON story.
    if (rec.tuple) {
      const names = new Set(rec.fields.map((f) => f.name));
      if (
        rec.fields.length === 0 ||
        names.size !== rec.fields.length ||
        [...Array(rec.fields.length).keys()].some((i) => !names.has(String(i)))
      ) {
        errors.push({ message: `record ${rec.id}: tuple fields are not "0".."${rec.fields.length - 1}"`, loc: noLoc });
      }
      if (rec.indexValue) {
        errors.push({ message: `record ${rec.id}: a tuple cannot carry an index signature`, loc: noLoc });
      }
    }
    // Index-signature shapes: the overflow value type is fenced to the map
    // VALUE kinds plus dyn (`unknown` signatures) — isSupportedIndexValue.
    if (rec.indexValue && !isSupportedIndexValue(rec.indexValue)) {
      errors.push({
        message: `record ${rec.id}: index-signature value type ${rec.indexValue.kind} is unsupported`,
        loc: noLoc,
      });
    }
  }
  const unionsById = new Map<string, IrUnionDef>();
  for (const u of mod.unions ?? []) {
    if (unionsById.has(u.id)) {
      errors.push({ message: `duplicate union "${u.id}"`, loc: noLoc });
    }
    unionsById.set(u.id, u);
    if (u.arms.length < 2) {
      errors.push({ message: `union ${u.id}: fewer than 2 arms`, loc: noLoc });
    }
    u.arms.forEach((arm, i) => {
      // The unit kinds (undefinedT/nullT) are valid arms — union membership
      // is the ONLY place they may appear; void/union/map/dyn/jsval
      // stay out (maps have no discriminant to narrow on). Func/set arm
      // sibling rules live in unionFuncSetArmsOk (shared with the frontend's
      // union builders): a func arm allows unit and FUNC siblings (the
      // nullable-callback shape, and the primitive-constructor tables where
      // closure pointer identity per tag is the narrowing); a set arm is
      // valid exactly when every other arm is a unit (the defaulted-Set-
      // param ABI); func/set-beside-data stays out.
      if (arm.kind === "void" || arm.kind === "union" || arm.kind === "dyn" || arm.kind === "jsval" || arm.kind === "generator") {
        errors.push({ message: `union ${u.id}: arm ${i} is ${arm.kind}`, loc: noLoc });
      }
      if (
        (arm.kind === "func" || arm.kind === "set" || arm.kind === "map") &&
        !unionFuncSetArmsOk(u.arms)
      ) {
        errors.push({ message: `union ${u.id}: ${arm.kind} arm ${i} beside non-unit arms`, loc: noLoc });
      }
      if (arm.kind === "record" && !recordsById.has(arm.shapeId)) {
        errors.push({
          message: `union ${u.id}: arm ${i} references undeclared shape "${arm.shapeId}"`,
          loc: noLoc,
        });
      }
      // classval arms may name UNDECLARED classes: the payload emits as
      // the class-independent `ScrClassObj *` (see the namesUndeclared
      // backstop below) — a fenced class's value slot is inert-but-valid.
      for (let j = i + 1; j < u.arms.length; j++) {
        if (typeEquals(arm, u.arms[j]!)) {
          errors.push({ message: `union ${u.id}: arms ${i} and ${j} are identical`, loc: noLoc });
        }
      }
    });
  }
  const globalsById = new Map((mod.globals ?? []).map((g) => [g.id, g]));
  // Every class an emitted type slot names as an OBJECT type must be
  // DECLARED: the emitter writes the class's own struct type and typed
  // retain/release calls for such slots, so an unregistered class there
  // is invalid C waiting to happen (the compile-C escape family — a JS
  // class whose collection fenced, with the object-typed slot left
  // behind; run() prunes the dead ones, and this is the backstop that
  // turns any live escape into an ICE instead of a clang error). CLASSVAL
  // types are exempt: every class value emits as the one class-independent
  // `ScrClassObj *` (constructing/dispatching through it re-resolves the
  // class and carries its own lowering-time fence), so a classval naming
  // a fenced class is inert-but-valid storage, the honest leftovers of a
  // runtime-fenced declaration.
  const namesUndeclared = (t: IrType, seen: Set<string>): string | null => {
    switch (t.kind) {
      case "object":
        return classesByName.has(t.className) ? null : t.className;
      case "array":
      case "set":
        return namesUndeclared(t.elem, seen);
      case "map":
        return namesUndeclared(t.key, seen) ?? namesUndeclared(t.value, seen);
      case "promise":
        return namesUndeclared(t.inner, seen);
      case "generator":
        return (
          namesUndeclared(t.yieldT, seen) ??
          namesUndeclared(t.retT, seen) ??
          namesUndeclared(t.nextT, seen)
        );
      case "func":
        for (const p of t.params) {
          const hit = namesUndeclared(p, seen);
          if (hit) return hit;
        }
        return namesUndeclared(t.ret, seen);
      case "record": {
        if (seen.has(t.shapeId)) return null;
        seen.add(t.shapeId);
        const rec = recordsById.get(t.shapeId);
        if (!rec) return null; // its own undeclared-shape check reports
        if (rec.indexValue) {
          const hit = namesUndeclared(rec.indexValue, seen);
          if (hit) return hit;
        }
        for (const f of rec.fields) {
          const hit = namesUndeclared(f.type, seen);
          if (hit) return hit;
        }
        return null;
      }
      case "union": {
        if (seen.has(t.unionId)) return null;
        seen.add(t.unionId);
        const def = unionsById.get(t.unionId);
        if (!def) return null;
        for (const a of def.arms) {
          const hit = namesUndeclared(a, seen);
          if (hit) return hit;
        }
        return null;
      }
      default:
        return null;
    }
  };
  for (const g of mod.globals ?? []) {
    if (isUnitType(g.type)) {
      errors.push({ message: `global "${g.name}" has bare unit type ${g.type.kind}`, loc: noLoc });
    }
    if (!g.id.startsWith("%g.")) {
      errors.push({
        message: `global "${g.name}" id "${g.id}" outside the %g. namespace`,
        loc: { file: mod.sourceFile, start: 0, end: 0 },
      });
    }
    const undeclared = namesUndeclared(g.type, new Set());
    if (undeclared !== null) {
      errors.push({
        message: `global "${g.name}" names undeclared class "${undeclared}"`,
        loc: noLoc,
      });
    }
  }
  // The same backstop over class LAYOUTS: a field typed by an undeclared
  // class emits that class's struct type and release call into the TU —
  // the exact invalid-C escape the global check catches, one level deeper
  // (the anonymous-CJS-export shape reached emission through a class
  // FIELD, never a global). Function locals and returns stay UNCHECKED:
  // a local typed by an uncollected class is a pinned-valid module state
  // (the runtime-fenced-JS-class story — captured locals emit inert
  // trapping boxes; see boxNewC's uncollected-class placeholder), where a
  // field slot embeds the raw struct pointer and has no degradation.
  for (const cls of mod.classes ?? []) {
    for (const f of cls.fields) {
      const undeclared = namesUndeclared(f.type, new Set());
      if (undeclared !== null) {
        errors.push({
          message: `class ${cls.name}: field "${f.name}" names undeclared class "${undeclared}"`,
          loc: cls.loc,
        });
      }
    }
  }
  for (const fn of mod.functions) {
    validateFunction(
      fn,
      functionsByName,
      ffiByName,
      classesByName,
      recordsById,
      unionsById,
      globalsById,
      errors,
      mod.undefSlots === true,
    );
  }
  return errors;
}
