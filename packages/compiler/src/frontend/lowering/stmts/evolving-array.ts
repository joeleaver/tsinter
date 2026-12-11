/* TypeScript's evolving array in a TypeScript source: `const xs = []`
 * followed by pushes (Playweft's matched.ts `despawn()`).
 *
 * Under noImplicitAny, tsc declares such a binding `any[]` and types every
 * READ of it by what the pushes before that read evolved it to
 * (`number[]` after `xs.push(i)`). The declaration's own `any[]` would make
 * the local a checked-dynamic array, which a typed slot (`take(xs)` with
 * `xs: readonly number[]`) refuses: the slot would get a COPY of an object
 * JavaScript shares. This rule gives the binding the evolved type instead,
 * the type tsc itself checks every read against, so the local is a static
 * array and its reads hand on the object itself.
 *
 * It applies only where that one type is the binding's whole truth: a
 * `const` inside a function or block (never file scope) with no
 * annotation, initialized by a bare `[]`; at least one
 * read; every read typed by the SAME evolved array type `E[]` (no read in
 * mid-evolution, before a later push widens it); every push or unshift
 * storing a value whose type is already part of `E`; and no index write,
 * `delete` or `length` assignment (`xs[4] = 5` past the end leaves holes,
 * which the checked-dynamic array keeps and a static array has none of).
 *
 * Every read must also FLOW where `E[]` is exactly the type expected
 * (the narrowing of Joe's ruling 1, 2026-12-11): a typed slot of that
 * array type, readonly or not (`take(xs)`, an annotated `return xs`); an
 * `Iterable` parameter (iterable-params.ts binds it to `E[]`); a
 * `console` method's `any` argument (`console.log(xs)`); an unannotated
 * binding (`const keep = xs`: the checker declares it `E[]` itself, and
 * its own references are held to these same rules); or
 * a use that hands nothing on: a member or element read, `for…of`, a
 * spread, a template span, an equality operand, `typeof`. A read flowing
 * into a WIDER slot (`(a: any[]) => a.push("s")`, `const zs:
 * (string|number)[] = xs`) would see the object JavaScript shares as
 * another type, and a read whose destination has no stated type (an
 * unannotated return, an object literal's field) is not checked here:
 * either keeps the declaration's checked-dynamic array, as before this
 * rule. Any other shape does too (null). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { type IrType, typeEquals } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { PoisonError } from "../lower-errors.js";
import { isLibIterableType } from "../calls/iterable-params.js";

interface Evolved {
  ts: ts.Type;
  ir: IrType;
}

/** The static array type of an evolving-array `const` in a TypeScript
 * source, or null when the rule does not apply (see the header). */
export function evolvedArrayType(L: Lowerer, decl: ts.VariableDeclaration): IrType | null {
  return evolvedOf(L, decl)?.ir ?? null;
}

function evolvedOf(L: Lowerer, decl: ts.VariableDeclaration): Evolved | null {
  const memo = L.evolvedArrayTypes.get(decl);
  if (memo !== undefined) return memo;
  // (in progress: a typeOf of the binding inside the scan answers the checker)
  L.evolvedArrayTypes.set(decl, null);
  const out = evolvedArrayTsType(L, decl);
  L.evolvedArrayTypes.set(decl, out);
  return out;
}

/** Per source file: the names of its candidate bindings (a `const` with
 * no annotation initialized by a bare `[]`), so typeOf's hook asks the
 * checker for a symbol only for identifiers spelled like one. */
const candidateNames = new WeakMap<ts.SourceFile, Map<string, ts.VariableDeclaration[]>>();

function candidatesOf(sf: ts.SourceFile): Map<string, ts.VariableDeclaration[]> {
  let m = candidateNames.get(sf);
  if (m !== undefined) return m;
  m = new Map();
  if (!sf.isDeclarationFile && !isJsSourceFile(sf)) {
    const found = m;
    const walk = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.type === undefined && n.initializer !== undefined &&
          (ts.getCombinedNodeFlags(n) & ts.NodeFlags.Const) !== 0) {
        let init: ts.Expression = n.initializer;
        while (ts.isParenthesizedExpression(init)) init = init.expression;
        if (ts.isArrayLiteralExpression(init) && init.elements.length === 0) {
          const list = found.get(n.name.text) ?? [];
          list.push(n);
          found.set(n.name.text, list);
        }
      }
      n.forEachChild(walk);
    };
    walk(sf);
  }
  candidateNames.set(sf, m);
  return m;
}

/** typeOf's hook: an identifier naming an evolving-array binding the rule
 * applies to (its declaration or any reference) answers the evolved array
 * type, so every lowering keyed on the checker type (the `push` the
 * checker types on `any[]`, element reads) sees the binding's static type. */
export function evolvedArrayRead(L: Lowerer, node: ts.Identifier): ts.Type | null {
  const decls = candidatesOf(node.getSourceFile()).get(node.text);
  if (decls === undefined) return null;
  const sym = L.checker.getSymbolAtLocation(node);
  if (sym === undefined) return null;
  for (const d of decls) {
    if (L.checker.getSymbolAtLocation(d.name) === sym) return evolvedOf(L, d)?.ts ?? null;
  }
  return null;
}

function evolvedArrayTsType(L: Lowerer, decl: ts.VariableDeclaration): Evolved | null {
  const sf = decl.getSourceFile();
  if (sf.isDeclarationFile || isJsSourceFile(sf)) return null;
  if (!ts.isIdentifier(decl.name) || decl.type !== undefined || decl.initializer === undefined) return null;
  if ((ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) === 0) return null;
  let init: ts.Expression = decl.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  if (!ts.isArrayLiteralExpression(init) || init.elements.length !== 0) return null;
  {
    // the declaration's own type, as the checker states it: `any[]`
    const dt = L.checker.getTypeAtLocation(decl.name);
    const de = L.checker.isArrayType(dt) ? L.checker.getTypeArguments(dt as ts.TypeReference)[0] : undefined;
    if (de === undefined || (de.flags & ts.TypeFlags.Any) === 0) return null;
  }
  const sym = L.checker.getSymbolAtLocation(decl.name);
  if (sym === undefined) return null;
  const name = decl.name.text;
  // The binding's scope: the block (or file) declaring it.
  let scope: ts.Node = decl.parent;
  while (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isModuleBlock(scope) && !ts.isCaseClause(scope) && !ts.isDefaultClause(scope)) {
    scope = scope.parent;
  }
  // A file-scope binding keeps its own path (modules/globals-bindings.ts):
  // other modules can import it, where this scan cannot see their reads.
  if (ts.isSourceFile(scope) || ts.isModuleBlock(scope)) return null;
  let evolved: Evolved | null = null;
  const stored: ts.Type[] = [];
  const reads: ts.Identifier[] = [];
  let ok = true;
  const visit = (n: ts.Node): void => {
    if (!ok) return;
    if (ts.isIdentifier(n) && n !== decl.name && n.text === name && L.checker.getSymbolAtLocation(n) === sym) {
      const store = storedTypes(L, n);
      if (store === "bad") ok = false;
      else if (store !== null) stored.push(...store);
      else {
        // A read: tsc types it by the array as evolved at this point. Every
        // read must agree (compared as compiled types: two reads of one
        // evolved shape may be distinct checker objects).
        const rt = L.checker.getTypeAtLocation(n);
        const elem = L.checker.isArrayType(rt) ? L.checker.getTypeArguments(rt as ts.TypeReference)[0] : undefined;
        const ir = elem === undefined || (elem.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) !== 0 ? null : irOf(L, rt);
        reads.push(n);
        if (ir === null || ir.kind !== "array") ok = false;
        else if (evolved === null) evolved = { ts: rt, ir };
        else if (!typeEquals(evolved.ir, ir)) ok = false;
      }
      return;
    }
    n.forEachChild(visit);
  };
  scope.forEachChild(visit);
  if (!ok || evolved === null) return null;
  const elemIr = (evolved as Evolved).ir;
  if (elemIr.kind !== "array") return null;
  // Every store fits the element as it is: the element itself, or one of
  // its union arms (a stored union, each of its arms).
  const elem = elemIr.elem;
  const arms = (t: IrType): IrType[] => (t.kind === "union" ? (L.unions.get(t.unionId)?.arms ?? [t]) : [t]);
  const elemArms = arms(elem);
  const fits = (t: ts.Type): boolean => {
    const ir = irOf(L, t);
    if (ir === null) return false;
    if (typeEquals(ir, elem)) return true;
    return arms(ir).every((a) => elemArms.some((e) => typeEquals(a, e)));
  };
  if (!stored.every(fits)) return null;
  const ev = evolved as Evolved;
  const seen = new Set<ts.Symbol>([sym]);
  return reads.every((r) => readFlowsAsIs(L, r, ev.ir, seen)) ? ev : null;
}

/** Does the read `n` hand the array on only where its evolved type `ir`
 * is exactly what is expected (see the header)? */
function readFlowsAsIs(L: Lowerer, n: ts.Identifier, ir: IrType, seen: Set<ts.Symbol>): boolean {
  let e: ts.Expression = n;
  while (ts.isParenthesizedExpression(e.parent) || ts.isNonNullExpression(e.parent)) e = e.parent;
  const p = e.parent;
  // uses that hand nothing on
  if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === e) return true;
  if (ts.isForOfStatement(p) && p.expression === e) return true;
  // An unannotated binding takes the read's own type, `E[]` itself: the
  // same object under another name, so ITS reads must flow as is too (and
  // it may not be index-written either). A destructuring reads elements.
  if (ts.isVariableDeclaration(p) && p.initializer === e && p.type === undefined) {
    return ts.isIdentifier(p.name) ? aliasFlowsAsIs(L, p.name, ir, seen) : true;
  }
  if (ts.isSpreadElement(p) || ts.isTemplateSpan(p) || ts.isTypeOfExpression(p)) return true;
  if (ts.isBinaryExpression(p)) {
    const k = p.operatorToken.kind;
    if (k === ts.SyntaxKind.EqualsEqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        k === ts.SyntaxKind.EqualsEqualsToken || k === ts.SyntaxKind.ExclamationEqualsToken) return true;
  }
  // a destination with a stated type
  const ctx = L.checker.getContextualType(e);
  if (ctx === undefined) return false;
  // An `Iterable` parameter of any element type: only the per-call-site
  // instance compiles one (iterable-params.ts binds it to `E[]` itself);
  // every other function with such a parameter is refused (SC2020).
  if (isLibIterableType(L, ctx)) return true;
  if ((ctx.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) {
    // Only the console's own methods, which print and keep nothing: other
    // `any` parameters, the standard library's included, may store the
    // array (`holder.push(xs)` on an `any[]`) where it is later written as
    // another type.
    if (!ts.isCallExpression(p) || !p.arguments.some((a) => a === e)) return false;
    const callee = p.expression;
    if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression) || callee.expression.text !== "console") return false;
    const csym = L.checker.getSymbolAtLocation(callee.expression);
    return csym !== undefined && L.checker.declarationsOf(csym).some((d) => L.isStdlibFile(d.getSourceFile()));
  }
  const want = irOf(L, ctx);
  return want !== null && typeEquals(want, ir);
}

/** Every reference to the unannotated alias `name` (bound to the evolved
 * array) reads it in a position `readFlowsAsIs` accepts, and none writes
 * an element or the length through it. */
function aliasFlowsAsIs(L: Lowerer, name: ts.Identifier, ir: IrType, seen: Set<ts.Symbol>): boolean {
  const sym = L.checker.getSymbolAtLocation(name);
  if (sym === undefined) return false;
  if (seen.has(sym)) return true;
  seen.add(sym);
  let ok = true;
  const visit = (n: ts.Node): void => {
    if (!ok) return;
    if (ts.isIdentifier(n) && n !== name && n.text === name.text && L.checker.getSymbolAtLocation(n) === sym) {
      const p = n.parent;
      const member = (ts.isElementAccessExpression(p) || (ts.isPropertyAccessExpression(p) && p.name.text === "length")) && p.expression === n;
      if (member && isWriteTarget(p)) ok = false;
      else if (!readFlowsAsIs(L, n, ir, seen)) ok = false;
      return;
    }
    n.forEachChild(visit);
  };
  name.getSourceFile().forEachChild(visit);
  return ok;
}

/** Is element access or member `p` written (assigned, compound-assigned,
 * incremented, deleted, or a destructuring/for…of target)? */
function isWriteTarget(p: ts.Expression): boolean {
  let e: ts.Node = p;
  for (;;) {
    const q = e.parent;
    if (ts.isParenthesizedExpression(q) || ts.isNonNullExpression(q)) {
      e = q;
      continue;
    }
    if (ts.isBinaryExpression(q) && q.left === e) {
      const k = q.operatorToken.kind;
      return k >= ts.SyntaxKind.FirstAssignment && k <= ts.SyntaxKind.LastAssignment;
    }
    if (ts.isPrefixUnaryExpression(q) || ts.isPostfixUnaryExpression(q)) {
      return q.operator === ts.SyntaxKind.PlusPlusToken || q.operator === ts.SyntaxKind.MinusMinusToken;
    }
    if (ts.isDeleteExpression(q)) return true;
    if ((ts.isForOfStatement(q) || ts.isForInStatement(q)) && q.initializer === e) return true;
    // inside a pattern: climb to see whether it is a destructuring target
    if (ts.isArrayLiteralExpression(q) || ts.isObjectLiteralExpression(q) || ts.isSpreadElement(q) ||
        ts.isSpreadAssignment(q) || (ts.isPropertyAssignment(q) && q.initializer === e)) {
      e = q;
      continue;
    }
    return false;
  }
}

function irOf(L: Lowerer, t: ts.Type): IrType | null {
  try {
    return L.mapTypeOf(t);
  } catch (e) {
    if (!(e instanceof PoisonError)) throw e;
    return null;
  }
}

/** The types an evolving operation at reference `n` stores into the array
 * (`n.push(a, b)`, `n.unshift(a)`; none for a `n.length` read), null
 * when `n` is a read, or "bad" for a store this rule does not take: a
 * spread argument, an index write, `delete`, a `length` assignment. */
function storedTypes(L: Lowerer, n: ts.Identifier): ts.Type[] | "bad" | null {
  const p = n.parent;
  const base = (e: ts.Expression): ts.Type => L.checker.getBaseTypeOfLiteralType(L.checker.getTypeAtLocation(e));
  if (ts.isPropertyAccessExpression(p) && p.expression === n && (p.name.text === "push" || p.name.text === "unshift")) {
    const c = p.parent;
    if (!ts.isCallExpression(c) || c.expression !== p) return null;
    if (c.arguments.some((a) => ts.isSpreadElement(a))) return "bad";
    return c.arguments.map(base);
  }
  // `n.length` is one of tsc's evolving-array operations too: it reads (or
  // truncates) without fixing the element type, which the checker reports
  // as the declared `any[]` there. Neither a read nor a store here.
  if (ts.isPropertyAccessExpression(p) && p.expression === n && p.name.text === "length") return isWriteTarget(p) ? "bad" : [];
  // An index write can store past the end (holes), and `delete` makes one.
  if (ts.isElementAccessExpression(p) && p.expression === n && isWriteTarget(p)) return "bad";
  return null;
}
