/* The objects the library may make, read from its declaration files: every
 * interface, class instance, class's statics, namespace object, the global
 * object and every object type literal, each with the member names it has
 * (its own, its bases', Object's, and Function's when callable).
 *
 * It answers one question for calls.ts: which of the library's functions
 * may stand behind the name m on a value of a given type? Types are
 * structural, so a value of a program type M may be any library object
 * with every member M requires: `f([1])` where `f(o: { forEach(cb: () =>
 * void): void })` calls the array's own forEach. A library object L stands
 * behind a value of type C when C's required members are all names L has
 * (a necessary condition of assignability, so the answer may be too large,
 * never too small), when C is callable only if L is, or when the program
 * copied L's members into its own objects (`force`). What L does under m is
 * the table's entry for the owner that declares m (L itself, a base,
 * Function or Object); a member whose declared type is a type parameter
 * holds a value the program handed the library (an iterator result's
 * `value`): any escaped function. An index signature names no member: a
 * dictionary's keys are data, and its values what was stored under them
 * (an array's elements are the program's values; calls.ts counts them).
 * Anything the declarations do not settle (a base that cannot be found, a
 * member the table does not list) may run anything. */
import * as ts from "../ts7/adapter.js";
import type { Cx } from "./context.js";
import { type Behavior, type OwnerKind, ownerMethod } from "./library.js";
import { isIndexName } from "./syntax.js";

/** What a member's declared type may hold: a library function, a value the
 * program handed the library (a type parameter), or no function. */
type Holds = "fn" | "value" | "none";

interface Owner {
  readonly kind: OwnerKind;
  /** The name the table knows it by. */
  readonly name: string;
  readonly own: Map<string, Holds>;
  /** Base types, each as the keys to look it up by (scoped first). */
  readonly bases: string[][];
  callable: boolean;
  /** An Object: Object's members are its too (a module namespace is not). */
  object: boolean;
  /** Has a number index signature: every value of a tuple type is one. */
  indexed: boolean;
}

interface Full {
  readonly names: Set<string>;
  /** A base could not be found: it may have any member. */
  readonly open: boolean;
}

/** What may stand behind a name: the library functions (by table entry;
 * undefined means anything) and whether any escaped function may. */
export interface LibraryAnswer {
  readonly behaviors: ReadonlySet<Behavior[] | undefined>;
  readonly escaped: boolean;
}

const NOTHING: LibraryAnswer = { behaviors: new Set(), escaped: false };

/** Library classes no function value can be an instance of. */
const NOT_CALLABLE_REFS = new Set([
  "Array", "ReadonlyArray", "Promise", "Map", "Set", "WeakMap", "WeakSet", "ReadonlyMap", "ReadonlySet", "Date",
  "RegExp", "Error", "Record",
]);

export class LibraryTypes {
  private readonly owners: Owner[] = [];
  private readonly byKey = new Map<string, Owner>();
  /** Declaration node (interface, class, type literal, namespace) → owner;
   * a class's statics are under its name node. */
  private readonly byNode = new Map<ts.Node, Owner>();
  private readonly global: Owner;
  private readonly full = new Map<Owner, Full>();
  private byName: Map<string, Owner[]> | null = null;
  private readonly wide: Owner[] = [];
  private readonly forced = new Set<Owner>();
  private forcedAll = false;
  /** Library modules' namespace objects may be values of the program. */
  private forcedModules = false;
  private bySimpleName: Map<string, Owner[]> | null = null;
  private readonly required = new Map<ts.Type, { names: string[]; callable: boolean }>();
  private readonly answers = new Map<ts.Type, Map<string, LibraryAnswer>>();

  constructor(
    private readonly cx: Cx,
    declarationFiles: readonly ts.SourceFile[],
    /** Read once the program has been swept (ProgramIndex). */
    private readonly ix: { readonly builtinSubclass: boolean },
  ) {
    this.global = this.owner("", "globalThis", "global");
    for (const sf of declarationFiles) {
      const scope = ts.isExternalModule(sf) ? `"${sf.fileName}"` : "";
      const ns = scope === "" ? this.global : this.owner(scope, scope, "namespace");
      if (scope !== "") ns.object = false;
      this.byNode.set(sf, ns);
      this.statements(sf.statements, scope, ns);
      ts.walkPreorder(sf, (n) => {
        if (n.kind === ts.SyntaxKind.TypeLiteral) this.typeLiteral(n as ts.TypeLiteralNode);
        return undefined;
      });
    }
  }

  /** A library object of this type has its library members under their
   * names in an object of the program's (a copy, a prototype, a base
   * class): it stands behind every type. A type the declarations do not
   * name forces every library object. */
  force(t: ts.Type): void {
    const parts = t.isUnionType() || t.isIntersectionType() ? (t as ts.UnionOrIntersectionType).getTypes() : [t];
    for (const p of parts) {
      if (this.cx.primitiveType(p)) continue;
      const s = p.getSymbol();
      const decls = s === undefined ? [] : this.cx.declarations(s);
      const statics = this.cx.checker.getConstructSignatures(p).length > 0;
      let found = false;
      for (const d of decls) {
        const o = statics && ts.isClassDeclaration(d) && d.name !== undefined ? this.byNode.get(d.name) : this.byNode.get(d);
        if (o !== undefined) {
          this.forced.add(o);
          found = true;
        }
      }
      if (!found) this.forcedAll = true;
    }
  }

  /** The library object a symbol declares (a module's namespace, a class,
   * an interface) stands behind every type; one the declarations do not
   * name: every library object. */
  forceSymbol(s: ts.Symbol | undefined): void {
    const owners = s === undefined ? [] : this.cx.declarations(s).map((d) => this.byNode.get(d));
    if (owners.length === 0 || owners.some((o) => o === undefined)) this.forcedAll = true;
    for (const o of owners) if (o !== undefined) this.forced.add(o);
  }

  /** The program reaches library modules' namespace objects in a way it
   * does not name (`require`, `import()`). */
  forceModules(): void {
    this.forcedModules = true;
  }

  /** Does any library object have a function under this name? */
  declares(name: string): boolean {
    return this.candidates(name).some((o) => this.fullOf(o).open || this.declaring(o, name, new Set()).some(([, h]) => h !== "none"));
  }

  /** The library functions that may stand behind `name` on a value of this
   * (non-primitive) type. */
  member(name: string, t: ts.Type): LibraryAnswer {
    let perType = this.answers.get(t);
    if (perType === undefined) this.answers.set(t, (perType = new Map()));
    let a = perType.get(name);
    if (a === undefined) perType.set(name, (a = this.compute(name, t)));
    return a;
  }

  private compute(name: string, t: ts.Type): LibraryAnswer {
    const behaviors = new Set<Behavior[] | undefined>();
    let escaped = false;
    const subclassed = this.ix.builtinSubclass;
    const holds = (o: Owner, h: Holds): void => {
      if (h === "fn") behaviors.add(ownerMethod(o.kind, o.name, name, subclassed));
      else if (h === "value") escaped = true;
    };
    // The member the type itself declares in the library (a method a
    // program class inherits from a library class).
    const prop = this.cx.checker.getPropertyOfType(t, name);
    if (prop !== undefined) {
      for (const d of this.cx.declarations(prop)) {
        if (!d.getSourceFile().isDeclarationFile) continue;
        const c = containerOf(d);
        const o = c === undefined ? undefined : this.byNode.get(c);
        if (o === undefined) behaviors.add(undefined);
        else holds(o, o.own.get(name) ?? "fn");
      }
    }
    // Every library object that may be a value of this type.
    for (const o of this.candidates(name)) {
      if (!this.admits(o, t)) continue;
      const f = this.fullOf(o);
      if (f.names.has(name)) {
        for (const [d, h] of this.declaring(o, name, new Set())) holds(d, h);
      } else if (f.open) behaviors.add(undefined);
    }
    return behaviors.size === 0 && !escaped ? NOTHING : { behaviors, escaped };
  }

  /** Owners that may have a member of this name. */
  private candidates(name: string): Owner[] {
    if (this.byName === null) {
      this.byName = new Map();
      for (const o of this.owners) {
        const f = this.fullOf(o);
        if (f.open) this.wide.push(o);
        for (const n of f.names) {
          const list = this.byName.get(n);
          if (list === undefined) this.byName.set(n, [o]);
          else list.push(o);
        }
      }
    }
    const named = this.byName.get(name) ?? [];
    return this.wide.length === 0 ? named : [...new Set([...named, ...this.wide])];
  }

  /** May an object of this owner be a value of type t? */
  private admits(o: Owner, t: ts.Type): boolean {
    if (this.forcedAll || this.forced.has(o)) return true;
    // A module's namespace object is a value only where the program imports
    // it (which forces it).
    if (isModule(o) && !this.forcedModules) return false;
    const r = this.requiredOf(t);
    if (r.callable && !o.callable) return false;
    const f = this.fullOf(o);
    if (f.open) return true;
    return r.names.every((n) => f.names.has(n) || (o.indexed && isIndexName(n)));
  }

  /** The member names every value of t has (symbol-keyed ones left out). */
  private requiredOf(t: ts.Type): { names: string[]; callable: boolean } {
    let r = this.required.get(t);
    if (r === undefined) {
      const checker = this.cx.checker;
      const names = checker
        .getPropertiesOfType(t)
        .filter((s) => (s.flags & ts.SymbolFlags.Optional) === 0 && !s.name.startsWith("__@"))
        .map((s) => s.name);
      const callable = checker.getCallSignatures(t).length > 0 || checker.getConstructSignatures(t).length > 0;
      r = { names, callable };
      this.required.set(t, r);
    }
    return r;
  }

  /** The owners that declare `name` for objects of `o`: itself, else its
   * bases, else Function's or Object's members. */
  private declaring(o: Owner, name: string, seen: Set<Owner>): [Owner, Holds][] {
    if (seen.has(o)) return [];
    seen.add(o);
    const own = o.own.get(name);
    if (own !== undefined) return [[o, own]];
    const out: [Owner, Holds][] = [];
    for (const keys of o.bases) {
      for (const b of this.resolve(keys)) out.push(...this.declaring(b, name, seen));
    }
    if (out.length > 0) return out;
    for (const [flag, key] of [[o.callable, "Function"], [o.object, "Object"]] as const) {
      const b = flag ? this.byKey.get(key) : undefined;
      if (b !== undefined && b !== o && !seen.has(b)) {
        const h = b.own.get(name);
        if (h !== undefined) return [[b, h]];
      }
    }
    return out;
  }

  private fullOf(o: Owner): Full {
    let f = this.full.get(o);
    if (f !== undefined) return f;
    // A cycle reads the partial answer; the first caller completes it.
    const names = new Set(o.own.keys());
    f = { names, open: false };
    this.full.set(o, f);
    let open = false;
    for (const keys of o.bases) {
      const bs = this.resolve(keys);
      if (bs.length === 0) open = true;
      for (const b of bs) {
        const bf = this.fullOf(b);
        for (const n of bf.names) names.add(n);
        open ||= bf.open;
      }
    }
    for (const [flag, key] of [[o.callable, "Function"], [o.object, "Object"]] as const) {
      const b = flag ? this.byKey.get(key) : undefined;
      if (b !== undefined && b !== o) for (const n of b.own.keys()) names.add(n);
    }
    f = { names, open };
    this.full.set(o, f);
    return f;
  }

  /** A base type by its keys; a name imported from another module (which
   * the declarations alone do not resolve): every class or interface of that
   * name, in any module. None: the base may have any member. */
  private resolve(keys: string[]): Owner[] {
    for (const k of keys) {
      const o = this.byKey.get(k);
      if (o !== undefined) return [o];
    }
    if (keys.length === 0) return [];
    if (this.bySimpleName === null) {
      this.bySimpleName = new Map();
      for (const o of this.owners) {
        if (o.kind !== "instance" && o.kind !== "other" && o.kind !== "statics") continue;
        if (o.name === "") continue;
        const k = o.kind === "statics" ? `static ${o.name}` : o.name;
        const list = this.bySimpleName.get(k);
        if (list === undefined) this.bySimpleName.set(k, [o]);
        else list.push(o);
      }
    }
    const last = keys[keys.length - 1]!;
    const i = last.lastIndexOf("::");
    return this.bySimpleName.get(i < 0 ? last : last.slice(i + 2)) ?? [];
  }

  private owner(scope: string, name: string, kind: OwnerKind): Owner {
    const key = kind === "statics" ? `${scope}::static ${name}` : scope === "" ? name : `${scope}::${name}`;
    let o = this.byKey.get(key);
    if (o === undefined) {
      o = { kind, name, own: new Map(), bases: [], callable: kind === "statics", object: true, indexed: false };
      if (kind === "instance" && scope === "" && (name === "Function" || name === "CallableFunction" || name === "NewableFunction")) {
        o.callable = true;
      }
      this.byKey.set(key, o);
      this.owners.push(o);
    }
    return o;
  }

  /** A namespace's or file's statements: the types they declare, and the
   * values they hold as members of `ns`. */
  private statements(stmts: readonly ts.Statement[], scope: string, ns: Owner): void {
    for (const st of stmts) {
      if (ts.isInterfaceDeclaration(st)) {
        const o = this.owner(scope, st.name.text, scope === "" ? "instance" : "other");
        this.byNode.set(st, o);
        for (const h of st.heritageClauses ?? []) for (const t of h.types) o.bases.push(baseKeys(scope, t.expression));
        this.members(o, st.members);
      } else if (ts.isClassDeclaration(st) && st.name !== undefined) {
        const name = st.name.text;
        const inst = this.owner(scope, name, scope === "" ? "instance" : "other");
        const stat = this.owner(scope, name, "statics");
        this.byNode.set(st, inst);
        this.byNode.set(st.name, stat);
        ns.own.set(name, "fn");
        for (const h of st.heritageClauses ?? []) {
          if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue;
          for (const t of h.types) {
            inst.bases.push(baseKeys(scope, t.expression));
            stat.bases.push(baseKeys(scope, t.expression).map((k) => staticKeyOf(k)));
          }
        }
        this.members(inst, st.members.filter((m) => !isStatic(m)));
        this.members(stat, st.members.filter((m) => isStatic(m)));
      } else if (ts.isFunctionDeclaration(st) && st.name !== undefined) {
        ns.own.set(st.name.text, "fn");
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name)) ns.own.set(d.name.text, holdsOf(d.type, typeParams(d)));
        }
      } else if (ts.isEnumDeclaration(st)) {
        ns.own.set(st.name.text, "none");
      } else if (ts.isModuleDeclaration(st)) {
        this.namespace(st, scope, ns);
      } else if (ts.isExportDeclaration(st) || ts.isExportAssignment(st) || ts.isImportEqualsDeclaration(st)) {
        // Re-exports and `export =`: the namespace holds what the
        // declarations here do not name.
        ns.bases.push([]);
      }
    }
  }

  private namespace(st: ts.ModuleDeclaration, scope: string, ns: Owner): void {
    // `declare global { … }`: the 7 parser keeps no flag for it, only the name.
    const global = ts.isIdentifier(st.name) && st.name.text === "global";
    const text = ts.isIdentifier(st.name) ? st.name.text : `"${st.name.text}"`;
    const inner = global ? "" : scope === "" ? text : `${scope}.${text}`;
    const owner = global ? this.global : this.owner(inner, inner, "namespace");
    if (!global) {
      this.byNode.set(st, owner);
      if (ts.isStringLiteral(st.name)) owner.object = false;
      else ns.own.set(text, "none");
    }
    const body = st.body;
    if (body === undefined) return;
    if (ts.isModuleBlock(body)) this.statements(body.statements, inner, owner);
    else if (ts.isModuleDeclaration(body)) this.namespace(body, inner, owner);
  }

  private typeLiteral(n: ts.TypeLiteralNode): void {
    const o: Owner = { kind: "other", name: "", own: new Map(), bases: [], callable: false, object: true, indexed: false };
    this.owners.push(o);
    this.byNode.set(n, o);
    this.members(o, n.members);
  }

  private members(o: Owner, members: readonly ts.Node[]): void {
    for (const m of members) {
      if (ts.isCallSignatureDeclaration(m) || ts.isConstructSignatureDeclaration(m) || ts.isConstructorDeclaration(m)) {
        if (!ts.isConstructorDeclaration(m)) o.callable = true;
        continue;
      }
      if (ts.isIndexSignatureDeclaration(m)) {
        const key = m.parameters[0]?.type;
        if (key !== undefined && key.kind === ts.SyntaxKind.NumberKeyword) o.indexed = true;
        continue;
      }
      const nameNode = (m as { name?: ts.PropertyName }).name;
      const name = nameNode === undefined ? null : memberText(nameNode);
      if (name === null) continue;
      let h: Holds;
      if (ts.isMethodSignatureDeclaration(m) || ts.isMethodDeclaration(m)) h = "fn";
      else if (ts.isGetAccessorDeclaration(m)) h = holdsOf(m.type, typeParams(m));
      else if (ts.isSetAccessorDeclaration(m)) h = "none";
      else if (ts.isPropertySignature(m) || ts.isPropertyDeclaration(m)) h = holdsOf(m.type, typeParams(m));
      else h = "fn";
      o.own.set(name, join(o.own.get(name) ?? null, h));
    }
  }
}

/** A library module's namespace object (a file module, `declare module
 * "m"`), or a namespace object declared in one: the program reaches it only
 * by importing it, or reading it off an imported one. */
function isModule(o: Owner): boolean {
  return o.kind === "namespace" && (!o.object || o.name.startsWith('"'));
}

function join(a: Holds | null, b: Holds): Holds {
  if (a === "fn" || b === "fn") return "fn";
  if (a === "value" || b === "value") return "value";
  return "none";
}

/** What a declared type may hold, from its syntax (the library's own
 * declarations are not type-checked here). A reference is to a type
 * parameter (a value the program handed over) or else may be a function,
 * except the library classes no function is an instance of. */
function holdsOf(t: ts.TypeNode | undefined, params: ReadonlySet<string>): Holds {
  if (t === undefined) return "fn";
  switch (t.kind) {
    case ts.SyntaxKind.StringKeyword:
    case ts.SyntaxKind.NumberKeyword:
    case ts.SyntaxKind.BooleanKeyword:
    case ts.SyntaxKind.BigIntKeyword:
    case ts.SyntaxKind.SymbolKeyword:
    case ts.SyntaxKind.UndefinedKeyword:
    case ts.SyntaxKind.NullKeyword:
    case ts.SyntaxKind.VoidKeyword:
    case ts.SyntaxKind.NeverKeyword:
    case ts.SyntaxKind.LiteralType:
    case ts.SyntaxKind.TemplateLiteralType:
    case ts.SyntaxKind.ArrayType:
    case ts.SyntaxKind.TupleType:
      return "none";
    case ts.SyntaxKind.TypeLiteral:
      return (t as ts.TypeLiteralNode).members.some((m) => ts.isCallSignatureDeclaration(m) || ts.isConstructSignatureDeclaration(m)) ? "fn" : "none";
    case ts.SyntaxKind.ParenthesizedType:
      return holdsOf((t as ts.ParenthesizedTypeNode).type, params);
    case ts.SyntaxKind.UnionType:
    case ts.SyntaxKind.IntersectionType:
      return (t as ts.UnionTypeNode).types.reduce<Holds>((h, u) => join(h, holdsOf(u, params)), "none");
    case ts.SyntaxKind.TypeOperator: {
      const op = t as ts.TypeOperatorNode;
      return op.operator === ts.SyntaxKind.ReadonlyKeyword ? holdsOf(op.type, params) : "none";
    }
    case ts.SyntaxKind.TypeReference: {
      const ref = (t as ts.TypeReferenceNode).typeName;
      const name = ts.isIdentifier(ref) ? ref.text : ref.right.text;
      if (ts.isIdentifier(ref) && params.has(name)) return "value";
      return NOT_CALLABLE_REFS.has(name) ? "none" : "fn";
    }
    default:
      return "fn";
  }
}

/** The type parameters in scope at a declaration. */
function typeParams(n: ts.Node): Set<string> {
  const out = new Set<string>();
  for (let p: ts.Node | undefined = n; p !== undefined; p = p.parent) {
    const tps = (p as { typeParameters?: readonly ts.TypeParameterDeclaration[] }).typeParameters;
    if (tps !== undefined) for (const tp of tps) out.add(tp.name.text);
  }
  return out;
}

function memberText(n: ts.PropertyName): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isPrivateIdentifier(n)) return n.text;
  if (ts.isNumericLiteral(n)) return String(Number(n.text));
  return null;
}

function isStatic(m: ts.Node): boolean {
  return (ts.getCombinedModifierFlags(m as ts.Declaration) & ts.ModifierFlags.Static) !== 0;
}

/** A base type's lookup keys: in the declaring scope, then global. */
function baseKeys(scope: string, e: ts.Expression): string[] {
  const name = ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null;
  if (name === null) return [];
  return scope === "" ? [name] : [`${scope}::${name}`, name];
}

function staticKeyOf(key: string): string {
  const i = key.lastIndexOf("::");
  return i < 0 ? `::static ${key}` : `${key.slice(0, i)}::static ${key.slice(i + 2)}`;
}

/** The node a member declaration's owner is recorded under: its interface,
 * class (a static member's: the class's name), type literal, namespace or
 * file. */
function containerOf(d: ts.Node): ts.Node | undefined {
  let p = d.parent;
  if (p !== undefined && ts.isClassDeclaration(p) && p.name !== undefined && isStatic(d)) return p.name;
  if (p !== undefined && ts.isVariableDeclarationList(p)) p = p.parent?.parent;
  if (p !== undefined && ts.isModuleBlock(p)) p = p.parent;
  return p;
}
