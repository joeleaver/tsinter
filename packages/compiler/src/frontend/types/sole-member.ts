/* Four more kinds of interface member that a CLOSED slot can hold
 * (sole-literal.ts, SEMANTICS.md S173), beside the generic ones with a plain
 * function. Exactly one object literal of the program implements each:
 *
 *   overloaded  two or more method signatures, given as `get m() { return f; }`
 *               `m: f` or `{ f }`, where `f` is a top-level overloaded function. No
 *               slot type holds a function of several signatures; this one is
 *               that of the function's body, the only one that is compiled.
 *   given       one signature, whose parameters are not the function's own
 *               and do not convert into them (`readonly [string, string]`
 *               where the function takes a `readonly string[]`). The slot has
 *               the function's parameters, so a call passes them directly.
 *   kept        a generic one, whose function keeps the interface's type
 *               parameters (kept-member.ts).
 *   forwarded   a generic one, given as an overloaded one is, by the name of
 *               a top-level generic function (forwarded-member.ts).
 *
 * An overloaded member needs no interface: the literal of `const lib = { f }`
 * is built for no declared type, and the property itself declares the member
 * (`literalMember`). There each literal has a member of its own, so any number
 * of them can hold `f`. Such members are covered only in the last lowerings of
 * all (lowering/lowering-rounds.ts).
 *
 * Which members are given is known only once the types are compiled:
 * `SoleMembers.slotOf` decides, once for each member. */
import * as ts from "../ts7/adapter.js";
import type { IrType } from "../../ir/nodes.js";
import { typeEquals } from "../../ir/nodes.js";
import { type ForwardedFn, namedSymbol, namedValue } from "./forwarded-member.js";
import { keptSlot } from "./kept-member.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { mapType } from "./map-type.js";
import { foreignDtsDecl, type OwnershipCtx } from "./program-dts.js";
import { noteContextRead } from "./remembered-types.js";
import type { SoleFn } from "./sole-literal.js";

type FuncT = IrType & { kind: "func" };

export type SoleMember =
  | { readonly form: "overloaded"; readonly fn: ts.FunctionDeclaration; readonly getter: boolean }
  | { readonly form: "given"; readonly fn: SoleFn }
  | { readonly form: "kept"; readonly fn: SoleFn }
  | { readonly form: "forwarded"; readonly fn: ForwardedFn; readonly getter: boolean; readonly prop: ts.ObjectLiteralElementLike };

/** The name of a closed slot's one function, as a func type's `sole`. */
export function soleName(fn: ts.Node): string {
  return `${fn.getSourceFile().fileName}:${fn.pos}`;
}

/** Is `d` a member of a program interface that is not generic? `owns`: what
 * says whether a declaration file's are the program's. */
export function inPlainInterface(d: ts.Node, owns: OwnershipCtx): boolean {
  const owner = d.parent;
  return owner !== undefined && ts.isInterfaceDeclaration(owner) && (owner.typeParameters?.length ?? 0) === 0 && !foreignDtsDecl(d, owns);
}

/** The declaration that stands for `member`, if one of the two forms can
 * cover it: its only one, or the first of its overloads. */
export function memberDeclaration(checker: ts.TypeChecker, owns: OwnershipCtx, member: ts.Symbol): ts.Node | null {
  if ((member.flags & ts.SymbolFlags.Optional) !== 0) return null;
  const decls = checker.declarationsOf(member);
  const first = decls[0];
  if (first === undefined || !decls.every((d) => d.parent === first.parent) || !inPlainInterface(first, owns)) return null;
  if (decls.length === 1 ? first.kind !== ts.SyntaxKind.MethodSignature && !ts.isPropertySignature(first) : !decls.every((d) => d.kind === ts.SyntaxKind.MethodSignature)) return null;
  const sigs = checker.getCallSignatures(checker.getTypeOfSymbol(member));
  return sigs.length === decls.length && sigs.every((s) => s.getTypeParameters().length === 0) ? first : null;
}

/** Does `fn` read the `this` or the `arguments` of its own call? */
export function readsItsCall(fn: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found || ts.isTypeNode(n)) return;
    if (n.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(n) && n.text === "arguments")) found = true;
    else if ((ts.isFunctionLike(n) && !ts.isArrowFunction(n)) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    else ts.forEachChild(n, visit);
  };
  ts.forEachChild(fn, visit);
  return found;
}

/** The top-level overloaded function that `e` names, or null. */
function overloadedFunction(checker: ts.TypeChecker, e: ts.Expression | ts.ShorthandPropertyAssignment): ts.FunctionDeclaration | null {
  const symbol = namedSymbol(checker, e);
  if (symbol === undefined) return null;
  const decls = checker.declarationsOf(symbol);
  const bodies = decls.filter((d): d is ts.FunctionDeclaration => ts.isFunctionDeclaration(d) && d.body !== undefined);
  const fn = bodies[0];
  if (decls.length < 3 || bodies.length !== 1 || fn === undefined || !decls.every((d) => ts.isFunctionDeclaration(d) && ts.isSourceFile(d.parent) && d.typeParameters === undefined)) return null;
  if (fn.asteriskToken !== undefined || (fn.modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  return readsItsCall(fn) ? null : fn;
}

/** The overloaded member that `prop` makes of a literal that is built for no
 * declared type: the property is the member's own declaration. */
export function literalMember(checker: ts.TypeChecker, prop: ts.ObjectLiteralElementLike): SoleMember | null {
  const named = namedValue(prop);
  const fn = named === null ? null : overloadedFunction(checker, named.name);
  return fn === null ? null : { form: "overloaded", fn, getter: named!.getter };
}

/** The implementation `prop` gives the member declared at `d`. `plain`: the
 * function it writes, where a closed slot can hold that. */
export function memberOf(checker: ts.TypeChecker, d: ts.Node, prop: ts.ObjectLiteralElementLike, plain: SoleFn | null): SoleMember | null {
  const member = checker.getSymbolAtLocation((d as ts.MethodSignature).name);
  if (member === undefined) return null;
  if (checker.declarationsOf(member).length > 1) {
    return literalMember(checker, prop);
  }
  if (plain === null || readsItsCall(plain)) return null;
  // (Parameters typed by the interface are the interface's.)
  const [asked, own] = [checker.getTypeOfSymbol(member), checker.getTypeAtLocation(plain)].map((t) => checker.getCallSignatures(t)[0]?.getParameters() ?? []);
  const differs = own!.some((p, i) => asked![i] !== undefined && checker.getTypeOfSymbol(p) !== checker.getTypeOfSymbol(asked![i]));
  return differs ? { form: "given", fn: plain } : null;
}

/** The overloaded and the given members, by the declaration that stands for
 * each. */
export class SoleMembers {
  /** Every signature of an overloaded member and of its function. */
  private readonly overloads = new Map<ts.Node, ts.FunctionDeclaration>();
  private readonly bodies = new Map<string, ts.FunctionDeclaration>();
  /** Is one of the members a literal's own (`literalMember`)? */
  readonly ofLiterals: boolean;
  /** The names of all the functions (soleName). */
  readonly names: ReadonlySet<string>;
  /** The literals, written in the call of a generic member that is being
   * lowered, that are built for its function, and the parameter's type
   * (calls/closed-slot.ts). */
  readonly forFunction = new Map<ts.Node, ts.Type>();
  /** What maps the types; set before anything asks for a slot. */
  ctx: TypeMapperCtx | null = null;
  /** What `slotOf` decided. */
  readonly slots: ReadonlyMap<ts.Node, FuncT | null> = new Map();
  /** The members it is deciding. */
  private readonly deciding = new Set<ts.Node>();

  constructor(private readonly checker: ts.TypeChecker, readonly members: ReadonlyMap<ts.Node, SoleMember>) {
    this.names = new Set([...members.values()].map((m) => soleName(m.fn)));
    this.ofLiterals = [...members.keys()].some((d) => ts.isObjectLiteralElementLike(d));
    for (const [d, m] of members) {
      if (m.form !== "overloaded") continue;
      this.bodies.set(soleName(m.fn), m.fn);
      for (const of of [(d as ts.MethodSignature).name, m.fn.name!]) {
        const symbol = checker.getSymbolAtLocation(of);
        for (const s of symbol === undefined ? [] : checker.declarationsOf(symbol)) this.overloads.set(s, m.fn);
      }
    }
  }

  of(member: ts.Symbol): SoleMember | null {
    return this.members.size === 0 ? null : (this.members.get(this.checker.declarationsOf(member)[0]!) ?? null);
  }

  /** Does a getter answer the overloaded or forwarded `member`? */
  readsGetter(member: ts.Symbol): boolean {
    const m = this.of(member);
    return (m?.form === "overloaded" || m?.form === "forwarded") && m.getter;
  }

  /** Does `name` name the body of a function an overloaded member holds? */
  isBody(name: string): boolean {
    return this.bodies.has(name);
  }

  /** The overloaded functions that members hold, by the names of their bodies. */
  get overloaded(): ReadonlyMap<string, ts.FunctionDeclaration> {
    return this.bodies;
  }

  /** The function whose overloads `signatures` are, all of them. */
  bodyOf(signatures: readonly ts.Signature[]): ts.FunctionDeclaration | null {
    if (this.overloads.size === 0) return null;
    const fns = new Set(signatures.map((s) => this.overloads.get(this.checker.signatureDeclaration(s)!)));
    const [fn] = fns;
    return fns.size === 1 && fn !== undefined ? fn : null;
  }

  /** The function of a kept member, or null. */
  keptBy(member: ts.Symbol): SoleFn | null {
    const m = this.of(member);
    return m?.form === "kept" ? m.fn : null;
  }

  /** The forwarded member that `t` is the slot of (a function that two
   * members name has one slot), or null. */
  forwardedNamed(sole: string | undefined): (SoleMember & { form: "forwarded" }) | null {
    for (const m of this.members.values()) if (m.form === "forwarded" && soleName(m.fn) === sole) return m;
    return null;
  }

  /** The kept member whose function is `sole`. */
  keptNamed(sole: string): { readonly fn: SoleFn; readonly member: ts.Symbol } | undefined {
    for (const [d, m] of this.members) {
      if (m.form !== "kept" || soleName(m.fn) !== sole) continue;
      const member = this.checker.getSymbolAtLocation((d as ts.MethodSignature).name);
      if (member !== undefined) return { fn: m.fn, member };
    }
    return undefined;
  }

  /** The closed slot of a kept or a forwarded member, or null. */
  keptSlotOf(member: ts.Symbol): FuncT | null {
    const m = this.of(member);
    return this.ctx === null || (m?.form !== "kept" && m?.form !== "forwarded") ? null : keptSlot(m.fn, this.ctx);
  }

  /** The closed slot of a given member, or null where it has none: its
   * parameters convert (or are the same), or the results differ. */
  slotOf(member: ts.Symbol): FuncT | null {
    const m = this.of(member);
    const { ctx } = this;
    if (ctx === null || m?.form !== "given" || (member.flags & ts.SymbolFlags.Optional) !== 0) return null;
    const d = this.checker.declarationsOf(member)[0]!;
    // (A parameter's type may hold the interface: asked again, it has none.
    // That is no answer to remember, a later question gets the slot.)
    if (this.deciding.has(d)) {
      noteContextRead();
      return null;
    }
    const decided = this.slots.get(d);
    if (decided !== undefined) return decided;
    this.deciding.add(d);
    try {
      const slot = this.decide(member, m.fn, ctx);
      (this.slots as Map<ts.Node, FuncT | null>).set(d, slot);
      return slot;
    } finally {
      // (The mapping of a recursive type starts over by throwing.)
      this.deciding.delete(d);
    }
  }

  private decide(member: ts.Symbol, fn: SoleFn, ctx: TypeMapperCtx): FuncT | null {
    const asked = mapType(this.checker.getTypeOfSymbol(member), ctx);
    const own = mapType(this.checker.getTypeAtLocation(fn), ctx);
    if (asked?.kind !== "func" || own?.kind !== "func" || asked.rest === true || own.rest === true || !typeEquals(asked.ret, own.ret)) return null;
    if (own.params.length < asked.params.length || asked.params.every((p, i) => ctx.converts?.(p, own.params[i]!) !== false)) return null;
    return { ...own, sole: soleName(fn) };
  }

  /** The type that the implementation gives the argument `e` of a call of
   * one of these members, or a literal in `forFunction`. Undefined: `e` is
   * neither. */
  argumentType(e: ts.Node): ts.Type | undefined {
    if (this.members.size === 0 && this.forFunction.size === 0) return undefined;
    let arg = e;
    while (ts.isParenthesizedExpression(arg.parent)) arg = arg.parent;
    const built = this.forFunction.get(arg);
    if (built !== undefined) return built;
    if (this.members.size === 0) return undefined;
    const call = arg.parent;
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return undefined;
    const index = call.arguments.indexOf(arg as ts.Expression);
    const { checker } = this;
    const member = index < 0 ? undefined : checker.getPropertyOfType(checker.getNonNullableType(checker.getTypeAtLocation(call.expression.expression)), call.expression.name.text);
    const m = member === undefined ? null : this.of(member);
    // (A kept member's function has the interface's own types, and those of a
    // forwarded one's have to be the same.)
    if (m === null || m.form === "kept" || m.form === "forwarded" || (m.form === "given" && this.slotOf(member!) === null)) return undefined;
    const p = checker.getSignatureFromDeclaration(m.fn)?.getParameters()[index];
    return p === undefined ? undefined : checker.getTypeOfSymbol(p);
  }
}
