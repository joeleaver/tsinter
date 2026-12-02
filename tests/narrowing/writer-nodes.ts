/* Writers taken from the syntax tree (docs/design/narrowing-after-calls.md §7.3): for every node kind that can run code,
 * code that contains it and runs the writer `put()` because of it. Every other kind is listed with the reason it runs
 * nothing of its own. A kind of the parser's tables that is in neither list fails tests/harness/narrowing.test.ts. */
import { program, type Place, type Program } from "./cross.js";

interface Writer {
  code: string;
  /** declarations before the function (they may call `put` and `put2`) */
  decl?: string;
  /** a statement only a module has: the program is straight-line module code */
  top?: boolean;
}

const VALUE_OF = "const num: any = { valueOf(): number { put(); return 1; } };\n";
const GET = "const box = { get p(): number { put(); return 1; } };\n";
const ITER = "function* its(): Generator<number> { put(); yield 1; }\n";
const DECO = "const deco = (c: any, k: any): void => { put(); };\n";
const OUT = "class Out { v = 1; }\nconst cls = (): typeof Out => { put(); return Out; };\n";

/** Node kind → the writers that run through it. */
export const WRITER_NODES: Readonly<Record<string, readonly Writer[]>> = {
  CallExpression: [{ code: "put();" }, { code: "(put as any)();" }, { code: "put?.();" }, { code: "put.call(null);" }, { code: "[2, 1].sort(() => { put(); return 0; });" }],
  NewExpression: [{ code: "new Cons();", decl: "class Cons { constructor() { put(); } }\n" }, { code: "new Init();", decl: "class Init { f = put2(); }\n" }],
  Constructor: [{ code: "new (class { constructor() { put(); } })();" }],
  TaggedTemplateExpression: [{ code: "tg`z`;", decl: "const tg = (s: TemplateStringsArray): string => { put(); return ''; };\n" }],
  TemplateExpression: [{ code: "void `${ts}`;", decl: "class Ts { toString(): string { put(); return 'q'; } }\nconst ts = new Ts();\n" }],
  TemplateSpan: [{ code: "void `a${num}`;", decl: VALUE_OF.replace("valueOf(): number { put(); return 1; }", "toString(): string { put(); return 'q'; }") }],
  PropertyAccessExpression: [{ code: "void box.p;", decl: GET }, { code: "set.p = 1;", decl: "const set = { set p(v: number) { put(); } };\n" }],
  ElementAccessExpression: [{ code: "void box['p'];", decl: GET }, { code: "void px['q'];", decl: "const px: any = new Proxy({}, { get(): number { put(); return 1; } });\n" }],
  GetAccessor: [{ code: "const g = { get p(): number { put(); return 1; } }; void g.p;" }],
  SetAccessor: [{ code: "const s = { set p(v: number) { put(); } }; s.p = 1;" }],
  MethodDeclaration: [{ code: "({ m(): void { put(); } }).m();" }],
  FunctionExpression: [{ code: "(function (): void { put(); })();" }],
  ArrowFunction: [{ code: "((): void => put())();" }],
  FunctionDeclaration: [{ code: "inner(); function inner(): void { put(); }" }],
  BinaryExpression: [
    { code: "void (num + 1);", decl: VALUE_OF },
    { code: "void (num < 1);", decl: VALUE_OF },
    { code: "void (num == 1);", decl: VALUE_OF },
    { code: "let acc = 0; acc += num;", decl: VALUE_OF },
    { code: "void (({} as any) instanceof (hi as any));", decl: "const hi = { [Symbol.hasInstance](v: unknown): boolean { put(); return true; } };\n" },
    { code: "void ('q' in hasp);", decl: "const hasp: any = new Proxy({}, { has(): boolean { put(); return true; } });\n" },
  ],
  PrefixUnaryExpression: [{ code: "void +num;", decl: VALUE_OF }, { code: "void -num;", decl: VALUE_OF }],
  PostfixUnaryExpression: [{ code: "let n2 = num; n2++;", decl: VALUE_OF }],
  ForOfStatement: [{ code: "for (const _ of its()) break;", decl: ITER }, { code: "for (const _ of ret) break;", decl: "const ret = { [Symbol.iterator]() { return { next(): IteratorResult<number> { return { value: 1, done: false }; }, return(): IteratorResult<number> { put(); return { value: 1, done: true }; } }; } };\n" }],
  ForInStatement: [{ code: "for (const _ in own) break;", decl: "const own: any = new Proxy({ q: 1 }, { ownKeys(t: any): string[] { put(); return ['q']; } });\n" }],
  SpreadElement: [{ code: "void [...its()];", decl: ITER }, { code: "Math.max(...its());", decl: ITER }],
  SpreadAssignment: [{ code: "void { ...box };", decl: GET }],
  ArrayBindingPattern: [{ code: "const [q0] = its(); void q0;", decl: ITER }],
  ObjectBindingPattern: [{ code: "const { p } = box; void p;", decl: GET }],
  BindingElement: [{ code: "const { q1 = put2() }: { q1?: number } = {}; void q1;" }],
  ShorthandPropertyAssignment: [{ code: "let q2: number; ({ q2 = put2() } = {} as { q2?: number }); void q2;" }],
  Parameter: [{ code: "dflt();", decl: "const dflt = (v: number = put2()): number => v;\n" }],
  ComputedPropertyName: [{ code: "void { [key]: 1 };", decl: "const key: any = { toString(): string { put(); return 'q'; } };\n" }],
  YieldExpression: [{ code: "const gen = (function* (): Generator<number, void> { yield 1; put(); })(); gen.next(); gen.next();" }],
  AwaitExpression: [{ code: "await later(); export {};", decl: "const later = async (): Promise<void> => { await null; put(); };\n", top: true }],
  ClassDeclaration: [{ code: "class St { static f = put2(); } void St;" }],
  ClassExpression: [{ code: "void class { static f = put2(); };" }],
  ClassStaticBlockDeclaration: [{ code: "class Sb { static { put(); } } void Sb;" }],
  PropertyDeclaration: [{ code: "void new (class { f = put2(); })();" }],
  HeritageClause: [{ code: "class Hc extends cls() {} void Hc;", decl: OUT }],
  ExpressionWithTypeArguments: [{ code: "void class extends cls() {};", decl: OUT }],
  Decorator: [{ code: "class Dc { @deco m(): void {} } void Dc;", decl: DECO }, { code: "@deco class Dd {} void Dd;", decl: DECO }],
  EnumMember: [{ code: "enum En { V = put2() } void En.V;" }],
  EnumDeclaration: [{ code: "enum Eo { W = put2() } void Eo.W;", top: true }],
  ModuleDeclaration: [{ code: "namespace Ns { put(); }", top: true }],
  ModuleBlock: [{ code: "namespace Nt { export const v = put2(); }", top: true }],
  ExportAssignment: [{ code: "export default put2();", top: true }],
  VariableDeclarationList: [{ code: "{ using res = { [Symbol.dispose](): void { put(); } }; void res; }" }],
  DeleteExpression: [{ code: "delete del.q;", decl: "const del: any = new Proxy({ q: 1 }, { deleteProperty(): boolean { put(); return true; } });\n" }],
  VariableDeclaration: [{ code: "const { length } = { get length(): number { put(); return 1; } }; void length;" }],
};

const STATEMENT = "runs only its children, each a kind of its own";
const VALUE = "hands on or makes a value: converting it, if at all, is the parent's";
const READ = "reads a binding, which has no getter (a globalThis accessor is a property of the host)";
const TYPE = "a type, erased";
const MODULE = "linked before the first statement runs";
const JSX = "the compiler builds no JSX";
const SYNTHETIC = "made by a transformer or a checker, or after a syntax error: no program that compiles has one";

/** Node kinds that run nothing of their own, and why. */
export const HARMLESS_NODES: Readonly<Record<string, string>> = Object.fromEntries(
  (
    [
      [READ, "Identifier PrivateIdentifier QualifiedName KeywordExpression MetaProperty"],
      [STATEMENT, "EmptyStatement IfStatement DoStatement WhileStatement ForStatement BreakStatement ContinueStatement ReturnStatement SwitchStatement CaseBlock CaseClause DefaultClause ThrowStatement TryStatement CatchClause DebuggerStatement LabeledStatement ExpressionStatement Block VariableStatement SemicolonClassElement"],
      [VALUE, "OmittedExpression StringLiteral NumericLiteral BigIntLiteral RegularExpressionLiteral NoSubstitutionTemplateLiteral AsExpression SatisfiesExpression TypeAssertionExpression NonNullExpression ParenthesizedExpression ConditionalExpression ArrayLiteralExpression ObjectLiteralExpression PropertyAssignment TypeOfExpression VoidExpression TemplateHead TemplateMiddle TemplateTail Token"],
      [TYPE, "InterfaceDeclaration TypeAliasDeclaration CallSignature ConstructSignature IndexSignature MethodSignature PropertySignature KeywordTypeNode UnionType IntersectionType ConditionalType TypeOperator InferType ArrayType IndexedAccessType TypeReference LiteralType ThisType TypePredicate TypeQuery MappedType TypeLiteral TupleType NamedTupleMember OptionalType RestType ParenthesizedType FunctionType ConstructorType TemplateLiteralType TemplateLiteralTypeSpan ImportType TypeParameter"],
      [MODULE, "ImportDeclaration ExternalModuleReference NamespaceImport NamedImports NamespaceExportDeclaration NamespaceExport NamedExports ExportSpecifier ImportAttribute ImportAttributes ImportEqualsDeclaration ExportDeclaration ImportClause ImportSpecifier"],
      [JSX, "JsxElement JsxAttributes JsxNamespacedName JsxOpeningElement JsxSelfClosingElement JsxFragment JsxOpeningFragment JsxClosingFragment JsxAttribute JsxSpreadAttribute JsxClosingElement JsxExpression JsxText"],
      [SYNTHETIC, "MissingDeclaration NotEmittedStatement NotEmittedTypeElement SyntheticExpression PartiallyEmittedExpression SyntaxList SyntheticReferenceExpression"],
      ["a syntax error in a module or strict code", "WithStatement"],
    ] as const
  ).flatMap(([why, kinds]) => kinds.split(" ").map((kind) => [kind, why])),
);

const KINDS = ["sub-same", "sub-other", "cls-null", "num-null", "rec-same", "rec-other", "cls-num", "lit"];
const USES = ["com", "eq-null", "copy-T"];

export function writerNodePrograms(): Program[] {
  const out: Program[] = [];
  for (const [node, writers] of Object.entries(WRITER_NODES)) {
    writers.forEach((w, i) => {
      const writer = `node:${node}${writers.length > 1 ? `:${i + 1}` : ""}`;
      const places: Place[] = w.top ? ["top"] : ["local", "this"];
      for (const place of places) {
        for (const kind of KINDS) {
          for (const use of USES) {
            const p = program({ kind, use, place, writer, writerCode: w.code, writerDecl: w.decl ?? "" });
            if (p !== null) out.push(p);
          }
        }
      }
    });
  }
  return out;
}
