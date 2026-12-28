/* Do the exports of a file go with the block that declares them (GH #1107,
 * SEMANTICS.md S130)?
 *
 * Importers of an implemented module (implemented-modules.ts) are compiled
 * with the block's types and read what the file stores. TypeScript compares
 * the two nowhere, so this does, for each export the program uses:
 *   1. the file exports a value of that name;
 *   2. its type is assignable to the declared one;
 *   3. both types are stored alike: they map to one IR type, and agree on
 *      which properties and parameters are optional (a record type does not
 *      say whether `x` may be absent or only undefined).
 * Anything else is refused where Node runs on. Nothing is converted: a copy
 * would lose the object's identity. A file that writes
 * `export const f: typeof M.f = …` has the declared type itself. */
import * as ts from "../ts7/adapter.js";
import { implementedExportDiag } from "../../diagnostics/registry/unsupported.js";
import { typeEquals } from "../../ir/nodes.js";
import { exportLinksOf } from "../dts-bridge.js";
import type { UsedExport } from "../implemented-modules.js";
import { locOf } from "../program.js";
import { starConflictUses } from "../program/export-uses.js";
import type { Lowerer } from "./lowerer.js";

/** Reports each used export that does not go with its block. */
export function judgeImplementedExports(L: Lowerer): void {
  const links = exportLinksOf(L.program);
  if (links === null) return;
  for (const { module, at } of links.objectUses) {
    L.pushDiag(implementedExportDiag(
      `the module object of '${module}' is used as a value, and it holds every export of the file that implements it, declared or not`,
      locOf(at), "read its exports one by one, `M.f`"));
  }
  for (const e of links.used) judge(L, e);
  // Preflight asked without the links, and saw no conflict in a file it could
  // not reach.
  for (const d of starConflictUses({ program: L.program })) L.pushDiag(d);
}

function judge(L: Lowerer, e: UsedExport): void {
  const file = e.file.fileName.slice(e.file.fileName.lastIndexOf("/") + 1);
  const what = `'${e.module}' declares '${e.name}'`;
  if (e.foreign) {
    L.pushDiag(implementedExportDiag(`${what}, and ${file} exports a value of that name which no file of the program makes: that is not taken from an implementing file yet`, locOf(e.use)));
    return;
  }
  if (e.madeValue === null) {
    L.pushDiag(implementedExportDiag(`${what}, but ${file} does not export a value of that name`, locOf(e.use)));
    return;
  }
  const at = L.checker.rawDeclarationsOf(e.madeValue)[0] ?? e.use;
  const refuse = (problem: string, hint?: string): void => L.pushDiag(implementedExportDiag(`${what}${problem}`, locOf(at), hint));
  const kind = kindOf(e.declaredValue) ?? kindOf(e.madeValue);
  if (kind !== null) {
    refuse(` as ${kindOf(e.declaredValue) ?? "a value"}, and ${file} exports ${kindOf(e.madeValue) ?? "a value"}: ${kind} is not taken from an implementing file yet`);
    return;
  }
  // Checks of a constant hold for good, in calls and callbacks too.
  if (isConstant(L, e.declaredValue) && !e.copied && !isConstant(L, e.madeValue)) {
    refuse(` as a constant, but ${file} exports a variable that can change`, "declare it with `let` in the block, or make it a `const`");
    return;
  }
  const made = L.checker.getTypeOfSymbol(e.madeValue);
  const declared = L.checker.getTypeOfSymbol(e.declaredValue);
  if (made === declared) return;
  const types = `'${L.checker.typeToString(declared)}', and ${file} exports '${L.checker.typeToString(made)}'`;
  const hint = `write \`export const ${e.name}: typeof M.${e.name} = …\`, with \`import type * as M from "${e.module}"\``;
  if (!L.checker.raw.isTypeAssignableTo(made, declared)) refuse(` as ${types}, which is not assignable to it`, hint);
  else if (!storedAlike(L, made, declared)) refuse(` as ${types}, which is stored differently`, hint);
}

/** What `s` declares besides a variable or a function, or null. */
function kindOf(s: ts.Symbol): string | null {
  if (s.flags & ts.SymbolFlags.Class) return "a class";
  if (s.flags & ts.SymbolFlags.Enum) return "an enum";
  return s.flags & ts.SymbolFlags.ValueModule ? "a namespace" : null;
}

/** Declared so that no code assigns to it: `const`, or a function whose
 * name nothing can write (another module; in its own, a variable). */
function isConstant(L: Lowerer, s: ts.Symbol): boolean {
  return L.checker.rawDeclarationsOf(s).every((d) =>
    ts.isVariableDeclaration(d) ? (d.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const : ts.isFunctionDeclaration(d));
}

/** Point 3 of the header. */
function storedAlike(L: Lowerer, a: ts.Type, b: ts.Type): boolean {
  if (a === b) return true;
  const as = L.checker.getCallSignatures(a);
  const bs = L.checker.getCallSignatures(b);
  if (as.length > 1 || bs.length > 1) {
    // No type of a value: each overload by itself.
    if (as.length !== bs.length || L.checker.getPropertiesOfType(a).length + L.checker.getPropertiesOfType(b).length > 0) return false;
    if (!as.every((s, i) => overloadAlike(L, s, bs[i]!))) return false;
  } else {
    const at = L.mapTypeOf(a);
    const bt = L.mapTypeOf(b);
    if (at === null || bt === null || !typeEquals(at, bt)) return false;
  }
  return new Optionals(L.checker).agree(a, b);
}

function overloadAlike(L: Lowerer, a: ts.Signature, b: ts.Signature): boolean {
  const as = a.getParameters();
  const bs = b.getParameters();
  if (as.length !== bs.length || a.getTypeParameters().length + b.getTypeParameters().length > 0) return false;
  const alike = (x: ts.Type, y: ts.Type): boolean => {
    const xt = L.mapTypeOf(x);
    const yt = L.mapTypeOf(y);
    return xt !== null && yt !== null && typeEquals(xt, yt);
  };
  return as.every((p, i) => alike(L.checker.getTypeOfSymbol(p), L.checker.getTypeOfSymbol(bs[i]!))) &&
    alike(L.checker.getReturnTypeOfSignature(a), L.checker.getReturnTypeOfSignature(b));
}

/** Compares two types of one IR type for what that type does not say: which
 * properties may be absent, and which arguments may be left out. */
class Optionals {
  private readonly seen = new Map<ts.Type, Set<ts.Type>>();

  constructor(private readonly checker: ts.TypeChecker) {}

  agree(a: ts.Type, b: ts.Type): boolean {
    if (a === b) return true;
    const met = this.seen.get(a) ?? new Set();
    if (met.has(b)) return true;
    this.seen.set(a, met.add(b));
    if (a.isUnionType() || b.isUnionType()) {
      const as = members(a);
      const bs = members(b);
      // Which member goes with which is not known: every one needs a partner.
      return as.every((x) => bs.length === 0 || bs.some((y) => this.agree(x, y))) &&
        bs.every((y) => as.length === 0 || as.some((x) => this.agree(x, y)));
    }
    if (a.isTypeReference() && b.isTypeReference() && a.getTarget() === b.getTarget()) {
      const bs = this.checker.getTypeArguments(b);
      return this.checker.getTypeArguments(a).every((x, i) => bs[i] !== undefined && this.agree(x, bs[i]!));
    }
    if (!isObject(a) || !isObject(b)) return true;
    const of = new Map(this.checker.getPropertiesOfType(b).map((p) => [p.name, p]));
    for (const p of this.checker.getPropertiesOfType(a)) {
      const q = of.get(p.name);
      if (q === undefined || ((p.flags ^ q.flags) & ts.SymbolFlags.Optional) !== 0) return false;
      of.delete(p.name);
      if (!this.agree(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(q))) return false;
    }
    if (of.size > 0) return false;
    const ai = this.checker.getIndexInfosOfType(a);
    const bi = this.checker.getIndexInfosOfType(b);
    if (ai.length !== bi.length || !ai.every((x, i) => this.agree(x.valueType, bi[i]!.valueType))) return false;
    return this.signatures(this.checker.getCallSignatures(a), this.checker.getCallSignatures(b)) &&
      this.signatures(this.checker.getConstructSignatures(a), this.checker.getConstructSignatures(b));
  }

  private signatures(as: readonly ts.Signature[], bs: readonly ts.Signature[]): boolean {
    return as.length === bs.length && as.every((a, i) => {
      const b = bs[i]!;
      const ap = a.getParameters();
      const bp = b.getParameters();
      const needed = this.needed(a);
      return ap.length === bp.length && a.hasRestParameter === b.hasRestParameter && needed !== null && needed === this.needed(b) &&
        ap.every((p, j) => this.agree(this.checker.getTypeOfSymbol(p), this.checker.getTypeOfSymbol(bp[j]!))) &&
        this.agree(this.checker.getReturnTypeOfSignature(a), this.checker.getReturnTypeOfSignature(b));
    });
  }

  /** How many arguments a call must pass; null where that is not known. */
  private needed(s: ts.Signature): number | null {
    const d = this.checker.signatureDeclaration(s);
    if (d === undefined || !("parameters" in d)) return null;
    const own = (d.parameters as readonly ts.ParameterDeclaration[]).filter((p) => !(ts.isIdentifier(p.name) && p.name.text === "this"));
    let n = own.length;
    while (n > 0 && (own[n - 1]!.questionToken !== undefined || own[n - 1]!.initializer !== undefined || own[n - 1]!.dotDotDotToken !== undefined)) n--;
    return n;
  }
}

const isObject = (t: ts.Type): boolean => (t.flags & ts.TypeFlags.Object) !== 0;
const members = (t: ts.Type): readonly ts.Type[] => (t.isUnionType() ? t.getTypes() : [t]).filter(isObject);
