/* `Iterable<T>` parameters (Playweft's `despawnAll(indices: Iterable<number>)`).
 *
 * The standard library's `Iterable<T>` has no value representation: a
 * uniform "iterable object" would lose the caller's identity, which Node
 * observes (`keep[0] === arr`). But a PARAMETER of that type needs none.
 * A TypeScript function whose parameter is typed `Iterable<T>` is, morally,
 * `<I extends Iterable<T>>(xs: I)`: each direct call names an instance of
 * the body lowered with that parameter typed by the ARGUMENT's own type —
 * the implicit-any machinery (implicit-instances.ts), the bound type
 * riding typeOf (implicitParamTypes: the declared `Iterable<T>` has no
 * mapping, so the binding answers). The body lowers on the caller's own
 * value, so when `[Symbol.iterator]` is called, laziness (an array growing
 * mid-loop), `return()` on an early exit, a throwing iterator, identity and
 * spread/Array.from/new Set of the parameter are Node's by construction.
 *
 * What has no call site to instantiate keeps a named refusal: the function
 * taken as a VALUE (a callback slot, an alias, a library-mode export), and
 * locals or fields typed `Iterable` (they never reach this module). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrType } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import type { GenericFnInfo } from "./generic-instances.js";
import { bodyReadsArguments } from "./lambdas.js";
import { castsParam, paramWrittenInBody } from "./implicit-instances.js";

/** Is `t` the standard library's own `Iterable<T>` interface (an alias of
 * it included — the type's symbol is the lib interface either way)? */
export function isLibIterableType(L: Lowerer, t: ts.Type): boolean {
  const sym = t.getSymbol();
  if (sym === undefined || sym.name !== "Iterable") return false;
  return L.checker.declarationsOf(sym).some((d) => ts.isInterfaceDeclaration(d) && L.isStdlibFile(d.getSourceFile()));
}

/** The implicit-type-parameter slots of a TypeScript function-like whose
 * parameters include one typed `Iterable<T>`: parallel to decl.parameters,
 * the parameter's SYMBOL where the slot is such a parameter (identifier
 * named, annotated, not rest/optional/defaulted, never written or
 * type-asserted in the body), null elsewhere. Null overall when no slot qualifies, and for the
 * forms the per-call-site instance does not cover: JavaScript (its own
 * implicit-any story), ambient or body-less declarations, generic,
 * generator and async functions, and a body reading `arguments`. Those
 * keep the declaration's ordinary path and its SC2020 refusal. */
export function iterableParamSymbolsOf(
  L: Lowerer,
  decl: ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction,
): (ts.Symbol | null)[] | null {
  const sf = decl.getSourceFile();
  if (sf.isDeclarationFile || isJsSourceFile(sf)) return null;
  if (!decl.body || decl.asteriskToken || decl.typeParameters !== undefined) return null;
  if (decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
  if (ts.isFunctionDeclaration(decl) && bodyReadsArguments(decl)) return null;
  let any = false;
  const out = decl.parameters.map((param): ts.Symbol | null => {
    if (!ts.isIdentifier(param.name) || param.type === undefined) return null;
    if (param.dotDotDotToken || param.questionToken || param.initializer) return null;
    if (!isLibIterableType(L, L.checker.getTypeAtLocation(param.name))) return null;
    const sym = L.checker.getSymbolAtLocation(param.name);
    if (sym === undefined || paramWrittenInBody(L, decl.body!, sym, param.name.text)) return null;
    // A body asserting the parameter to a type (`xs as number[]`) assumes
    // a representation the argument may not have (a Set): no instance.
    if (castsParam(L, decl.body!, sym, param.name.text)) return null;
    any = true;
    return sym;
  });
  return any ? out : null;
}

/** The type one call's argument binds to an `Iterable<T>` slot: the
 * argument's own (literal-widened) checker type and its IR type. A spread
 * or omitted argument, or one whose type has no static representation
 * (the dynamic tier, a checked-dynamic value), refuses by name: the slot
 * has no type of its own to fall back to. */
export function iterableSlotBinding(
  L: Lowerer,
  call: ts.Node,
  arg: ts.Expression | undefined,
  param: ts.ParameterDeclaration,
): { ts: ts.Type; ir: IrType } {
  const name = ts.isIdentifier(param.name) ? param.name.text : "?";
  if (arg === undefined || ts.isSpreadElement(arg)) {
    L.unsupported("SC1090", arg ?? call, `a spread argument into the 'Iterable' parameter '${name}' (each call binds that parameter to its argument's own type; pass the iterable itself)`);
  }
  const t = L.checker.getBaseTypeOfLiteralType(L.typeOf(arg));
  let ir: IrType | null = null;
  try {
    ir = L.mapTypeOf(t);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
  }
  if (ir === null || ir.kind === "dyn" || ir.kind === "jsval" || ir.kind === "void" || ir.kind === "caught" ||
      ir.kind === "undefinedT" || ir.kind === "nullT" || isLibIterableType(L, t)) {
    L.unsupported(
      "SC1090",
      arg,
      `an argument of type '${L.checker.typeToString(t)}' into the 'Iterable' parameter '${name}' (each call compiles the function for its argument's own type, which must be a static iterable: an array, Set, Map, string, generator or iterable object)`,
    );
  }
  return { ts: t, ir };
}

/** An `Iterable`-parameter function reached where no call site binds its
 * parameters: taken as a value, or called as a tag. */
export function refuseIterableFnValue(L: Lowerer, blame: ts.Node, info: GenericFnInfo): never {
  return L.unsupported(
    "SC1090",
    blame,
    `taking '${info.baseName}' as a value (its 'Iterable' parameter compiles per call site, for each argument's own type, so only direct calls of '${info.baseName}' lower; or type the parameter by the one iterable it receives, such as 'readonly number[]')`,
  );
}
