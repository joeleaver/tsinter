/* Questions the Assembler asks of IR nodes and source locations: slot
 * undefined-ness, canonical bools, records a dynamic value can fill,
 * self-capturing initializers, reserved symbol keys, identity keys, the
 * object model's nodes, zone-free date literals and JavaScript sources. */
import { type IrType, type SrcLoc, isPrimitiveMapKey, isUnitType } from "../../../ir/nodes.js";
import type { WExpr, WModule } from "../smb/wir.js";

/** Unit U: can this expression's value be its slot kind's undefined? False
 * for fresh values — literals, arithmetic, comparisons, conversions. */
export function mayBeSlotUndef(e: WExpr): boolean {
  switch (e.kind) {
    case "numLit":
    case "strLit":
    case "boolLit":
    case "bin":
    case "unary":
    case "strConcat":
    case "toString":
    case "toBool":
    case "strEq":
    case "strCmp":
    case "isUndef":
    case "arrayLit":
    case "recordLit":
    case "closure":
    case "classRef":
    case "new":
      return false;
    default:
      return true;
  }
}

/** Unit U: a bool expression that only ever answers 0 or 1 (never the
 * stored bool undefined, 2) — comparisons, tests and conversions. */
export function canonicalBool(e: WExpr): boolean {
  switch (e.kind) {
    case "boolLit":
    case "bin":
    case "unary":
    case "toBool":
    case "strEq":
    case "strCmp":
    case "unionIsTag":
    case "unionEq":
    case "isUndef":
    case "instanceOf":
    case "dynTest":
    case "dynHasKey":
    case "dynScalarEq":
    case "%isNullish":
      return true;
    case "logical":
      return canonicalBool(e.left as WExpr) && canonicalBool(e.right as WExpr);
    case "ternary":
      return canonicalBool(e.then as WExpr) && canonicalBool(e.else_ as WExpr);
    default:
      return false;
  }
}

/** S119 (i): can a checked dynamic value fill a record in this module? A
 * composite dynCheck, an island exit, or a function boxed into a dynamic
 * value (its thunk checks the arguments). */
export function moduleCanLackKey(mod: { functions: unknown }): boolean {
  let found = false;
  const seen = new Set<unknown>();
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const item of v) visit(item);
      return;
    }
    const n = v as { kind?: unknown; type?: { kind?: unknown } };
    const tk = n.type?.kind;
    if ((n.kind === "dynCheck" || n.kind === "jsExit") && tk !== "f64" && tk !== "string" && tk !== "bool" && tk !== "dyn") found = true;
    if (n.kind === "recordGet" && (n as { spreadCopy?: true }).spreadCopy === true) found = true;
    if (n.kind === "dynFrom" && (n as { value?: { type?: { kind?: unknown } } }).value?.type?.kind === "func") found = true;
    for (const x of Object.values(v)) visit(x);
  };
  visit(mod.functions);
  return found;
}

/** S119 (i): can a check of a dynamic value note a missing key, or an explicit
 * undefined? Only one of a record does (dyn/check.ts), so of the kinds
 * moduleCanLackKey lists a boxed function counts only if a parameter could be
 * one. Once the marks are live, a written key and a dropped generator result
 * check as well. (Copies of missing records are not looked at.) */
export function moduleChecksCanNote(mod: { functions: unknown }): boolean {
  const flat = (t: IrType): boolean =>
    /^(f64|string|bool|dyn|jsval|bigint|symbol|bytes)$/.test(t.kind) || isUnitType(t) || (t.kind === "array" && flat(t.elem));
  const left: unknown[] = [mod.functions];
  const seen = new Set<unknown>();
  let marks = false;
  let others = false;
  while (left.length > 0) {
    const v = left.pop();
    if (v === null || typeof v !== "object" || seen.has(v)) continue;
    seen.add(v);
    const n = v as { kind?: unknown; type?: IrType; value?: { type?: IrType }; dropRead?: unknown };
    if ((n.kind === "dynCheck" || n.kind === "jsExit") && !(n.type !== undefined && flat(n.type))) return true;
    const boxed = n.kind === "dynFrom" ? n.value?.type : undefined;
    if (boxed?.kind === "func") {
      if (!boxed.params.every(flat)) return true;
      marks = true;
    }
    if (n.kind === "recordGet" && (n as { spreadCopy?: true }).spreadCopy === true) marks = true;
    if (n.kind === "recordKeySet" || (n.dropRead !== undefined && n.dropRead !== null)) others = true;
    for (const x of Object.values(v)) left.push(x);
  }
  return marks && others;
}

/** Does `init` build a closure that captures `localId`, the binding it is
 * about to initialize? A generic deep scan (reachableFunctionNames' own
 * blunt-on-purpose precedent below): the closure may sit under a wrapper,
 * and any closure naming the id would otherwise capture the slot before
 * its box exists. */
export function capturesOwnBinding(init: unknown, localId: string): boolean {
  const seen = new Set<object>();
  const visit = (v: unknown): boolean => {
    if (v === null || typeof v !== "object" || seen.has(v)) return false;
    seen.add(v);
    if (Array.isArray(v)) return v.some(visit);
    const o = v as { kind?: unknown; captures?: unknown };
    if (o.kind === "closure" && Array.isArray(o.captures) && o.captures.includes(localId)) return true;
    return Object.values(o).some(visit);
  };
  return visit(init);
}

/** Does the IR spell a string literal with the reserved symbol-key prefix
 * (U+D800 '@@': a well-known symbol's key, U3's Symbol.hasInstance)? */
export function irHasReservedKeyLit(mod: WModule): boolean {
  let found = false;
  const visit = (v: unknown): void => {
    if (found || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x);
      return;
    }
    const n = v as { kind?: unknown; value?: unknown };
    if (n.kind === "strLit" && typeof n.value === "string" && n.value.startsWith("\uD800@@")) {
      found = true;
      return;
    }
    for (const x of Object.values(v)) visit(x);
  };
  visit(mod.functions);
  visit(mod.globals);
  return found;
}

/** Object keys (docs/design/object-keys.md): does the module name a
 * Map/Set (WeakMap/WeakSet) type whose key is compared by identity — any
 * key that is not a number, string, symbol or server handle? Only such a
 * module gives records, vectors, class instances, dynamic objects and maps
 * their identity-hash slot; every other module's layout is unchanged.
 * Scans the whole module (types live in locals, fields, arms and nodes). */
export function moduleHasIdentityKeys(mod: WModule): boolean {
  let found = false;
  const seen = new Set<object>();
  const scan = (node: unknown): void => {
    if (found || node === null || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    const rec = node as Record<string, unknown>;
    const k = rec["kind"];
    if (k === "map" && typeof rec["key"] === "object" && typeof rec["value"] === "object" && rec["key"] !== null) {
      if (!isPrimitiveMapKey(rec["key"] as IrType)) {
        found = true;
        return;
      }
    } else if (k === "set" && typeof rec["elem"] === "object" && rec["elem"] !== null && rec["method"] === undefined) {
      if (!isPrimitiveMapKey(rec["elem"] as IrType)) {
        found = true;
        return;
      }
    }
    for (const value of Object.values(rec)) scan(value);
  };
  scan(mod);
  return found;
}

/** S113: a date.parseGetTime argument that can never be an offset-less
 * date-time — a string literal ending in a zone (Z, ±HH:MM, " GMT"), a
 * date with no time, or one with no ASCII digit (always NaN). Such a parse
 * never asks the host's zone. */
export function zoneFreeDateLiteral(arg: unknown): boolean {
  if (arg === null || typeof arg !== "object") return false;
  const rec = arg as { kind?: unknown; value?: unknown };
  if (rec.kind !== "strLit" || typeof rec.value !== "string") return false;
  const s = rec.value;
  return (
    /(Z|[+-]\d\d:\d\d| GMT)$/.test(s) ||
    /^([+-]\d{6}|\d{4})(-\d\d(-\d\d)?)?$/.test(s) ||
    !/[0-9]/.test(s)
  );
}

/** Units U3 + U4: an IR node that needs the object model — an `om.*`
 * libCall, or `new` on a dynamic callee other than the pattern-served
 * globals. */
export function isObjModelNode(rec: Record<string, unknown>): boolean {
  if (rec["kind"] === "libCall" && typeof rec["fn"] === "string" && rec["fn"].startsWith("om.")) return true;
  if (rec["kind"] === "jsOp" && rec["op"] === "instanceOf") return true;
  // An array-extending interface's extras table (a dynamic object) takes
  // integrity levels with its value: its writes need the object model.
  // An array-extending interface's table is an object-model object, made
  // by static code or by a write through a view (dynb/view-extras.ts).
  if (rec["kind"] === "arrExtras") return true;
  if (rec["kind"] === "jsOp" && rec["op"] === "construct") {
    const args = rec["args"];
    if (!Array.isArray(args) || args.length === 0) return false;
    const callee = args[0] as Record<string, unknown>;
    return !(callee["kind"] === "jsOp" && callee["op"] === "globalGet");
  }
  return false;
}

/** GH #647: String, Number or Boolean taken as a function value (frontend
 * exprs/dispatch.ts primitiveCtorClosure). */
export function isConvFnClosure(rec: Record<string, unknown>): boolean {
  return rec["kind"] === "closure" && typeof rec["fnName"] === "string" && /^%builtin\.(String|Number|Boolean)$/.test(rec["fnName"]);
}

/** A read of the literal key `prototype` off a dynamic value. */
export function isDynPrototypeRead(rec: Record<string, unknown>): boolean {
  if (rec["kind"] === "jsOp" && rec["op"] === "getProp") return rec["name"] === "prototype";
  if (rec["kind"] !== "dynKeyGet") return false;
  const key = rec["key"] as Record<string, unknown>;
  return key["kind"] === "strLit" && key["value"] === "prototype";
}

/** Unit A2: the island's `Object.create(...)` call — jsOp callMethod
 * "create" over globalGet("Object"), the shape lowering/calls/object-static-create.ts builds. */
export function isIslandObjectCreate(rec: Record<string, unknown>): boolean {
  if (rec["kind"] !== "jsOp" || rec["op"] !== "callMethod" || rec["name"] !== "create") return false;
  const args = rec["args"];
  if (!Array.isArray(args) || args.length === 0) return false;
  const recv = args[0] as Record<string, unknown>;
  return recv["kind"] === "jsOp" && recv["op"] === "globalGet" && recv["name"] === "Object";
}

/** A JavaScript source's location (the frontend's isJsSourceFileName):
 * where SEMANTICS.md S015's own-members answer is kept (U1b) and the
 * TypeScript-only fences (U1a) stay off. */
export function isJsSourceLoc(loc: SrcLoc | undefined): boolean {
  return loc !== undefined && /\.(js|mjs|cjs|jsx)$/.test(loc.file);
}
