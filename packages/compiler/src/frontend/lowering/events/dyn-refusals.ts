/* What dynamic mode (events/dynamic.ts) refuses at an emitter site, as
 * functions of the program text and its checker types: the family rule
 * (dyn-family.ts) asks them before lowering, so a family whose unproven
 * names alone would make it dynamic stays static where dynamic mode could
 * not lower one of its uses (S162 item 8), and the dynamic-mode lowering
 * raises the same shape refusals (dynamicShapeRefusal) for the families
 * computed names force dynamic. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { ClassInfo } from "../classes/class-info.js";
import { emitOverrideComparable } from "./emit-overrides.js";
import { REGISTER_MEMBERS } from "./shared.js";

/** The members whose dynamic-mode lowering is the static one. */
export const nameIndependentMember = (member: string): boolean =>
  member === "eventNames" || member === "setMaxListeners" || member === "getMaxListeners";

/** A refusal dynamic mode makes from a site's shape alone. */
export interface ShapeRefusal {
  node: ts.Node;
  surface: string;
  hint?: string;
  /** A registered refusal code (L.unsupported); a no-lowering otherwise. */
  code?: "SC1090";
}

/** The refusal dynamic mode makes at `call` (member `member`, receiver
 * family `info`) before lowering any of its values, or null. Dynamic mode
 * builds no emit override, no listener array (GH #208), no spread call
 * and no argument count beyond Node's, and a plain EventEmitter has no
 * dynamic value to be a listener's `this`. */
export function dynamicShapeRefusal(L: Lowerer, call: ts.CallExpression, member: string, info: ClassInfo): ShapeRefusal | null {
  if (nameIndependentMember(member)) return null;
  const args = call.arguments;
  if (args.some(ts.isSpreadElement)) return { node: call, surface: `${member} with a spread argument` };
  const ov = emitOverrideComparable(L, info);
  if (ov) {
    return {
      node: call,
      surface: `'${member}' on an emitter class family with dynamic event names while '${ov.def.jsName || ov.def.name}' overrides emit`,
      hint: "emit overrides are lowered per literal event name only",
    };
  }
  if (member === "listeners" || member === "rawListeners") {
    return {
      node: call,
      surface: `${member}() on an emitter whose class family uses dynamic event names`,
      hint: "the listener array is not built for dynamic-mode emitters (GH #208) — listenerCount(name) counts",
    };
  }
  if (REGISTER_MEMBERS.has(member) || member === "off" || member === "removeListener") {
    const extrasPure = args.slice(2).every((a) => ts.isIdentifier(a) || ts.isLiteralExpression(a));
    if (args.length < 2 || !extrasPure) {
      return { node: call, surface: `${member} with ${args.length} arguments`, hint: "the supported form is (eventName, listener)" };
    }
    if (REGISTER_MEMBERS.has(member) && rootEmitter(L, info) && !listenerIgnoresThis(L, args[1]!)) {
      return {
        code: "SC1090",
        node: args[1]!,
        surface: `listeners that may read 'this' registered by '${member}' on a plain EventEmitter with dynamic event names`,
        hint: "a plain EventEmitter has no dynamic value to be the listener's 'this'; an arrow function, or a function that does not read 'this', registers",
      };
    }
    return null;
  }
  if (member === "emit" && args.length === 0) return { node: call, surface: "emit without an event name" };
  if (member === "removeAllListeners" && args.length > 1) return { node: call, surface: `removeAllListeners with ${args.length} arguments` };
  if (member === "listenerCount" && args.length !== 1 && args.length !== 2) {
    return { node: call, surface: `listenerCount with ${args.length} arguments` };
  }
  return null;
}

/** Raise `r` at its node. */
export function raiseShapeRefusal(L: Lowerer, r: ShapeRefusal): never {
  if (r.code !== undefined) L.unsupported(r.code, r.node, r.surface, r.hint);
  L.noLowering(r.surface, r.node, r.hint);
}

/** Could dynamic mode refuse a VALUE of `call` (the name, a listener, an
 * emitted argument, a listenerCount filter), judged by its checker type?
 * Dynamic mode takes a name typed string (or dynamic) and passes every
 * other value as a dynamic value; a type that maps to none of those may
 * be refused. A value whose type maps to one is lowered first, so its own
 * lowered type is what finally decides (dyn-family.ts noteStaticRetry). */
export function dynamicValueRefusalLikely(L: Lowerer, call: ts.CallExpression, member: string): boolean {
  const args = call.arguments;
  const nameOk = (n: ts.Expression): boolean => {
    try {
      return (L.typeOf(n).flags & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral)) !== 0;
    } catch {
      return false;
    }
  };
  const crosses = (n: ts.Expression): boolean => {
    try {
      const t = L.mapTypeOf(L.typeOf(n));
      return t !== null && (t.kind === "dyn" || t.kind === "jsval" || L.dynConvertible(t));
    } catch {
      return false;
    }
  };
  if (REGISTER_MEMBERS.has(member) || member === "off" || member === "removeListener") return !nameOk(args[0]!) || !crosses(args[1]!);
  if (member === "emit") return !nameOk(args[0]!) || !args.slice(1).every(crosses);
  if (member === "removeAllListeners") return args.length === 1 && !nameOk(args[0]!);
  if (member === "listenerCount") return !nameOk(args[0]!) || (args.length === 2 && !crosses(args[1]!));
  return false;
}

/** Is `info` the runtime root, a plain `new EventEmitter()` (no class
 * view, so no dynamic value to be a listener's `this`)? */
export const rootEmitter = (L: Lowerer, info: ClassInfo): boolean => info.builtinEmitter === true;

/** Can the listener `node` never observe its `this`? In this tier a
 * listener reads the `this` it is called with only through a plain
 * function's ambient receiver: TypeScript refuses `this` in a plain
 * function under noImplicitThis (SC1080, an explicit `this` parameter
 * included) and a detached method (`h.hit`, a bound method reference,
 * SC1090), but a `this` the checker types `any` (noImplicitThis off), a
 * JavaScript source's function and an object literal's method read it.
 * So: an arrow function, or a function expression or declaration
 * (through a `const` or a name) whose body reads no `this` of its own;
 * otherwise any closure (a function type) when no function of the
 * program reads its own `this` (programThisFree). */
function listenerIgnoresThis(L: Lowerer, node: ts.Expression): boolean {
  if (visiblyIgnoresThis(L, node)) return true;
  if (!programThisFree(L)) return false;
  try {
    return L.mapTypeOf(L.typeOf(node))?.kind === "func";
  } catch {
    return false;
  }
}

function visiblyIgnoresThis(L: Lowerer, node: ts.Expression, depth = 0): boolean {
  if (depth > 8) return false;
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  if (ts.isArrowFunction(node)) return true;
  if (ts.isFunctionExpression(node)) return !readsOwnThis(node);
  if (!ts.isIdentifier(node)) return false;
  const sym = L.resolveValueSymbol(node);
  const decls = sym ? L.checker.declarationsOf(sym) : [];
  const decl = decls.length === 1 ? decls[0]! : null;
  if (decl !== null && ts.isFunctionDeclaration(decl)) return !readsOwnThis(decl);
  if (decl === null || !ts.isVariableDeclaration(decl) || !decl.initializer || !ts.isVariableDeclarationList(decl.parent) ||
    (decl.parent.flags & ts.NodeFlags.Const) === 0) return false;
  return visiblyIgnoresThis(L, decl.initializer, depth + 1);
}

/** No function of the program can read the `this` it is called with: no
 * JavaScript source, and no `this` whose own function (arrows are
 * transparent) is a function declaration or expression, or an object
 * literal's method or accessor. A class member's `this` is its instance;
 * class members are never detached as values (field-read.ts). */
function programThisFree(L: Lowerer): boolean {
  const holder = L as unknown as { emitterProgramThisFree?: boolean };
  if (holder.emitterProgramThisFree !== undefined) return holder.emitterProgramThisFree;
  let free = true;
  const ownsThis = (n: ts.Node): boolean =>
    ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) ||
    ((ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n)) && ts.isObjectLiteralExpression(n.parent));
  const visit = (n: ts.Node, own: boolean): void => {
    if (!free) return;
    if (n.kind === ts.SyntaxKind.ThisKeyword && own) {
      free = false;
      return;
    }
    const next = ts.isArrowFunction(n) ? own
      : ts.isFunctionLike(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isClassStaticBlockDeclaration(n) || ts.isPropertyDeclaration(n) ? ownsThis(n)
      : own;
    n.forEachChild((c) => visit(c, next));
  };
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile || L.isStdlibFile(sf)) continue;
    if (/\.[cm]?jsx?$/.test(sf.fileName)) {
      free = false;
      break;
    }
    visit(sf, false);
    if (!free) break;
  }
  holder.emitterProgramThisFree = free;
  return free;
}

/** Does the function `fn` read its own `this` (in its body or its
 * arrows; not in nested functions or classes, which have their own)? */
function readsOwnThis(fn: ts.FunctionLikeDeclaration): boolean {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (n.kind === ts.SyntaxKind.ThisKeyword) {
      found = true;
      return;
    }
    if ((ts.isFunctionLike(n) && !ts.isArrowFunction(n)) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;
    n.forEachChild(visit);
  };
  fn.parameters.forEach(visit);
  if (fn.body) visit(fn.body);
  return found;
}

