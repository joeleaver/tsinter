/* The CJS lexer port's name-adding shapes beyond `exports.NAME =`: the
 * `module.exports = { ... }` table scan (merve's tryParseLiteralExports,
 * left to right, stopping at the first prop it cannot shape) and the
 * `Object.defineProperty(exports, 'name', {...})` descriptor shapes,
 * with the getter-body reader the Babel copy loop shares. The port's
 * design notes are in lex.ts. */
import ts from "typescript5";
import {
  isIdentStartChar,
  identRunEnd,
  sourceSpellsIdentifier,
  isIdentTokenNode,
  identPrefixOf,
  leadingRequireOf,
  isExportsIdent,
  isModuleExports,
  nextMeaningfulChar,
} from "./tokens.js";

/** The `module.exports = { ... }` table scan — merve's tryParseLiteralExports
 * over the AST. Adds detected names to `out`, appends reexports (spread /
 * value requires) to `reexports`, stops at the first unshapeable prop. */
export function scanTableLiteral(obj: ts.ObjectLiteralExpression, sf: ts.SourceFile, out: Set<string>, reexports: string[]): void {
  const text = sf.text;
  for (const prop of obj.properties) {
    if (ts.isGetAccessor(prop)) {
      // `get name() {...}` — merve's explicit early termination... unless
      // the accessor's NAME is not a plain identifier, where the lexer
      // already added the word "get" as a shorthand key before the odd
      // token stops it (`get [k]() {}` exports "get").
      if (!ts.isIdentifier(prop.name) || !sourceSpellsIdentifier(prop.name, sf)) out.add("get");
      return;
    }
    if (ts.isSetAccessor(prop)) {
      // The word `set` lexes as a shorthand key, then the accessor name
      // stops the scan — Node really does export "set" (value undefined).
      out.add("set");
      return;
    }
    if (ts.isMethodDeclaration(prop)) {
      // `name() {}` adds the name, then `(` stops the scan. The modifier /
      // asterisk spellings shift which token the lexer takes as the key:
      // `async name()` exports "async", `*name()` exports nothing. A
      // unicode escape mid-name adds only the byte prefix before it (the
      // key adds BEFORE the separator check fails — see the key path).
      if (prop.asteriskToken !== undefined) return;
      const mods = ts.getModifiers(prop) ?? [];
      if (mods.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
        out.add("async");
        return;
      }
      if (ts.isIdentifier(prop.name) && sourceSpellsIdentifier(prop.name, sf)) out.add(identPrefixOf(prop.name, sf));
      return;
    }
    if (ts.isShorthandPropertyAssignment(prop)) {
      if (prop.objectAssignmentInitializer !== undefined) return; // `{ a = 1 }` — cover pattern, not a table
      if (!ts.isIdentifier(prop.name) || !sourceSpellsIdentifier(prop.name, sf)) return;
      if (!isIdentTokenNode(prop.name, sf)) {
        // an escape mid-name: the byte prefix adds, then the backslash
        // fails the separator check and stops the scan
        out.add(identPrefixOf(prop.name, sf));
        return;
      }
      out.add(prop.name.text);
      continue; // whitespace before `,` is skipped on the shorthand path
    }
    if (ts.isSpreadAssignment(prop)) {
      const req = leadingRequireOf(prop.expression, sf);
      let consumedEnd: number;
      if (req !== null) {
        reexports.push(req.spec);
        consumedEnd = req.end;
      } else if (sourceSpellsIdentifier(prop.expression, sf)) {
        consumedEnd = identRunEnd(text, prop.expression.getStart(sf));
      } else {
        return; // `...{}` and friends stop the scan
      }
      // The spread path DOES skip whitespace/comments before the `,` check
      // — `...o , a: b` continues where `a: b , c` would stop.
      const ch = nextMeaningfulChar(text, consumedEnd);
      if (ch === ",") continue;
      return; // `...o.p`, `...f()` — the leftover token stops the scan
              // (a `}` here means the spread was last; stopping is the same)
    }
    if (ts.isPropertyAssignment(prop)) {
      const name = prop.name;
      let key: string | null = null;
      if (ts.isIdentifier(name) && sourceSpellsIdentifier(name, sf)) {
        if (!isIdentTokenNode(name, sf)) {
          // merve adds the key BEFORE validating the `:` — an escape
          // mid-name adds the byte prefix, then the backslash stops the
          // scan (probed: the key's prefix exports, nothing after does)
          out.add(identPrefixOf(name, sf));
          return;
        }
        key = name.text;
      } else if (ts.isStringLiteral(name)) {
        key = name.text;
      }
      if (key === null) return; // numeric / computed / template keys stop the scan
      const value = prop.initializer;
      const req = leadingRequireOf(value, sf);
      if (req !== null) {
        // A require VALUE adds the key, records the reexport, and stops
        // the scan UNCONDITIONALLY — probed: `{ a: require('x'), b: v }`
        // exports `a` plus x's names and never `b` (the spread path above
        // genuinely continues past a `,`; the value path does not).
        out.add(key);
        reexports.push(req.spec);
        return;
      }
      const start = value.getStart(sf);
      const ch0 = text[start];
      if (ch0 === undefined || !isIdentStartChar(ch0)) return; // literal values stop WITHOUT adding the key
      const consumedEnd = identRunEnd(text, start);
      out.add(key);
      // NO whitespace skip here — merve requires `,` or `}` as the very
      // next character after the consumed value token. `a: b , c` and
      // `a: b.c, d` both keep `a` and stop.
      const ch = text[consumedEnd];
      if (ch === ",") continue;
      return; // `}` ends the props anyway; anything else stops the scan
    }
    return; // any other prop kind stops the scan
  }
}

/** `Object.defineProperty(exports|module.exports, 'name', {...})` — adds
 * the name for merve's exact descriptor shapes (see the header). */
export function scanDefineProperty(call: ts.CallExpression, sf: ts.SourceFile, out: Set<string>): void {
  const callee = call.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    callee.questionDotToken !== undefined ||
    !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== "Object" ||
    !ts.isIdentifier(callee.name) ||
    callee.name.text !== "defineProperty"
  ) {
    return;
  }
  if (call.arguments.length !== 3) return;
  const [recv, nameArg, desc] = call.arguments as unknown as [ts.Expression, ts.Expression, ts.Expression];
  if (!isExportsIdent(recv) && !isModuleExports(recv)) return;
  if (!ts.isStringLiteral(nameArg)) return;
  if (!ts.isObjectLiteralExpression(desc)) return;
  let i = 0;
  const props = desc.properties;
  const first = props[0];
  if (
    first !== undefined &&
    ts.isPropertyAssignment(first) &&
    ts.isIdentifier(first.name) &&
    first.name.text === "enumerable"
  ) {
    // Only the exact `enumerable: true` prefix is consumed; anything else
    // in the slot fails the whole match.
    if (first.initializer.kind !== ts.SyntaxKind.TrueKeyword) return;
    i = 1;
  }
  const p = props[i];
  if (p === undefined) return;
  if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "value") {
    out.add(nameArg.text); // merve stops right at `value:` — the value and the rest of the descriptor are unchecked
    return;
  }
  // The getter forms: `get() {...}` method, or `get: function [name]() {...}`
  // (never an arrow), body EXACTLY `return IDENT` / IDENT.IDENT / IDENT['s'],
  // and the getter must be the descriptor's LAST property.
  const body = getterBodyOf(p);
  if (body === undefined || i !== props.length - 1) return;
  if (body.statements.length !== 1) return;
  const ret = body.statements[0]!;
  if (!ts.isReturnStatement(ret) || ret.expression === undefined) return;
  const r = ret.expression;
  const returnsIdentish =
    isIdentTokenNode(r, sf) ||
    (ts.isPropertyAccessExpression(r) && r.questionDotToken === undefined && isIdentTokenNode(r.expression, sf) && isIdentTokenNode(r.name, sf)) ||
    (ts.isElementAccessExpression(r) && r.questionDotToken === undefined && isIdentTokenNode(r.expression, sf) && ts.isStringLiteral(r.argumentExpression));
  if (returnsIdentish) out.add(nameArg.text);
}

/** The body of a `get() {...}` method / `get: function [name]() {...}`
 * descriptor prop (merve's two getter spellings — arrows never match). */
export function getterBodyOf(p: ts.ObjectLiteralElementLike): ts.Block | undefined {
  if (
    ts.isMethodDeclaration(p) &&
    ts.isIdentifier(p.name) &&
    p.name.text === "get" &&
    p.asteriskToken === undefined &&
    (ts.getModifiers(p) ?? []).length === 0 &&
    p.parameters.length === 0
  ) {
    return p.body;
  }
  if (
    ts.isPropertyAssignment(p) &&
    ts.isIdentifier(p.name) &&
    p.name.text === "get" &&
    ts.isFunctionExpression(p.initializer) &&
    p.initializer.parameters.length === 0 &&
    p.initializer.asteriskToken === undefined &&
    (ts.getModifiers(p.initializer) ?? []).length === 0
  ) {
    return p.initializer.body;
  }
  return undefined;
}
