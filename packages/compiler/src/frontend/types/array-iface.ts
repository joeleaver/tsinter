/* Recognizing ARRAY-EXTENDING INTERFACES (array-core.ts maps them).
 *
 * Two spellings describe an array value that carries named members of its
 * own:
 *
 *   - a user interface extending `Array<E>`/`ReadonlyArray<E>` that adds
 *     named members (`interface Contacts extends ReadonlyArray<Pair> {
 *     readonly first: Obj }`), optionally fixed-arity: numeric members
 *     `0..n-1` plus `length: n` (`interface Pair extends ReadonlyArray<Obj>
 *     { 0: Obj; 1: Obj; length: 2; impulse: number }`);
 *   - an intersection of exactly one array, tuple or array-extending
 *     interface with plain object members (`Obj[] & { first: Obj }`,
 *     `[A, B] & { readonly k: V }`), what Object.assign and an
 *     `asserts v is T & {…}` helper produce.
 *
 * The recognizer answers the CORE (the array or tuple the value is, by
 * element types) and the EXTRAS (the named members, by symbol), or a
 * refusal reason when the shape is an array interface this tier does not
 * carry. Undefined means "not an array interface at all": RegExpMatchArray
 * and the other standard-library array interfaces, a class extending
 * Array, `T[] & {}`. */
import * as ts from "../ts7/adapter.js";

export type ArrayIfaceCore =
  | { kind: "array"; elem: ts.Type }
  | { kind: "tuple"; elems: readonly ts.Type[] };

export interface ArrayIface {
  core: ArrayIfaceCore;
  /** The named members, in declaration order (the order tsc lists them). */
  extras: ReadonlyMap<string, ts.Symbol>;
}

export type ArrayIfaceAnswer = ArrayIface | { refuse: string } | undefined;

/** What the recognizer needs: the checker and the stdlib provenance test. */
export interface ArrayIfaceCtx {
  checker: ts.TypeChecker;
  isStdlibFile: (sf: ts.SourceFile) => boolean;
}

/** The names an extra must not take: Array.prototype's and
 * Object.prototype's own members, the ones a Node array value inherits
 * (an own extra spelled like one would shadow the core's behavior). A
 * fixed list, as Node 24 (the version .node-version pins for CI) has them, so the
 * compiler's answer never depends on the Node it runs under;
 * test/array-iface-define.test.ts compares it with that Node's own. */
export const PROTO_NAMES: ReadonlySet<string> = new Set([
  "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__", "__proto__",
  "at", "concat", "constructor", "copyWithin", "entries", "every", "fill", "filter", "find",
  "findIndex", "findLast", "findLastIndex", "flat", "flatMap", "forEach", "hasOwnProperty",
  "includes", "indexOf", "isPrototypeOf", "join", "keys", "lastIndexOf", "length", "map", "pop",
  "propertyIsEnumerable", "push", "reduce", "reduceRight", "reverse", "shift", "slice", "some",
  "sort", "splice", "toLocaleString", "toReversed", "toSorted", "toSpliced", "toString",
  "unshift", "valueOf", "values", "with",
]);

const isIndexName = (name: string): boolean => /^(0|[1-9][0-9]*)$/.test(name);

function stdlibDeclared(sym: ts.Symbol, c: ArrayIfaceCtx): boolean {
  const decls = c.checker.declarationsOf(sym);
  return decls.length > 0 && decls.every((d) => c.isStdlibFile(d.getSourceFile()));
}

/** True when `sym` is one of Array/ReadonlyArray's own members (the
 * standard library's interface declarations). */
function arrayProtoMember(sym: ts.Symbol, c: ArrayIfaceCtx): boolean {
  return c.checker.declarationsOf(sym).some((d) => {
    const owner = d.parent;
    return owner !== undefined && ts.isInterfaceDeclaration(owner) &&
      (owner.name.text === "Array" || owner.name.text === "ReadonlyArray") &&
      c.isStdlibFile(d.getSourceFile());
  });
}

function plainObjectPart(t: ts.Type, c: ArrayIfaceCtx): boolean {
  const { checker } = c;
  return (t.flags & ts.TypeFlags.Object) !== 0 &&
    !checker.isArrayType(t) && !checker.isTupleType(t) &&
    checker.getCallSignatures(t).length === 0 &&
    checker.getConstructSignatures(t).length === 0 &&
    checker.getIndexInfosOfType(t).length === 0;
}

/** The core of a plain array or fixed tuple type; refuses optional/rest
 * tuples (their arity is a runtime fact). */
function directCore(t: ts.Type, c: ArrayIfaceCtx): ArrayIfaceCore | { refuse: string } | undefined {
  const { checker } = c;
  if (checker.isArrayType(t)) {
    const elem = checker.getTypeArguments(t as ts.TypeReference)[0];
    return elem === undefined ? undefined : { kind: "array", elem };
  }
  if (checker.isTupleType(t)) {
    const ref = t as ts.TupleTypeReference;
    const shape = (ref.elementFlags as ts.ElementFlags[] | undefined) !== undefined
      ? ref
      : (ref.getTarget() as ts.TupleType | undefined);
    const elems = checker.getTypeArguments(ref);
    if (elems.length === 0 || shape?.elementFlags === undefined) return { refuse: "empty-tuple" };
    if (shape.elementFlags.some((f) => !(f & ts.ElementFlags.Required))) return { refuse: "variadic-tuple" };
    return { kind: "tuple", elems };
  }
  return undefined;
}

/** A user interface extending Array/ReadonlyArray: its core (fixed-arity
 * when it declares `length: n` and members `0..n-1`). */
function interfaceCore(t: ts.Type, c: ArrayIfaceCtx): ArrayIfaceCore | { refuse: string } | undefined {
  const { checker } = c;
  const sym = t.getSymbol();
  if (sym === undefined) return undefined;
  const decls = checker.declarationsOf(sym);
  if (decls.length === 0 || !decls.every((d) => ts.isInterfaceDeclaration(d))) return undefined;
  if (decls.some((d) => c.isStdlibFile(d.getSourceFile()))) return undefined;
  const props = checker.getPropertiesOfType(t);
  const map = props.find((p) => p.name === "map");
  if (map === undefined || !arrayProtoMember(map, c)) return undefined;
  if (checker.getCallSignatures(t).length > 0 || checker.getConstructSignatures(t).length > 0) {
    return { refuse: "callable" };
  }
  if (decls.some((d) => (d as ts.InterfaceDeclaration).typeParameters !== undefined)) return { refuse: "generic" };
  const infos = checker.getIndexInfosOfType(t);
  if (infos.some((i) => (i.keyType.flags & ts.TypeFlags.Number) === 0)) return { refuse: "string-index" };
  const numIdx = infos.find((i) => (i.keyType.flags & ts.TypeFlags.Number) !== 0);
  if (numIdx === undefined) return undefined;
  const length = props.find((p) => p.name === "length");
  const lenT = length !== undefined ? checker.getTypeOfSymbol(length) : undefined;
  const indices = props.filter((p) => isIndexName(p.name));
  if (lenT?.isNumberLiteralType()) {
    const n = lenT.value;
    if (!Number.isInteger(n) || n < 1 || indices.length !== n) return { refuse: "arity" };
    const elems: ts.Type[] = [];
    for (let i = 0; i < n; i++) {
      const p = indices.find((q) => q.name === String(i));
      if (p === undefined) return { refuse: "arity" };
      elems.push(checker.getTypeOfSymbol(p));
    }
    return { kind: "tuple", elems };
  }
  // Numeric members without a fixed length describe positions the array
  // core cannot pin: out of tier.
  if (indices.length > 0) return { refuse: "arity" };
  return { kind: "array", elem: numIdx.valueType };
}

/** Recognize an array-extending interface or array intersection. */
export function arrayIfaceOf(t: ts.Type, c: ArrayIfaceCtx): ArrayIfaceAnswer {
  const { checker } = c;
  if (checker.isArrayType(t) || checker.isTupleType(t)) return undefined;
  let core: ArrayIfaceCore | { refuse: string } | undefined;
  if (t.isIntersectionType()) {
    let found: ArrayIfaceCore | { refuse: string } | undefined;
    let cores = 0;
    for (const part of t.getTypes()) {
      const pc = directCore(part, c) ?? interfaceCore(part, c);
      if (pc !== undefined) {
        cores++;
        found = pc;
      } else if (!plainObjectPart(part, c)) {
        return cores > 0 || t.getTypes().some((p) => directCore(p, c) !== undefined) ? { refuse: "intersection" } : undefined;
      }
    }
    if (cores === 0) return undefined;
    if (cores > 1) return { refuse: "intersection" };
    core = found;
  } else if ((t.flags & ts.TypeFlags.Object) !== 0) {
    core = interfaceCore(t, c);
  }
  if (core === undefined) return undefined;
  const extras = new Map<string, ts.Symbol>();
  // The core's own member names (Array.prototype plus length): an extra
  // spelled like one would shadow the core's behavior.
  for (const p of checker.getPropertiesOfType(t)) {
    if (p.name === "length" || isIndexName(p.name)) continue;
    if (stdlibDeclared(p, c)) continue;
    if (PROTO_NAMES.has(p.name)) return { refuse: `member-collision:${p.name}` };
    const decls = checker.declarationsOf(p);
    if (decls.some((d) => d.kind === ts.SyntaxKind.MethodSignature || ts.isGetAccessorDeclaration(d) || ts.isSetAccessorDeclaration(d))) {
      return { refuse: `method-member:${p.name}` };
    }
    extras.set(p.name, p);
  }
  // no named members: the plain array or tuple it was before this tier
  if (extras.size === 0) return undefined;
  if ("refuse" in core) return core;
  // An `any` or `unknown` element makes the core a dynamic array, which
  // holds no named members on this tier.
  const dynamicElem = (e: ts.Type): boolean => (e.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
  if (core.kind === "array" ? dynamicElem(core.elem) : core.elems.some(dynamicElem)) return { refuse: "dynamic-element" };
  return { core, extras };
}

/** Why this tier refuses the array-extending interface `t`, in words for
 * the SC2009 diagnostic, or null when `t` is none or is one it builds. */
export function arrayIfaceRefusal(t: ts.Type, c: ArrayIfaceCtx): string | null {
  const a = arrayIfaceOf(t, c);
  if (a === undefined || !("refuse" in a)) return null;
  const [kind, name] = a.refuse.split(":") as [string, string | undefined];
  const what = "an interface extending Array or ReadonlyArray with named members";
  switch (kind) {
    case "empty-tuple":
      return `${what} over an empty tuple is not supported yet`;
    case "variadic-tuple":
      return `${what} over a tuple with optional or rest elements is not supported yet`;
    case "callable":
      return `${what} that is also callable or constructible is not supported yet`;
    case "generic":
      return "a generic interface extending Array or ReadonlyArray with named members is not supported yet (declare it over concrete element types)";
    case "string-index":
      return `${what} and a string index signature is not supported yet`;
    case "arity":
      return `${what} whose fixed length does not match its declared indices is not supported yet`;
    case "dynamic-element":
      return `${what} over 'any' or 'unknown' elements is not supported yet (declare the element type)`;
    case "intersection":
      return `an intersection of more than one array or tuple with named members is not supported yet`;
    case "member-collision":
      return `${what}: the member '${name}' shadows the Array.prototype or Object.prototype member of that name, which is not supported yet`;
    case "method-member":
      return `${what}: the member '${name}' is a method or accessor; only data members are supported yet`;
    default:
      throw new Error(`compiler bug: unknown array-interface refusal ${a.refuse}`);
  }
}
