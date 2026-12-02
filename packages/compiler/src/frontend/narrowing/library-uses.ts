/* How the program uses the library's objects, for the program sweep
 * (program.ts): which uses put the library's functions where a member call
 * of the program may find them, which hand functions out as values, and
 * which hide accessors from the analysis.
 * - A copy (a spread, `Object.assign`, a prototype, a base class) puts a
 *   library object's functions into the program's object under their names:
 *   that library object then stands behind every type (`LibraryTypes.force`).
 * - A library function read as a value (`const f = [].push`, `{ forEach } =
 *   new Map()`, `Object.values(lib)`) may be called through any value:
 *   `libraryFunctionValues`.
 * - Reflection that defines accessors, or a write to the library's own
 *   objects, is beyond the analysis: it gives up. */
import * as ts from "../ts7/adapter.js";
import { type Cx, skipOuter } from "./context.js";
import { nameOf } from "./local.js";
import type { ProgramIndex } from "./program.js";
import { literalKey, memberName, memberSymbol } from "./refs.js";
import { climb, isCalleePosition, isReceiver, isValueUse, isWriteTarget, rootIdentifier } from "./syntax.js";

/** Library functions that define accessors, or read a property's accessor
 * function out of its object. */
const REFLECTIVE = new Set([
  "defineProperty", "defineProperties", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors",
  "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__", "create",
]);
/** Library functions that hand a function stored in an object back as a
 * value, without naming it: a call through that value reaches any function. */
const EXTRACTING = new Set(["values", "entries", "fromEntries", "getPrototypeOf"]);
/** Names under which the program reaches module objects without naming
 * their exports (CommonJS). */
export const MODULE_OBJECTS = new Set(["require", "module", "exports"]);

export class LibraryUses {
  /** Members read as values, settled once every copy is known. */
  private readonly valueReads: [string, ts.Type][] = [];

  constructor(private readonly ix: ProgramIndex) {}

  private get cx(): Cx {
    return this.ix.cx;
  }

  /** An object's own members (a spread, `Object.assign`'s sources), its
   * prototype (`__proto__`, `Object.create`, `Object.setPrototypeOf`) or a
   * base class: a library object's functions join the program's object
   * under their names. A program object's are already stored by name. */
  copiesFrom(source: ts.Expression, base = false): void {
    const cx = this.cx;
    let t = cx.checker.getTypeAtLocation(source);
    if (base) {
      // The base class's statics (the value) and its instances.
      this.ix.library.force(t);
      const ctor = cx.checker.getConstructSignatures(t)[0];
      if (ctor === undefined) return;
      t = cx.checker.getReturnTypeOfSignature(ctor);
    }
    if (cx.dynamicType(t) || isLibraryValueType(cx, t)) this.ix.library.force(t);
  }

  /** `o.m` / `o[k]`: a write of the library's objects, a call of a library
   * function, or a member read as a value (a method's name goes into
   * `methodValueReads`: its functions escape). */
  memberUse(n: ts.PropertyAccessExpression | ts.ElementAccessExpression, methodValueReads: Set<string>): void {
    const ix = this.ix;
    const name = ts.isPropertyAccessExpression(n) ? n.name.text : literalKey(n.argumentExpression);
    if (isWriteTarget(n)) {
      // Writes to the library's own objects (`Array.prototype.x = …`).
      const root = rootIdentifier(n.expression);
      const s = root === null ? undefined : this.cx.symbolAt(root);
      const kinds = ts.SymbolFlags.Variable | ts.SymbolFlags.Function | ts.SymbolFlags.Class;
      if (s !== undefined && this.cx.isLibrary(s) && (s.flags & kinds) !== 0 && !MODULE_OBJECTS.has(root!.text)) {
        ix.giveUp = `a write to the library's \`${root!.text}\``;
      }
      return;
    }
    if (isCalleePosition(n)) {
      if (name !== null && this.isLibraryMember(n)) this.libraryCall(n, name);
      return;
    }
    if (name !== null && (REFLECTIVE.has(name) || EXTRACTING.has(name)) && this.isLibraryMember(n)) {
      // The reflective function itself as a value: anything may call it.
      ix.giveUp = `the library's \`${name}\` used as a value`;
      return;
    }
    if (name === "mainModule") ix.namespacesEscape = true;
    if (this.isLibraryMember(n)) {
      const s = memberSymbol(this.cx, n);
      // A library function as a value, or as the receiver of a member
      // (`f.bind(o)`, `f["call"]`) other than a direct `f.call(…)` /
      // `f.apply(…)` (Calls.callValue resolves those at the call): library
      // code may later run on the program's objects.
      const fn = s !== undefined && (s.flags & (ts.SymbolFlags.Method | ts.SymbolFlags.Function)) !== 0;
      if (fn && (isValueUse(n) || (isReceiver(n) && !directCallOrApply(n)))) ix.libraryFunctionValues = true;
      // A namespace object read off another (`events.EventEmitter`).
      if (s !== undefined && (s.flags & ts.SymbolFlags.ValueModule) !== 0 && isValueUse(n)) ix.library.forceSymbol(s);
      return;
    }
    if (!ix.mayBeFunction(n)) return;
    if (name === null) {
      ix.extracting = true;
      return;
    }
    methodValueReads.add(name);
    if (isValueUse(n)) this.valueRead(name, this.cx.checker.getTypeAtLocation(n.expression));
  }

  /** A member read as a value from an object of this type, which may be the
   * library's: the value may be the library's function. */
  valueRead(name: string, recv: ts.Type): void {
    this.valueReads.push([name, recv]);
  }

  /** After the sweep, once every copy has forced its library objects. */
  settle(): void {
    for (const [name, recv] of this.valueReads) {
      if (this.ix.libraryFunctionValues) return;
      if (this.mayReadLibraryFunction(name, recv)) this.ix.libraryFunctionValues = true;
    }
  }

  private mayReadLibraryFunction(name: string, recv: ts.Type): boolean {
    const cx = this.cx;
    if (cx.dynamicType(recv)) return this.ix.library.declares(name);
    const parts = recv.isUnionType() ? recv.getTypes() : [recv];
    return parts.some((p) => !cx.primitiveType(p) && this.ix.library.member(name, p).behaviors.size > 0);
  }

  /** A call of a library function: reflection, extraction, copies. */
  private libraryCall(callee: ts.PropertyAccessExpression | ts.ElementAccessExpression, name: string): void {
    const ix = this.ix;
    const cx = this.cx;
    const { parent: call } = climb(callee);
    const args = ts.isCallExpression(call) ? call.arguments : [];
    if (REFLECTIVE.has(name)) this.reflective(callee);
    if (EXTRACTING.has(name)) {
      ix.extracting = true;
      // A library object's functions come back as values too.
      const libraryArg = (a: ts.Expression): boolean => {
        const t = cx.checker.getTypeAtLocation(a);
        return cx.dynamicType(t) || isLibraryValueType(cx, t);
      };
      if (args.some(libraryArg)) ix.libraryFunctionValues = true;
    }
    const owner = skipOuter(callee.expression);
    const of = ts.isIdentifier(owner) ? owner.text : null;
    // Keys from data, values the program's: `Object.fromEntries`, a reviver.
    if ((of === "Object" && name === "fromEntries") || (of === "JSON" && name === "parse" && args.length > 1)) ix.dynamicFunctionStores = true;
    if (of === "Object" && name === "assign") for (const a of args.slice(1)) this.copiesFrom(a);
    if (of === "Object" && name === "setPrototypeOf" && args.length > 1) this.copiesFrom(args[1]!);
    if (of === "Object" && name === "create" && args.length > 0) this.copiesFrom(args[0]!);
  }

  private isLibraryMember(n: ts.PropertyAccessExpression | ts.ElementAccessExpression): boolean {
    const s = memberSymbol(this.cx, n);
    return s !== undefined && this.cx.isLibrary(s);
  }

  /** `Object.defineProperty(o, "k", { value })` writes a member; with `get`
   * or `set`, or a key or descriptor the program does not spell, it defines
   * accessors the analysis cannot name. */
  private reflective(callee: ts.PropertyAccessExpression | ts.ElementAccessExpression): void {
    const ix = this.ix;
    const { parent: call } = climb(callee);
    const name = memberName(callee) ?? "";
    if (name === "defineProperty" && ts.isCallExpression(call) && call.arguments.length >= 3) {
      const key = literalKey(call.arguments[1]!);
      const desc = skipOuter(call.arguments[2]!);
      if (key !== null && ts.isObjectLiteralExpression(desc)) {
        const plain = desc.properties.every(
          (p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && ts.isIdentifier(p.name) && !["get", "set"].includes(p.name.text),
        );
        if (plain) {
          ix.writtenOutsideCtor.add(key);
          const value = desc.properties.find((p) => {
            const pn = nameOf(p);
            return pn !== undefined && ts.isIdentifier(pn) && pn.text === "value";
          });
          if (value !== undefined && ts.isPropertyAssignment(value)) ix.storeValue(key, value.initializer);
          else if (value !== undefined && ts.isShorthandPropertyAssignment(value) && ts.isIdentifier(value.name)) ix.storeBinding(key, value.name);
          return;
        }
      }
    }
    if (name === "create" && ts.isCallExpression(call) && call.arguments.length < 2) return; // Object.create(proto)
    ix.giveUp = `\`${name}\` with accessors or keys the program does not spell`;
  }
}

/** A non-primitive type some part of which the library declares. */
function isLibraryValueType(cx: Cx, t: ts.Type): boolean {
  const parts = t.isUnionType() || t.isIntersectionType() ? (t as ts.UnionOrIntersectionType).getTypes() : [t];
  return parts.some((p) => {
    if (cx.primitiveType(p)) return false;
    const s = p.getSymbol();
    return s !== undefined && cx.isLibrary(s);
  });
}

/** `f.call(…)` / `f.apply(…)` / `f["call"](…)`: n is f, called at once. */
function directCallOrApply(n: ts.Node): boolean {
  const { parent } = climb(n);
  if (!ts.isPropertyAccessExpression(parent) && !ts.isElementAccessExpression(parent)) return false;
  const name = memberName(parent);
  return (name === "call" || name === "apply") && isCalleePosition(parent);
}
