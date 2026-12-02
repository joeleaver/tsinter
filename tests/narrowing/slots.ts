/* Uses taken from the syntax tree (docs/design/narrowing-after-calls.md §7.2): for every child slot of every node kind
 * that can hold an expression, code that puts the narrowed variable `x` there. A slot of the parser's tables that is in
 * neither list fails tests/harness/narrowing.test.ts. The holes are those of uses.ts. */
import { program, WRITER_KINDS, type Program } from "./cross.js";

/** Slot → the uses that fill it. */
export const SLOT_USES: Readonly<Record<string, readonly string[]>> = {
  "ComputedPropertyName.expression": ["const o = { [x as string]: 1 }; console.log(Object.keys(o).join());"],
  "Decorator.expression": ["@(x as any) class Q {} console.log(typeof Q);"],
  "IfStatement.expression": ["if (x) console.log('t'); else console.log('f');"],
  "DoStatement.expression": ["let i = 0; do { i++; if (i > 1) break; } while (x); console.log(i);"],
  "WhileStatement.expression": ["let i = 0; while (x) { if (i++ > 0) break; } console.log(i);"],
  "ForStatement.initializer": ["let i = 0; for (x; i < 1; i++) console.log('in');"],
  "ForStatement.condition": ["let i = 0; for (; x; ) { if (i++ > 0) break; } console.log(i);"],
  "ForStatement.incrementor": ["let i = 0; for (; i < 2; x) i++; console.log(i);"],
  "ReturnStatement.expression": ["const f = (): TT => { return x; }; console.log(SH(f()));", "const f = () => { return x; }; console.log(SH(f()));"],
  "SwitchStatement.expression": ["switch (x) { case keep: console.log('keep'); break; default: console.log('other'); }"],
  "ThrowStatement.expression": ["try { throw x; } catch (e) { console.log(typeof e); }"],
  "ExpressionStatement.expression": ["x; console.log('ok');"],
  "VariableDeclaration.initializer": ["const c = x; console.log(SH(c));", "var c = x; console.log(SH(c));", "for (let c = x, i = 0; i < 1; i++) console.log(SH(c));", "const c: TT = x; console.log(SH(c));"],
  "Parameter.initializer": ["const f = (v: TT = x): void => console.log(SH(v)); f();"],
  "BindingElement.initializer": ["const { v = x }: { v?: TT } = {}; console.log(SH(v));", "const [v = x]: TT[] = []; console.log(SH(v));"],
  "EnumMember.initializer": ["enum Q { V = x as any } console.log(typeof Q.V);"],
  "PropertyDeclaration.initializer": ["class Q { v: TT = x; } console.log(SH(new Q().v));", "class Q { static v = x; } console.log(SH(Q.v));"],
  "BinaryExpression.left": [
    "console.log(x === keep);", "console.log(x == null);", "console.log((x as any) + '');", "console.log((x || opt) === opt);",
    "console.log((x ?? opt) === opt);", "console.log(x && 1);", "x = keep; console.log(SH(x));",
    "x ??= keep; console.log(SH(x));", "x ||= keep; console.log(SH(x));", "x &&= keep; console.log(SH(x));",
    "console.log(x instanceof Object);", "console.log(x < (9 as any));", "console.log((x, 1));",
  ],
  "BinaryExpression.right": [
    "console.log(keep === x);", "console.log('' + x);", "console.log(SH(opt || x));", "console.log(SH(opt ?? x));",
    "console.log(SH((flag(), x)));", "let c: TT; c = x; console.log(SH(c));", "console.log('n' in (x as object));", "console.log('n' in x);",
  ],
  "PrefixUnaryExpression.operand": ["console.log(!x);", "console.log(+(x as any));", "console.log(-(x as any), ~(x as any));", "++x; console.log(x);"],
  "PostfixUnaryExpression.operand": ["x++; console.log(x);"],
  "YieldExpression.expression": ["const f = { *g(): Generator<TT> { yield x; } }; for (const v of f.g()) console.log(SH(v));"],
  "ArrowFunction.body": ["const f = (): TT => x; console.log(SH(f()));", "const f = () => x; console.log(SH(f()));"],
  "AsExpression.expression": ["console.log(SH(x as TT));", "console.log(typeof (x as unknown));"],
  "SatisfiesExpression.expression": ["console.log(SH(x satisfies TT));"],
  "TypeAssertionExpression.expression": ["console.log(SH(<TT>x));"],
  "ConditionalExpression.condition": ["console.log(x ? 't' : 'f');"],
  "ConditionalExpression.whenTrue": ["const c = flag() ? x : keep; console.log(SH(c));"],
  "ConditionalExpression.whenFalse": ["const c = flag() ? x : x; console.log(SH(c));", "const c = !flag() ? keep : x; console.log(SH(c));"],
  "PropertyAccessExpression.expression": ["console.log(COM);", "console.log(OWN);", "console.log(x?.n);"],
  "ElementAccessExpression.expression": ["console.log((x as any)['n']);", "console.log(x['n']);", "console.log(x[0]);"],
  "ElementAccessExpression.argumentExpression": ["const o: Record<string, number> = { a: 1, pq: 2 }; console.log(o[x as string]);"],
  "CallExpression.expression": ["console.log((x as any)());", "console.log(METH);"],
  "CallExpression.arguments": ["console.log(SH(x));", "console.log(SH(idf(x)));", "console.log(x);", "pushf(list, x); console.log(SH(list[0] as TT));"],
  "NewExpression.expression": ["console.log(typeof new (x as any)());"],
  "NewExpression.arguments": ["console.log(SH(new H(x).v));", "console.log(SH(new G(x).v));"],
  "NonNullExpression.expression": ["console.log(SH(x!));"],
  "SpreadElement.expression": ["console.log([...x]);", "const f = (...v: unknown[]): number => v.length; console.log(f(...x));"],
  "TemplateSpan.expression": ["console.log(`${x}`);"],
  "TaggedTemplateExpression.tag": ["console.log((x as any)`q`);"],
  "ParenthesizedExpression.expression": ["console.log(SH((x)));", "const c = (x); console.log(SH(c));"],
  "ArrayLiteralExpression.elements": ["const l = [x]; console.log(SH(l[0] as TT));", "const l: TT[] = [x, keep]; console.log(SH(l[0] as TT));"],
  "SpreadAssignment.expression": ["console.log({ ...x });"],
  "PropertyAssignment.initializer": ["const o = { v: x }; console.log(SH(o.v));", "const o: { v: TT } = { v: x }; console.log(SH(o.v));"],
  "ShorthandPropertyAssignment.name": ["const o = { x }; console.log(SH(o.x));"],
  "ShorthandPropertyAssignment.objectAssignmentInitializer": ["let v: TT; const q: { v?: TT } = {}; ({ v = x } = q); console.log(SH(v));"],
  "DeleteExpression.expression": ["console.log(delete (x as any).n);", "console.log(delete x);"],
  "TypeOfExpression.expression": ["console.log(typeof x);"],
  "VoidExpression.expression": ["console.log(void x);"],
  "AwaitExpression.expression": ["const f = async (): Promise<void> => { const v = await x; console.log(SH(v)); }; void f();"],
  "ExpressionWithTypeArguments.expression": ["class Q extends (x as any) {} console.log(typeof Q);", "const f = x<number>; console.log(typeof f);"],
  "ExportAssignment.expression": ["export default x;"],
  "ForInStatement.initializer": ["for (x in { q: 1 }) console.log(SH(x));"],
  "ForInStatement.expression": ["for (const k in x as object) console.log(k); console.log('in');"],
  "ForOfStatement.initializer": ["for (x of [keep]) console.log(SH(x));"],
  "ForOfStatement.expression": ["for (const e of x) console.log(e);"],
  "CaseClause.expression": ["switch (keep as unknown) { case x: console.log('same'); break; default: console.log('other'); }"],
  "QualifiedName.left": ["import Q = x.n; console.log(Q);"],
  "TypeQuery.exprName": ["const c = x; const d: typeof x = c; console.log(SH(d));"],
};

const NAME = "a name, not an expression that reads a variable";
const MODULE = "a module specifier or an import or export name, resolved before the program runs";
const TYPE = "part of a type, which nothing evaluates";
const JSX = "the compiler builds .ts, .mts, .cts, .js, .mjs and .cjs files: no JSX";
const SYNTHETIC = "made by a transformer, never by the parser";
const LABEL = "a statement label";
const ERROR = "reported as a syntax error, so no program that compiles has one";

/** Slots no program can fill with a read of a variable, and why. */
export const SLOTS_WITHOUT_USES: Readonly<Record<string, string>> = Object.fromEntries(
  (
    [
      [NAME, "VariableDeclaration.name Parameter.name BindingElement.propertyName BindingElement.name FunctionDeclaration.name ClassDeclaration.name ClassExpression.name InterfaceDeclaration.name TypeAliasDeclaration.name EnumMember.name EnumDeclaration.name GetAccessor.name SetAccessor.name MethodSignature.name MethodDeclaration.name PropertySignature.name PropertyDeclaration.name FunctionExpression.name PropertyAccessExpression.name MetaProperty.name PropertyAssignment.name ModuleDeclaration.name QualifiedName.right"],
      [MODULE, "ImportDeclaration.moduleSpecifier ExternalModuleReference.expression NamespaceImport.name NamespaceExportDeclaration.name NamespaceExport.name ExportSpecifier.propertyName ExportSpecifier.name ImportAttribute.name ImportAttribute.value ImportEqualsDeclaration.name ImportEqualsDeclaration.moduleReference ExportDeclaration.moduleSpecifier ImportClause.name ImportSpecifier.propertyName ImportSpecifier.name"],
      [TYPE, "HeritageClause.types TypeReference.typeName TypePredicate.parameterName NamedTupleMember.name ImportType.qualifier TypeParameter.name TypeParameter.expression"],
      [JSX, "JsxElement.openingElement JsxElement.children JsxNamespacedName.namespace JsxNamespacedName.name JsxOpeningElement.tagName JsxOpeningElement.attributes JsxSelfClosingElement.tagName JsxSelfClosingElement.attributes JsxFragment.openingFragment JsxFragment.children JsxFragment.closingFragment JsxAttribute.name JsxAttribute.initializer JsxSpreadAttribute.expression JsxClosingElement.tagName JsxExpression.expression"],
      [SYNTHETIC, "PartiallyEmittedExpression.expression SyntheticReferenceExpression.expression SyntheticReferenceExpression.thisArg"],
      [LABEL, "BreakStatement.label ContinueStatement.label LabeledStatement.label"],
      [ERROR, "PropertySignature.initializer WithStatement.expression DefaultClause.expression"],
      ["a template, never a variable (its spans are TemplateSpan.expression)", "TaggedTemplateExpression.template"],
    ] as const
  ).flatMap(([why, slots]) => slots.split(" ").map((slot) => [slot, why])),
);

/** Uses that only make sense for a variable spelled `x`: no `this.x` form parses. */
const X_ONLY = new Set(["ShorthandPropertyAssignment.name", "ExportAssignment.expression", "QualifiedName.left", "TypeQuery.exprName"]);

/** Every slot's uses, replaced by a call: some kinds, a local and a member. */
export function slotPrograms(): Program[] {
  const out: Program[] = [];
  for (const [slot, uses] of Object.entries(SLOT_USES)) {
    uses.forEach((code, i) => {
      const use = `slot:${slot}${uses.length > 1 ? `:${i + 1}` : ""}`;
      for (const kind of WRITER_KINDS) {
        for (const place of ["local", "this"] as const) {
          if (place === "this" && X_ONLY.has(slot)) continue;
          const p = program({ kind, use, place, writer: "call", code });
          if (p !== null) out.push(p);
        }
      }
    });
  }
  return out;
}
