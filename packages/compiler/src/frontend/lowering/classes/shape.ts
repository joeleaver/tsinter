/* Class shape collection: the entry (collectClassShape) and the
 * field and member analyses its walk (shape-inner.ts) consults:
 * late-bound symbol keys, JS field inference, the instance member names
 * of S138, dynamic-field admission and generic field initializers. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrType, UNDEFINED_T, typeEquals } from "../../../ir/nodes.js";
import { blockBodyOf } from "../calls/fn-decls.js";
import { type ParamShape } from "../calls/params.js";
import { typeKey } from "../../../ir/nodes.js";
import { isJsSourceFile } from "../../program.js";
import { uniqueSymbolKeyOf } from "../exprs/field-target.js";
import { declSymbolOf } from "../modules/file-init.js";

/** The KEY symbol behind a LATE-BOUND (`__@name@id`) property: resolved
   * from the argument of the element-access assignment that declared it
   * (`this[kLimit] = v` — the declaration list holds the BinaryExpression
   * or the ElementAccessExpression itself). Null when no declaration has
   * that shape (well-known-symbol members like `[Symbol.iterator]`). */
  export function lateBoundKeySymOf(L: Lowerer, p: ts.Symbol): ts.Symbol | null {
    for (const d of L.checker.declarationsOf(p)) {
      const access =
        ts.isBinaryExpression(d) && ts.isElementAccessExpression(d.left)
          ? d.left
          : ts.isElementAccessExpression(d)
            ? d
            : null;
      if (!access || !ts.isIdentifier(access.argumentExpression)) continue;
      const sym = L.resolveValueSymbol(access.argumentExpression);
      if (sym) return sym;
    }
    return null;
  }

/** Symbol-slot RETURN refinement (5.9.3 ABI parity): tsgo synthesizes no
   * late-bound property for a JS class's `this[k] = v` declaration (the
   * finding-5 family), so an unannotated method whose returns read a
   * declared symbol-keyed slot infers `any` — the checked-dynamic
   * fallback would box a value whose static type the class layout already
   * knows (5.9.3 inferred it through the late-bound property; runtime
   * output was identical either way, but the method ABI carried a dyn
   * box). Recovered here from the layout itself, under a shape that
   * cannot mis-type: an unannotated, non-async, non-generator JS method
   * whose LAST top-level statement is a return (no fall-through
   * `undefined` completion), where EVERY return statement (nested
   * functions excluded — they return elsewhere) returns `this[k]` with a
   * statically-resolved key declared in symbolFields, and all the slots
   * agree on one IR type. Null when the shape doesn't hold — the value
   * stays checked-dynamic exactly as before. */
  export function symbolSlotReturnType(
    L: Lowerer,
    fnLike: ts.MethodDeclaration,
    symbolFields: ReadonlyMap<ts.Symbol, string>,
    fields: ReadonlyMap<string, IrType>,
  ): IrType | null {
    if (symbolFields.size === 0) return null;
    if (fnLike.type !== undefined || !fnLike.body) return null;
    if (!isJsSourceFile(fnLike.getSourceFile())) return null;
    if (fnLike.asteriskToken !== undefined) return null;
    if (fnLike.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return null;
    const block = blockBodyOf(fnLike);
    if (!block) return null;
    const stmts = block.statements;
    const last = stmts[stmts.length - 1];
    if (!last || !ts.isReturnStatement(last)) return null;
    const returns: ts.ReturnStatement[] = [];
    const visit = (n: ts.Node): void => {
      if (ts.isFunctionLike(n)) return;
      if (ts.isReturnStatement(n)) returns.push(n);
      n.forEachChild(visit);
    };
    fnLike.body.forEachChild(visit);
    let out: IrType | null = null;
    for (const r of returns) {
      let e = r.expression;
      while (e !== undefined && ts.isParenthesizedExpression(e)) e = e.expression;
      if (e === undefined || !ts.isElementAccessExpression(e)) return null;
      if (e.expression.kind !== ts.SyntaxKind.ThisKeyword) return null;
      const key = uniqueSymbolKeyOf(L, e.argumentExpression);
      const fieldName = key ? symbolFields.get(key.sym) : undefined;
      const t = fieldName !== undefined ? fields.get(fieldName) : undefined;
      if (t === undefined || t.kind === "dyn") return null;
      if (out !== null && !typeEquals(out, t)) return null;
      out = t;
    }
    return out;
  }

/** The undefined-armed union of a JS class property's inferred type — the
   * honest slot for a field first assigned outside the constructor's top
   * level (undefined until the write runs, Node-exact). Null when the
   * inference is unmappable, checked-dynamic (dyn stays out of class
   * fields — KEEP NARROW), or an arm-less kind that cannot join a union
   * (genResultRecord's list). */
  export function undefArmedFieldType(L: Lowerer, p: ts.Symbol): IrType | null {
    const t = L.checker.getTypeOfSymbol(p);
    const mapped = L.mapTypeOf(t);
    if (!mapped || mapped.kind === "void" || mapped.kind === "dyn") return null;
    const byKey = new Map<string, IrType>();
    const arms = mapped.kind === "union" ? (L.unions.get(mapped.unionId)?.arms ?? []) : [mapped];
    for (const a of arms) {
      if (a.kind === "map" || a.kind === "regex" || a.kind === "jsval" || a.kind === "generator") {
        return null;
      }
      byKey.set(typeKey(a), a);
    }
    byKey.set(typeKey(UNDEFINED_T), UNDEFINED_T);
    const sorted = [...byKey.values()].sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
    return { kind: "union", unionId: L.unions.intern(sorted) };
  }

/** The instance member names a class's OWN declaration gives its instances
 * in Node (SEMANTICS.md S138): instance fields that emit (a `declare` field
 * emits nothing), parameter properties, instance methods and accessors (on
 * the prototype, which `in` and a dynamic read see), and `this.<name> = …`
 * assignments at the constructor's top level. Static members, abstract
 * declarations and index signatures give instances nothing. */
export function classInstanceMemberNames(decl: ts.ClassLikeDeclaration): Set<string> {
  const out = new Set<string>();
  const nameOf = (nm: ts.PropertyName | undefined): string | undefined =>
    nm === undefined ? undefined : ts.isIdentifier(nm) || ts.isStringLiteralLike(nm) || ts.isNumericLiteral(nm) ? nm.text : undefined;
  for (const m of decl.members as ts.NodeArray<ts.ClassElement>) {
    const flags = ts.canHaveModifiers(m) ? ts.getCombinedModifierFlags(m as unknown as ts.Declaration) : 0;
    if (flags & (ts.ModifierFlags.Static | ts.ModifierFlags.Abstract)) continue;
    if (ts.isPropertyDeclaration(m)) {
      if (flags & ts.ModifierFlags.Ambient) continue; // `declare x: T` emits nothing
      const n = nameOf(m.name);
      if (n !== undefined) out.add(n);
    } else if (ts.isMethodDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) {
      const n = nameOf(m.name);
      if (n !== undefined) out.add(n);
    } else if (ts.isConstructorDeclaration(m)) {
      for (const p of m.parameters) {
        const pf = ts.getCombinedModifierFlags(p);
        if (pf & (ts.ModifierFlags.Public | ts.ModifierFlags.Private | ts.ModifierFlags.Protected | ts.ModifierFlags.Readonly)) {
          if (ts.isIdentifier(p.name)) out.add(p.name.text);
        }
      }
      for (const st of m.body?.statements ?? []) {
        if (!ts.isExpressionStatement(st)) continue;
        const e = st.expression;
        if (
          ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isPropertyAccessExpression(e.left) && e.left.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
          out.add(e.left.name.text);
        }
      }
    }
  }
  return out;
}

/** Does the class assign `this.<name>` anywhere OTHER than a top-level
 * statement of its constructor (inside an `if`, a nested block, a method,
 * an arrow)? Such a property exists only once that code has run, so its
 * presence is a runtime fact. */
export function assignsThisMemberConditionally(decl: ts.ClassLikeDeclaration, name: string): boolean {
  let found = false;
  const isAssign = (n: ts.Node): boolean =>
    ts.isBinaryExpression(n) &&
    n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
    ts.isPropertyAccessExpression(n.left) && n.left.expression.kind === ts.SyntaxKind.ThisKeyword && n.left.name.text === name;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (isAssign(n)) {
      found = true;
      return;
    }
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) return;
    ts.forEachChild(n, visit);
  };
  for (const m of decl.members as ts.NodeArray<ts.ClassElement>) {
    if (ts.isConstructorDeclaration(m)) {
      for (const st of m.body?.statements ?? []) {
        // A top-level `this.x = …;` runs on every construction.
        if (ts.isExpressionStatement(st) && isAssign(st.expression)) continue;
        ts.forEachChild(st, visit);
      }
    } else {
      ts.forEachChild(m, visit);
    }
    if (found) return true;
  }
  return found;
}

/** S138: what an Error subclass's own declaration gives its instances that
 * the dynamic error encoding drops. `data`: OWN properties other than
 * Error's own `message` — an emitting field (a `message` FIELD too: it
 * defines a new enumerable property), a parameter property, and a
 * `this.<name> <op>= …` anywhere in the class body (a constructor at any
 * depth, a method: a `declare` field assigned anywhere, `name` and `code`
 * included), or a `toJSON` method (JSON would call it). `proto`: the names
 * of instance methods and accessors (on the prototype). */
export function errorDynLossy(decl: ts.ClassLikeDeclaration): { data?: true; name?: true; proto?: string[] } | null {
  const protoNames = new Set<string>();
  let data = false;
  let name = false;
  for (const m of decl.members as ts.NodeArray<ts.ClassElement>) {
    const flags = ts.canHaveModifiers(m) ? ts.getCombinedModifierFlags(m as unknown as ts.Declaration) : 0;
    if (flags & (ts.ModifierFlags.Static | ts.ModifierFlags.Abstract)) continue;
    if ((ts.isMethodDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) && (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name))) {
      protoNames.add(m.name.text);
    } else if (ts.isPropertyDeclaration(m) && !(flags & ts.ModifierFlags.Ambient)) {
      // An emitting field (`message` included); a `name` field is the own
      // name (below).
      if (ts.isIdentifier(m.name) && m.name.text === "name") name = true;
      else data = true;
    }
  }
  if (protoNames.has("toJSON")) data = true;
  for (const n of classInstanceMemberNames(decl)) {
    if (n === "name") name = true;
    else if (n !== "message" && !protoNames.has(n)) data = true;
  }
  // `this.x <op>= …` anywhere in the class body.
  const visit = (n: ts.Node): void => {
    if (data) return;
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      ts.isPropertyAccessExpression(n.left) && n.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
      n.left.name.text !== "message"
    ) {
      if (n.left.name.text === "name") name = true;
      else {
        data = true;
        return;
      }
    }
    // A nested class or a non-arrow function has its own `this`.
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n) || ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) return;
    ts.forEachChild(n, visit);
  };
  for (const m of decl.members as ts.NodeArray<ts.ClassElement>) {
    const flags = ts.canHaveModifiers(m) ? ts.getCombinedModifierFlags(m as unknown as ts.Declaration) : 0;
    if (flags & ts.ModifierFlags.Static) continue;
    ts.forEachChild(m, visit);
  }
  if (!data && !name && protoNames.size === 0) return null;
  return { ...(data ? { data: true as const } : {}), ...(name ? { name: true as const } : {}), ...(protoNames.size > 0 ? { proto: [...protoNames] } : {}) };
}

/** GH #135: does the class declare a STATIC `name` or `length` member? */
export const declaresStaticNameOrLength = (decl: ts.ClassLikeDeclaration): boolean =>
  declaresStatic(decl, (key) => key === "name" || key === "length");

/** Can the class have a STATIC `name` of its own? A key only its value
 * tells counts. */
export const mayDeclareStaticName = (decl: ts.ClassLikeDeclaration): boolean =>
  declaresStatic(decl, (key) => key === "name" || key === undefined);

/** Does the class declare a static member with such a key? `wanted` is asked
 * about the text of a plain, quoted or computed string-literal key, and
 * about undefined for any other computed key. */
function declaresStatic(decl: ts.ClassLikeDeclaration, wanted: (key: string | undefined) => boolean): boolean {
  return (decl.members as ts.NodeArray<ts.ClassElement>).some((m: ts.ClassElement) => {
    const nm = (m as { name?: ts.PropertyName }).name;
    if (nm === undefined) return false;
    // `name`, `"name"`, `["name"]` (a computed string-literal key).
    const text = ts.isIdentifier(nm) || ts.isStringLiteralLike(nm)
      ? nm.text
      : ts.isComputedPropertyName(nm) && ts.isStringLiteralLike(nm.expression)
        ? nm.expression.text
        : undefined;
    if (text === undefined && !ts.isComputedPropertyName(nm)) return false;
    return wanted(text) && ts.canHaveModifiers(m) && (ts.getModifiers(m) ?? []).some((x) => x.kind === ts.SyntaxKind.StaticKeyword);
  });
}

export function collectClassShape(L: Lowerer, decl: ts.ClassDeclaration): void {
    const symbol = L.collectDeferring(
      () => declSymbolOf(L, decl),
      () => L.collectClassShapeInner(decl),
    );
    // Typed receivers and module retention know the class only by its
    // qualified IR name — index the deferral under it too.
    if (symbol) L.deferredClassByName.set(L.classNamer(decl), symbol);
    // A poisoned class containing a static BLOCK or a DECORATOR must report
    // EAGERLY: deferral's premise ("an unreached broken declaration costs
    // nothing") fails here — Node runs the block (and calls the decorator)
    // when the class statement evaluates, referenced or not, so silently
    // dropping the declaration would drop observable side effects (the
    // classStaticBlock13/28 miscompiles).
    const hasDecorator = (n: ts.Node): boolean =>
      ((n as { modifiers?: readonly ts.Node[] }).modifiers ?? []).some(
        (m) => m.kind === ts.SyntaxKind.Decorator,
      );
    // Parameter decorators run at declaration time too (legacy decorators,
    // S136): a class carrying only those must flush its refusal eagerly.
    const hasDeclTimeCode = (n: ts.Node): boolean =>
      ts.isClassStaticBlockDeclaration(n) ||
      hasDecorator(n) ||
      ((n as { parameters?: readonly ts.Node[] }).parameters ?? []).some(hasDecorator);
    if (symbol && (hasDeclTimeCode(decl) || decl.members.some(hasDeclTimeCode))) {
      const diags = L.deferredDiags.get(symbol);
      if (diags) {
        L.deferredDiags.delete(symbol);
        if (!L.alreadyFlushed.has(symbol)) {
          L.flushedSymbols.add(symbol);
          for (const d of diags) L.pushDiag(d);
        }
      }
    }
    // A poisoned BASE this class EXTENDS must report EAGERLY for the same
    // reason: the derived statement evaluates its heritage when module
    // init reaches it (these are top-level declarations), and the base's
    // fence is the COMPILER's, not Node's — Node defines the base fine and
    // runs on — so a deferred trap there is a manufactured divergence, not
    // the Node-parity deferral is licensed by (classFieldSuperAccessibleJs2:
    // the binary refused at `class D extends C` where Node prints five
    // lines). Leaf poisoned classes stay deferred — only the extends edge
    // reports. Resolution runs under the collect pass's guard (this is
    // collectProgram), so the lookup neither flushes nor fences.
    {
      const baseIdent = decl.heritageClauses
        ?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
        ?.types.map((t) => t.expression)
        .filter(ts.isIdentifier)[0];
      const baseSym = baseIdent ? L.resolveValueSymbol(baseIdent) : null;
      const baseDiags = baseSym ? L.deferredDiags.get(baseSym) : undefined;
      if (baseSym && baseDiags) {
        L.deferredDiags.delete(baseSym);
        if (!L.alreadyFlushed.has(baseSym)) {
          L.flushedSymbols.add(baseSym);
          for (const d of baseDiags) L.pushDiag(d);
        }
      }
    }
  }

/** `export default class {}`: an anonymous class declaration whose JS name
 * is "default" (NamedEvaluation of the default export). */
export function isAnonymousDefaultClass(decl: ts.ClassLikeDeclaration): boolean {
  if (decl.name !== undefined || !ts.isClassDeclaration(decl)) return false;
  const flags = ts.getCombinedModifierFlags(decl as unknown as ts.Declaration);
  return (flags & ts.ModifierFlags.Default) !== 0;
}

/** An abstract method's signature — lambdaSignature minus the body check
   * (an abstract declaration IS exactly a signature; tsc rejects the
   * async/generator/generic-with-body combinations before this runs, and
   * the generic case fences at the caller). */
  export function abstractMemberSignature(L: Lowerer, member: ts.MethodDeclaration): { shapes: ParamShape[]; ret: IrType } {
    for (const param of member.parameters) {
      if (!ts.isIdentifier(param.name)) L.unsupported("SC1031", param);
    }
    return { shapes: L.paramShapes(member.parameters), ret: L.declaredReturnType(member, member.name) };
  }

/** `this.<m>` where `m` is a method of the enclosing class (a method
 * read as a value, not called). */
export function isThisMethodRead(L: Lowerer, e: ts.Expression): boolean {
  let x = e;
  while (ts.isParenthesizedExpression(x)) x = x.expression;
  if (!ts.isPropertyAccessExpression(x) || x.expression.kind !== ts.SyntaxKind.ThisKeyword) return false;
  let cls: ts.Node | undefined = x.parent;
  while (cls !== undefined && !ts.isClassDeclaration(cls) && !ts.isClassExpression(cls)) cls = cls.parent;
  if (cls === undefined) return false;
  const name = x.name.text;
  let c: ts.ClassLikeDeclaration | undefined = cls as ts.ClassLikeDeclaration;
  const seen = new Set<ts.Node>();
  while (c !== undefined && !seen.has(c)) {
    seen.add(c);
    if (c.members.some((m) => ts.isMethodDeclaration(m) && m.name !== undefined && ts.isIdentifier(m.name) && m.name.text === name &&
      !(ts.getModifiers(m) ?? []).some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword))) return true;
    const ext = c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
    if (ext === undefined) return false;
    let sym: ts.Symbol | undefined;
    try {
      sym = L.checker.getSymbolAtLocation(ext.expression);
      if (sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = L.checker.getAliasedSymbol(sym);
    } catch {
      return false;
    }
    const d = sym !== undefined ? L.checker.valueDeclarationOf(sym) : undefined;
    c = d !== undefined && (ts.isClassDeclaration(d) || ts.isClassExpression(d)) ? d : undefined;
  }
  return false;
}

/** Does the class around `stmt` assign `this.<name>` a dynamic value — an
 * `any`-typed one, or an object literal spreading an any/unknown/object
 * value — anywhere outside `stmt` itself? */
export function classReassignsDynamically(L: Lowerer, stmt: ts.Node, name: string): boolean {
  let cls: ts.Node | undefined = stmt.parent;
  while (cls !== undefined && !ts.isClassDeclaration(cls) && !ts.isClassExpression(cls)) cls = cls.parent;
  if (cls === undefined) return false;
  let found = false;
  const visit = (n: ts.Node): void => {
    if (found) return;
    if (
      ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(n.left) && n.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
      n.left.name.text === name && n.parent !== stmt
    ) {
      try {
        const dynFlags = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive;
        if ((L.checker.getTypeAtLocation(n.right).flags & ts.TypeFlags.Any) !== 0) found = true;
        // An object literal spreading a dynamic value (commander's JSDoc
        // `@param {object} [configuration]`, spread into the merge): the
        // literal is built as the dynamic object.
        // So does a literal holding such a literal (saveStateBeforeParse's
        // `{ _name, _optionValues: { ...this._optionValues } }`).
        else {
          const spreadsDynamic = (lit: ts.ObjectLiteralExpression): boolean => lit.properties.some((p) => {
            if (ts.isSpreadAssignment(p)) {
              const e = p.expression;
              if ((L.checker.getTypeAtLocation(e).flags & dynFlags) !== 0) return true;
              // A spread of a field the class itself holds dynamically
              // (initialized with an empty literal: the rule above).
              return ts.isPropertyAccessExpression(e) && e.expression.kind === ts.SyntaxKind.ThisKeyword &&
                classInitsEmptyLiteral(cls!, e.name.text);
            }
            return ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(p.initializer) && spreadsDynamic(p.initializer);
          });
          if (ts.isObjectLiteralExpression(n.right) && spreadsDynamic(n.right)) found = true;
        }
      } catch {
        /* checker trouble: not a dynamic assignment */
      }
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(cls, visit);
  return found;
}

/** Does the class's constructor initialize `this.<name>` with an empty
 * object literal (the dynamic-dictionary field rule)? */
function classInitsEmptyLiteral(cls: ts.Node, name: string): boolean {
  if (!ts.isClassDeclaration(cls) && !ts.isClassExpression(cls)) return false;
  const ctor = cls.members.find(ts.isConstructorDeclaration);
  return ctor?.body?.statements.some((st) =>
    ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression) &&
    st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(st.expression.left) &&
    st.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
    st.expression.left.name.text === name &&
    ts.isObjectLiteralExpression(st.expression.right) && st.expression.right.properties.length === 0) ?? false;
}

/** The generic function-like INITIALIZER behind a class FIELD —
 * `time = async <T>(...) => {...}` or `= function g<T>(...) {...}`
 * (parens stripped): bindingGenericFnNodeOf's shape rule, member form.
 * Null when the field isn't that shape. */
export function genericFieldFnNodeOf(member: ts.PropertyDeclaration): ts.FunctionExpression | ts.ArrowFunction | null {
  if (member.initializer === undefined) return null;
  let init: ts.Expression = member.initializer;
  while (ts.isParenthesizedExpression(init)) init = init.expression;
  if (
    (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) &&
    init.typeParameters !== undefined && init.body !== undefined
  ) {
    return init;
  }
  return null;
}

/** A dynamic (dyn) class field is admitted only in a JavaScript source on
 * the WasmGC lanes' one dynamic world: there a field inference leaves
 * `any` (`class V { input; value; _subscribers = new Map(); }`) holds the
 * dynamic value exactly as a record field does — the allocation seeds
 * dyn's own undefined (emitFieldSeed: Node's fresh-instance read), every
 * write crosses into dyn, and every read meets the per-site checked
 * lowerings JavaScript sources get (SEMANTICS.md S115-S117). TypeScript
 * sources and the other lanes keep the fence: an `unknown` field there is
 * the program author's to annotate. */
export function dynClassFieldAdmitted(L: Lowerer, node: ts.Node): boolean {
  return L.sharedDynamic && !L.engine && isJsSourceFile(node.getSourceFile());
}
