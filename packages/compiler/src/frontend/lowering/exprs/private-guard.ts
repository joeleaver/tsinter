/* A private member (`#k`, `#m()`, `get #a()`) reached through a dynamic
 * value (exprs/private-dyn.ts): the declaring class's brand, tested where
 * Node tests it, with Node's TypeError when the value does not hold it.
 *
 * In this closed world a brand is held by exactly the instances of the
 * declaring class and its subclasses (exprs/private-in.ts), so the test is
 * instanceof's run-time test against the declarer (dynInstanceOfProgramClass:
 * a view of such an instance, or an error of that class). The guard is a
 * lifted helper (`%privguard.<n>(x: jsval): C`) because it throws: the value
 * the brand test passed is the instance its view holds (the class exit). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { BOOL, DYN, JSVAL, STRING, type IrExpr, type IrStmt, type IrType, type SrcLoc } from "../../../ir/nodes.js";
import type { ClassInfo } from "../classes/class-info.js";
import { classUnview, userErrorClass, userErrorExitHelper, viewableClass } from "../class-views.js";
import { dynInstanceOfProgramClass } from "./instanceof.js";

/** How the access uses the member: read, assigned (`=`), read and assigned
 * (`+=`, `++`), or called. Node checks the brand when it reads (a call reads
 * the method first) and, for a plain assignment, when it writes — after the
 * right side. */
export type PrivateUse = "read" | "write" | "update" | "call";

/** The private member an access names, as its declaring class holds it. */
export interface PrivateMember {
  name: string;
  /** The declaring class (whose brand the access needs). */
  info: ClassInfo;
  decl: ts.ClassLikeDeclaration;
  /** A field (its value read or written), or a method or accessor (V8
   * checks the receiver against the class for those). */
  member: "field" | "method" | "accessor";
  isStatic: boolean;
}

/** The class declaring the private name `priv` spells: the nearest
 * enclosing class declaring it (JS scoping — an inner class's spelling
 * shadows an outer one's), and that member. */
export function privateNameOwner(priv: ts.PrivateIdentifier): { decl: ts.ClassLikeDeclaration; member: ts.ClassElement; isStatic: boolean } | null {
  for (let n: ts.Node | undefined = priv.parent; n; n = n.parent) {
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) {
      const member = n.members.find((m) => {
        const name = (m as { name?: ts.PropertyName }).name;
        return name !== undefined && ts.isPrivateIdentifier(name) && name.text === priv.text;
      });
      if (member) {
        const isStatic =
          ts.canHaveModifiers(member) &&
          ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) === true;
        return { decl: n, member, isStatic };
      }
    }
  }
  return null;
}

/** The lowered class declaring `decl` (the class being lowered, or the
 * registered one). */
export function declaringClassInfo(L: Lowerer, decl: ts.ClassLikeDeclaration): ClassInfo | undefined {
  if (L.currentClass?.decl === decl) return L.currentClass;
  const sym = decl.name ? L.checker.getSymbolAtLocation(decl.name) : undefined;
  return sym ? L.classBySymbol.get(sym) : undefined;
}

/** The member `access` names, or a stop by name where no brand test can
 * answer for it (a static's brand is the class object itself, a generic
 * family shares one brand across its instantiations). */
export function privateMemberOf(L: Lowerer, access: ts.PropertyAccessExpression & { name: ts.PrivateIdentifier }): PrivateMember {
  const name = access.name.text;
  const owner = privateNameOwner(access.name);
  // tsc rejects the spelling outside a declaring class body; defensive.
  if (owner === null) L.unsupported("SC1090", access, `'${name}' outside a class declaring it`);
  const info = declaringClassInfo(L, owner.decl);
  if (info === undefined) {
    L.unsupported("SC1090", access, `'${name}' on a dynamic value where the declaring class has no lowering (see the class declaration's own diagnostic)`);
  }
  if (owner.isStatic) {
    L.unsupported("SC1090", access, `the private static '${name}' read through a dynamic value (its brand is the declaring class object; read it through the class)`);
  }
  if (info.generic || info.genericInstance) {
    L.unsupported("SC1090", access, `'${name}' on a dynamic value inside a generic class (JS shares one brand across every instantiation; these layouts mint one class per instantiation)`);
  }
  const m = owner.member;
  const member = ts.isMethodDeclaration(m) ? "method" : ts.isGetAccessor(m) || ts.isSetAccessor(m) ? "accessor" : "field";
  return { name, info, decl: owner.decl, member, isStatic: owner.isStatic };
}

/** How `access` uses its member (PrivateUse). Null for a destructuring or
 * loop target, which the guard does not serve. */
export function privateUseOf(access: ts.PropertyAccessExpression): PrivateUse | null {
  let top: ts.Node = access;
  while (ts.isParenthesizedExpression(top.parent)) top = top.parent;
  const p = top.parent;
  if ((ts.isCallExpression(p) && p.expression === top) || (ts.isTaggedTemplateExpression(p) && p.tag === top)) return "call";
  if (ts.isBinaryExpression(p) && p.left === top) {
    const op = p.operatorToken.kind;
    if (op === ts.SyntaxKind.EqualsToken) return "write";
    if (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment) return "update";
  }
  if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
      (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) {
    return "update";
  }
  if (inAssignmentPattern(top)) return null;
  return "read";
}

/** Is `n` an element of a destructuring assignment's pattern, or a
 * for-in/for-of loop's target? */
function inAssignmentPattern(n: ts.Node): boolean {
  let at: ts.Node = n;
  for (;;) {
    const p = at.parent;
    if ((ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer === at) return true;
    if (ts.isBinaryExpression(p)) return p.left === at && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && at !== n;
    if (ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isSpreadElement(p) || ts.isSpreadAssignment(p) ||
        ts.isParenthesizedExpression(p) || (ts.isPropertyAssignment(p) && p.initializer === at) || ts.isShorthandPropertyAssignment(p)) {
      at = p;
      continue;
    }
    return false;
  }
}

/** Node's TypeError texts for a receiver that does not hold the brand, and
 * for a nullish one (V8 reads the class's name off it for a method or an
 * accessor, the member's name for a field). */
function messages(m: PrivateMember, use: PrivateUse): { brand: string; nullish: (n: "null" | "undefined") => string } {
  if (m.member !== "field") {
    const label = m.decl.name?.text ?? "anonymous";
    return { brand: `Receiver must be an instance of class ${label}`, nullish: (n) => `Cannot read properties of ${n} (reading '${label}')` };
  }
  if (use === "write") {
    return {
      brand: `Cannot write private member ${m.name} to an object whose class did not declare it`,
      nullish: (n) => `Cannot set properties of ${n} (setting '${m.name}')`,
    };
  }
  return {
    brand: `Cannot read private member ${m.name} from an object whose class did not declare it`,
    nullish: (n) => `Cannot read properties of ${n} (reading '${m.name}')`,
  };
}

/** `v` (dyn or jsval) as an instance of `slot` (the declaring class, or the
 * subclass tsc narrowed the receiver to): `%privguard.<n>(v)`, which throws
 * Node's TypeError unless `v` holds `m`'s brand. A subclass slot the value
 * is no instance of stops by name at the class exit (SEMANTICS.md S115's
 * class amendment). */
export function privateGuard(L: Lowerer, v: IrExpr, m: PrivateMember, use: PrivateUse, slot: IrType & { kind: "object" }, blame: ts.Node, loc: SrcLoc): IrExpr {
  const js: IrExpr = v.type.kind === "jsval" ? v : { kind: "jsMarshal", value: v, type: JSVAL, loc };
  return { kind: "call", callee: guardHelper(L, m, use, slot, blame, loc), args: [js], type: slot, loc };
}

function guardHelper(L: Lowerer, m: PrivateMember, use: PrivateUse, slot: IrType & { kind: "object" }, blame: ts.Node, loc: SrcLoc): string {
  const { brand, nullish } = messages(m, use);
  const key = `privguard:${m.info.def.name}:${slot.className}:${brand}`;
  const hit = L.jsinHelpers.get(key);
  if (hit) return hit;
  const x = (): IrExpr => ({ kind: "varRef", localId: "x.0", type: JSVAL, loc });
  const xDyn = (): IrExpr => ({ kind: "dynFromJsval", value: x(), type: DYN, loc });
  const test = dynInstanceOfProgramClass(L, x(), m.info, loc);
  const exit: IrExpr | null = userErrorClass(L, slot)
    ? { kind: "call", callee: userErrorExitHelper(L, slot, loc), args: [x()], type: slot, loc }
    : viewableClass(L, slot) !== null ? classUnview(L, x(), slot, loc) : null;
  if (test === null || exit === null) {
    L.unsupported("SC1090", blame, `'${m.name}' on a dynamic value of the class '${L.fmt(slot)}' (its instances never cross into dynamic code as themselves)`);
  }
  const name = `%privguard.${L.jsinHelpers.size}`;
  L.jsinHelpers.set(key, name);
  const throwType = (text: string): IrStmt => ({
    kind: "throw",
    value: { kind: "libCall", fn: "error.new", args: [{ kind: "strLit", value: text, type: STRING, loc }], type: { kind: "object", className: "%TypeError" }, loc },
    loc,
  });
  const nullishThrow = (n: "null" | "undefined"): IrStmt => ({
    kind: "if",
    cond: { kind: "dynTest", test: n, value: xDyn(), type: BOOL, loc },
    then: [throwType(nullish(n))],
    else_: null,
    loc,
  });
  const body: IrStmt[] = [
    {
      kind: "if",
      cond: { kind: "unary", op: "!", operand: test, type: BOOL, loc } as IrExpr,
      then: [nullishThrow("undefined"), nullishThrow("null"), throwType(brand)],
      else_: null,
      loc,
    },
    { kind: "return", value: exit, loc },
  ];
  L.liftedFns.push({ name, params: [{ localId: "x.0", name: "x", type: JSVAL }], returnType: slot, locals: [{ id: "x.0", name: "x", type: JSVAL, mutable: false }], body, loc });
  return name;
}
