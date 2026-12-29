/* Can the program reach Object.prototype to give it a key, which every object
 * then has (GH #1168, SEMANTICS.md S162)? A keyed read that answers undefined
 * because its record has no key asks (fieldless-key.ts).
 *
 * Every way there starts at a mention of `Object` or of the global object. What
 * a mention is, its type says, not its name: `g.Object` through `const g =
 * globalThis` or a parameter, `window`, `global`. A mention counts unless its
 * use is one of the few that lead nowhere (`Object.keys`, `globalThis.name`,
 * a comparison), so nothing has to be followed: `const g = globalThis` counts
 * itself. The ways that start elsewhere (Object.getPrototypeOf, `__proto__`,
 * `constructor`, code in a string) are refused or stop by name on their own. */
import * as ts from "../../ts7/adapter.js";

/** The members a program may call through Object.prototype without a way to
 * add to it (`Object.prototype.hasOwnProperty.call(o, k)`; `valueOf` answers
 * the prototype itself). */
const PLAIN_MEMBERS: ReadonlySet<string> = new Set([
  "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toString", "toLocaleString",
]);
const COMPARES: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.InstanceOfKeyword,
]);
/** Members of the global object that lead on to it, to `Object` or to a
 * prototype: they count where a cast has taken their type away. */
const LEADS_ON: ReadonlySet<string> = new Set([
  "Object", "globalThis", "global", "window", "self", "top", "parent", "frames", "constructor", "__proto__",
]);

const reaches = new WeakMap<ts.Program, boolean>();

export function reachesObjectPrototype(program: ts.Program): boolean {
  const known = reaches.get(program);
  if (known !== undefined) return known;
  const checker = program.getTypeChecker();
  let found = false;
  for (const sf of program.getSourceFiles()) {
    if (found) break;
    if (sf.isDeclarationFile) continue;
    ts.walkPreorder(sf, (n) => {
      if (ts.isTypeNode(n) && !ts.isExpressionWithTypeArguments(n)) return "skip";
      if (ts.isInterfaceDeclaration(n)) return "skip";
      if (!ts.isIdentifier(n) && n.kind !== ts.SyntaxKind.ThisKeyword) return undefined;
      const is = builtinOf(checker, n);
      if (is === null || harmless(n, is)) return undefined;
      found = true;
      return "stop";
    });
  }
  reaches.set(program, found);
  return found;
}

type Builtin = "Object" | "globalThis";

/** Which of the two a name's value is, by its type. */
function builtinOf(checker: ts.TypeChecker, id: ts.Node): Builtin | null {
  const parts = (t: ts.Type): readonly ts.Type[] =>
    t.isIntersectionType() || t.isUnionType() ? t.getTypes().flatMap(parts) : [t];
  for (const t of parts(checker.getTypeAtLocation(id))) {
    const name = t.getSymbol()?.name;
    if (name === "ObjectConstructor") return "Object";
    if (name === "globalThis") return "globalThis";
  }
  // One the checker has no type for.
  return ts.isIdentifier(id) && id.text === "Object" && !isMemberName(id) && checker.getSymbolAtLocation(id) === undefined ? "Object" : null;
}

const isMemberName = (id: ts.Identifier): boolean => {
  const p = id.parent;
  return (ts.isPropertyAccessExpression(p) && p.name === id)
    || ((ts.isEnumMember(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isPropertySignature(p)) && p.name === id);
};

/** Does this mention leave Object.prototype alone? */
function harmless(id: ts.Node, is: Builtin): boolean {
  let at: ts.Node = id;
  if (ts.isPropertyAccessExpression(at.parent) && at.parent.name === at) at = at.parent; // `g.Object` is what is used
  let cast = false;
  for (;;) {
    const p: ts.Node = at.parent;
    if (is === "globalThis" && ts.isAsExpression(p)) cast = true;
    else if (!ts.isParenthesizedExpression(p) && !ts.isNonNullExpression(p)) break;
    at = p;
  }
  const p = at.parent;
  if (ts.isPropertyAccessExpression(p) && p.expression === at) {
    const name = p.name.text;
    // (A member that is one of the two has the type, and is a mention itself.)
    if (is === "globalThis") return cast ? !LEADS_ON.has(name) : name !== "constructor" && name !== "__proto__";
    if (name !== "prototype") return true; // `Object.keys`
    return ts.isPropertyAccessExpression(p.parent) && p.parent.expression === p && PLAIN_MEMBERS.has(p.parent.name.text);
  }
  if (ts.isBinaryExpression(p)) return COMPARES.has(p.operatorToken.kind);
  if (ts.isTypeOfExpression(p)) return true;
  return is === "Object" && ts.isCallExpression(p) && p.expression === at;
}
