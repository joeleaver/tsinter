/* Calls of a KEPT member (types/kept-member.ts, SEMANTICS.md S173): a
 * generic interface member whose one function keeps the interface's type
 * parameters.
 *
 * The function is compiled once for each set of types that a call written in
 * the program has: an INSTANCE. Where the literal is evaluated, each instance
 * becomes a closure over the same variables, and the field gets one closure
 * that holds them all, the HOLDER. A call takes its instance out of the
 * holder it finds in the object, so it runs that object's own function. The
 * holder's body runs only where dynamic code calls the member, whose types
 * no one knows: it ends the program by name. */
import * as ts from "../../ts7/adapter.js";
import { typeEquals, typeKey, type IrExpr, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { ReturnedLiterals, sameResult } from "../../types/closed-result.js";
import { keptSignature } from "../../types/kept-member.js";
import { type SoleFn, writtenResult } from "../../types/sole-literal.js";
import type { Lowerer } from "../lowerer.js";
import { memberArgs } from "./closed-member.js";
import { bodyReadsArguments } from "./lambdas.js";
import { type GenericSignature, inferTypeParamBindings } from "./generic-bindings.js";

type FuncT = IrType & { kind: "func" };
type Bindings = Map<ts.Symbol, IrType>;

interface Instance {
  readonly key: string;
  readonly bindings: Bindings;
  /** The compiled function's type, once asked for. */
  type?: FuncT;
}

/** A kept member of the program, with the instances its calls need. */
export interface KeptMember {
  readonly fn: SoleFn;
  readonly name: string;
  readonly signature: GenericSignature;
  /** The holder's function. */
  readonly holder: string;
  readonly instances: readonly Instance[];
}

/** The kept member with the slot `t`, or null. */
export function keptMemberOf(L: Lowerer, t: FuncT): KeptMember | null {
  const found = t.sole === undefined ? undefined : L.typeCtx.soleLiterals?.own.keptNamed(t.sole);
  if (found === undefined) return null;
  const known = L.keptMembers.get(t.sole!);
  if (known !== undefined) return known;
  const signature = keptSignature(L.checker, found.member);
  if (signature === null) return null;
  const name = found.member.name;
  const kept: KeptMember = {
    fn: found.fn, name, signature,
    holder: `%kept${L.keptMembers.size}_${name}`,
    instances: bound(L, null, "", () => instancesOf(L, found.fn, name, signature)),
  };
  L.keptMembers.set(t.sole!, kept);
  return kept;
}

/** An instance for each set of types in the program's calls. A call in
 * generic code whose types depend on that code's gives none. */
function instancesOf(L: Lowerer, fn: SoleFn, name: string, signature: GenericSignature): Instance[] {
  const found = new Map<string, Instance>();
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === name) {
      const of = L.checker.getNonNullableType(L.checker.getTypeAtLocation(n.expression.expression));
      const member = L.checker.getPropertyOfType(of, name);
      if (member !== undefined && L.typeCtx.soleLiterals?.own.keptBy(member) === fn) {
        const bindings = callBindings(L, n, signature);
        const key = bindings === null ? null : keyOf(signature, bindings);
        if (bindings !== null && key !== null && !found.has(key)) found.set(key, { key, bindings });
      }
    }
    ts.forEachChild(n, visit);
  };
  for (const file of L.moduleOrder) visit(file);
  return [...found.values()];
}

function callBindings(L: Lowerer, call: ts.CallExpression, signature: GenericSignature): Bindings | null {
  const resolved = L.checker.getResolvedSignature(call);
  return resolved === undefined ? null : inferTypeParamBindings(L, call, signature, resolved);
}

/** Null where a type parameter has no compiled type. */
function keyOf(signature: GenericSignature, bindings: Bindings): string | null {
  const types = signature.typeParams.map((p) => bindings.get(p));
  return types.some((t) => t === undefined) ? null : types.map((t) => typeKey(t!)).join(";");
}

/** `run` with the type parameters bound to `bindings`, and to nothing else. */
export function bound<T>(L: Lowerer, bindings: Bindings | null, context: string, run: () => T): T {
  const before = [L.typeParamBindings, L.typeParamTsBindings, L.implicitParamTypes, L.instantiationContext] as const;
  L.typeParamBindings = bindings;
  // (Two calls with one compiled type may have two types in TypeScript, so
  // the function cannot go by either.)
  L.typeParamTsBindings = null;
  L.implicitParamTypes = null;
  if (bindings !== null) L.instantiationContext = context;
  try {
    return run();
  } finally {
    [L.typeParamBindings, L.typeParamTsBindings, L.implicitParamTypes, L.instantiationContext] = before;
  }
}

const contextOf = (L: Lowerer, kept: KeptMember, inst: Instance): string =>
  `instantiating '${kept.name}' with ${[...inst.bindings.values()].map((t) => L.fmt(t)).join(", ")}`;

/** `run` for the instance's function, with the result the interface says. */
function asInstance<T>(L: Lowerer, kept: KeptMember, inst: Instance, run: (ret: IrType) => T): T {
  return bound(L, inst.bindings, contextOf(L, kept, inst), () => {
    const declared = L.checker.getReturnTypeOfSignature(L.checker.getSignatureFromDeclaration(kept.signature.decl)!);
    const ret = L.mapTypeOf(declared);
    if (ret === null) L.badType(kept.fn, declared);
    const before = L.lambdaRetOverrides.get(kept.fn);
    L.lambdaRetOverrides.set(kept.fn, ret);
    try {
      return run(ret);
    } finally {
      if (before === undefined) L.lambdaRetOverrides.delete(kept.fn);
      else L.lambdaRetOverrides.set(kept.fn, before);
    }
  });
}

/** Is `fn` a kept member's function, being compiled as an instance? Every
 * call that reaches it is then a `keptCall`. */
export function isKeptInstance(L: Lowerer, fn: ts.Node): boolean {
  return [...L.keptMembers.values()].some((k) => k.fn === fn && L.typeParamBindings?.has(k.signature.typeParams[0]!) === true);
}

/** The type of the instance's function. The function has to give the
 * interface's result itself, not a copy of its own. */
function typeOfInstance(L: Lowerer, kept: KeptMember, inst: Instance): FuncT {
  if (inst.type !== undefined) return inst.type;
  const type = asInstance(L, kept, inst, (ret) => {
    const gives = writtenResult(kept.fn, L.typeCtx);
    const literals = ReturnedLiterals.of(kept.fn, L.typeCtx);
    if (gives === null || !(typeEquals(gives, ret) || (literals !== null && literals.fit(gives) && literals.fit(ret)))) {
      L.unsupported("SC1090", kept.fn, `a generic interface member with a result of '${L.fmt(ret)}', where its one function gives a '${gives === null ? "?" : L.fmt(gives)}'`);
    }
    if (!typeEquals(gives, ret)) for (const t of [gives, ret]) L.closedSlotKeys.note(literals!.lacked(t), locOf(kept.fn));
    return L.lambdaSignature(kept.fn).funcType;
  });
  inst.type = type;
  return type;
}

/** The holder's function, and the one that makes a holder of its instances,
 * each made once. */
function holderOf(L: Lowerer, kept: KeptMember, slot: FuncT): { readonly fn: string; readonly make: string } {
  const types = kept.instances.map((i) => typeOfInstance(L, kept, i));
  const names = { fn: kept.holder, make: `${kept.holder}.make` };
  if (L.liftedFns.some((f) => f.name === names.fn)) return names;
  const loc = locOf(kept.fn);
  const held = types.map((type, i) => ({ localId: `i.${i}`, name: `i${i}`, type }));
  const locals = types.map((type, i) => ({ id: `i.${i}`, name: `i${i}`, type, mutable: false, boxed: true as const }));
  L.liftedFns.push({
    name: names.fn,
    sole: slot.sole!,
    params: slot.params.map((type, i) => ({ localId: `a.${i}`, name: `a${i}`, type })),
    returnType: slot.ret,
    captures: held,
    locals: [...locals, ...slot.params.map((type, i) => ({ id: `a.${i}`, name: `a${i}`, type, mutable: false }))],
    body: [{ kind: "runtimeFence", code: "SC1090", message: `'${kept.name}', a generic member of an interface, called from dynamic code, where the types of the call are not known [SC1090 at an interface member]`, loc }],
    loc,
  }, {
    name: names.make,
    params: held,
    returnType: slot,
    locals,
    body: [{ kind: "return", value: { kind: "closure", fnName: names.fn, captures: held.map((h) => h.localId), type: slot, loc }, loc }],
    loc,
  });
  return names;
}

/** What the literal's field holds. */
export function keptValue(L: Lowerer, kept: KeptMember, slot: FuncT): IrExpr {
  const { make } = holderOf(L, kept, slot);
  const args = kept.instances.map((inst, i) => {
    const suppressed = L.suppressStats;
    L.suppressStats ||= i > 0;
    try {
      const value = asInstance(L, kept, inst, () => L.lowerLambda(kept.fn));
      if (typeEquals(value.type, typeOfInstance(L, kept, inst))) return value;
    } finally {
      L.suppressStats = suppressed;
    }
    return L.unsupported("SC1090", kept.fn, "a generic interface member whose function has another compiled form than its calls");
  });
  return { kind: "call", callee: make, args, type: slot, loc: locOf(kept.fn) };
}

/** The call `call` of the member held by `closure`. */
export function keptCall(L: Lowerer, kept: KeptMember, call: ts.CallExpression, closure: IrExpr, slot: FuncT, loc: SrcLoc): IrExpr {
  if (call.questionDotToken !== undefined) L.unsupported("SC1090", call, "an optional call ('?.(') of a generic interface member with a closed slot");
  const bindings = callBindings(L, call, kept.signature);
  const key = bindings === null ? null : keyOf(kept.signature, bindings);
  const index = kept.instances.findIndex((i) => i.key === key);
  if (index < 0) L.unsupported("SC1090", call, `a call of the generic interface member '${kept.name}' whose types are not known where it is written (in generic code, through '[...]', or for a type without a value)`);
  if (call.arguments.length !== kept.fn.parameters.length && bodyReadsArguments(kept.fn)) {
    L.unsupported("SC1090", call, `a call of the generic interface member '${kept.name}' that leaves out an argument, where its function uses 'arguments'`);
  }
  const type = typeOfInstance(L, kept, kept.instances[index]!);
  const args = memberArgs(L, type, call.arguments, loc, call);
  const callee: IrExpr = { kind: "closureCapture", closure, fnName: holderOf(L, kept, slot).fn, index, type, loc };
  const out: IrExpr = { kind: "callValue", callee, args, complete: true, type: type.ret, loc };
  const want = L.mapTypeOf(L.typeOf(call));
  if (want === null) L.badType(call, L.typeOf(call));
  if (!sameResult(L.unions, out.type, want, (call.flags & ts.NodeFlags.OptionalChain) !== 0)) {
    L.unsupported("SC1090", call, `a generic interface member's result read as a '${L.fmt(want)}', where its function gives a '${L.fmt(out.type)}'`);
  }
  return typeEquals(want, out.type) ? out : L.coerceInto(call, out, want);
}
