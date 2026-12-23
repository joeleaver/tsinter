/* The util.inspect call site: its options argument, direct function/class
 * names, and lowerInspectCall. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { IrExpr, SrcLoc } from "../../../ir/nodes.js";
import { noteOwnMembers } from "../calls/generic-any-value.js";
import { inspectExpr } from "./render-expr.js";
import { str, num } from "./shared.js";
import { inspectSupport } from "./support.js";

/* ── the callsite: options, direct function/class names ──────────────── */

/** The parsed options literal: the resolved depth (numeric; Infinity for
 * `null`), with every non-default knob fenced by name. */
function parseInspectOptions(L: Lowerer, node: ts.Expression | undefined, recursive: boolean): number {
  if (!node || (ts.isIdentifier(node) && node.text === "undefined")) return 2;
  if (!ts.isObjectLiteralExpression(node)) {
    L.noLowering(
      "util.inspect with a non-literal options argument",
      node,
      "the options must be an object literal ({ depth, colors: false, ... }) so the knobs resolve at compile time",
    );
  }
  let depth = 2;
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) {
      L.noLowering("util.inspect options in this form", prop, "plain `key: literal` entries are the lowered options");
    }
    const key = prop.name.text;
    const value = prop.initializer;
    const numeric = (): number | null => {
      if (ts.isNumericLiteral(value)) return Number(value.text);
      if (ts.isPrefixUnaryExpression(value) && value.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(value.operand)) {
        return -Number(value.operand.text);
      }
      return null;
    };
    if (key === "depth") {
      if (value.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(value) && value.text === "Infinity")) {
        // Unbounded depth is safe over recursive types too: the circular
        // machinery ([Circular *N]) cuts every cycle, so the walk is
        // bounded by the (finite) object graph — exactly Node.
        void recursive;
        depth = Infinity;
      } else if (!(ts.isIdentifier(value) && value.text === "undefined")) {
        const n = numeric();
        if (n === null) {
          L.noLowering("util.inspect with a non-literal depth option", value, "depth must be a numeric literal (or null)");
        }
        depth = n;
      }
    } else if (key === "colors") {
      if (value.kind !== ts.SyntaxKind.FalseKeyword) {
        L.noLowering("util.inspect with colors: true", value, "ANSI styling has no lowering — only colors: false");
      }
    } else if (key === "compact") {
      if (numeric() !== 3) {
        L.noLowering("util.inspect with a non-default compact option", value, "only the default compact: 3 is lowered");
      }
    } else if (key === "breakLength") {
      if (numeric() !== 80) {
        L.noLowering("util.inspect with a non-default breakLength option", value, "only the default breakLength: 80 is lowered");
      }
    } else {
      L.noLowering(
        `util.inspect with the '${key}' option`,
        prop,
        "the lowered options are depth (numeric literal or null), colors: false, compact: 3, and breakLength: 80",
      );
    }
  }
  return depth;
}

/** GH #156: the constructor name Node's inspect header spells for a
 * function literal or declaration — its kind. */
function fnKindWord(fn: ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction): string {
  const async = (ts.getModifiers(fn) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
  const gen = !ts.isArrowFunction(fn) && fn.asteriskToken !== undefined;
  return `${async ? "Async" : ""}${gen ? "Generator" : ""}Function`;
}

/** `util.inspect(fn)` / `util.inspect(Cls)` over a DIRECT identifier
 * naming a declared function or class: the name is compile-time truth,
 * so `[Function: name]` / `[class X extends Y]` bake as literals. Null
 * when the identifier is not such a declaration. */
function directCallableInspect(L: Lowerer, node: ts.Expression, loc: SrcLoc): IrExpr | null {
  if (!ts.isIdentifier(node)) return null;
  const sym = L.resolveValueSymbol(node);
  if (!sym) return null;
  const cls = L.classBySymbol.get(sym) ?? L.builtinErrorInfoOf(sym);
  // A rebindable decorated name is not compile-time truth — the binding
  // holds the decoration result; no literal folds.
  if (cls?.classDecorators?.valueGlobalId !== undefined) return null;
  if (cls) {
    if (cls.builtinError) {
      // Node's Error constructors are native functions, not classes.
      return str(`[Function: ${cls.def.name.replace(/^%/, "")}]`, loc);
    }
    const base = cls.base ? ` extends ${cls.base.def.name.replace(/^%/, "")}` : "";
    return str(`[class ${cls.def.name}${base}]`, loc);
  }
  const decl = L.checker.declarationsOf(sym)[0];
  if (!decl) return null;
  if (ts.isFunctionDeclaration(decl) && decl.name) {
    if (decl.typeParameters !== undefined) noteOwnMembers(L, node);
    return str(`[${fnKindWord(decl)}: ${decl.name.text}]`, loc);
  }
  if (
    ts.isVariableDeclaration(decl) &&
    ts.isIdentifier(decl.name) &&
    decl.initializer &&
    (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
  ) {
    // JS name inference: the binding names the function value — unless
    // the function expression carries its OWN name, which wins.
    if (decl.initializer.typeParameters !== undefined) noteOwnMembers(L, node);
    const own = ts.isFunctionExpression(decl.initializer) ? decl.initializer.name?.text : undefined;
    return str(`[${fnKindWord(decl.initializer)}: ${own ?? decl.name.text}]`, loc);
  }
  return null;
}

/** util.inspect(value[, options]) — the spoke's inspect entry. */
export function lowerInspectCall(L: Lowerer, expr: ts.CallExpression, loc: SrcLoc): IrExpr {
  if (expr.arguments.length < 1 || expr.arguments.length > 2) {
    L.noLowering(
      `util.inspect with ${expr.arguments.length} arguments`,
      expr,
      "the supported forms are inspect(value) and inspect(value, options)",
    );
  }
  const valueNode = expr.arguments[0]!;
  // Inline function/class literals and direct declared names render as
  // their baked forms; other function-typed values fence below.
  const direct = directCallableInspect(L, valueNode, loc);
  if (direct) {
    parseInspectOptions(L, expr.arguments[1], false);
    return direct;
  }
  if (ts.isArrowFunction(valueNode) || ts.isFunctionExpression(valueNode)) {
    parseInspectOptions(L, expr.arguments[1], false);
    const word = fnKindWord(valueNode);
    return str(valueNode.kind === ts.SyntaxKind.FunctionExpression && (valueNode as ts.FunctionExpression).name ? `[${word}: ${(valueNode as ts.FunctionExpression).name!.text}]` : `[${word} (anonymous)]`, loc);
  }
  const value = L.lowerExpr(valueNode);
  if (value.type.kind === "bytes") {
    // One runtime representation serves Buffer AND Uint8Array; their
    // renderings differ (<Buffer aa> vs Uint8Array(1) [ 170 ]), so the
    // TOP-LEVEL argument's checker type picks — and only Buffer lowers.
    // Nested bytes fence in inspectSupport (no checker type survives
    // into shapes).
    const tname = L.checker.typeToString(L.checker.getBaseTypeOfLiteralType(L.typeOf(valueNode)));
    const isBuffer = tname === "Buffer" || tname === "NonSharedBuffer" || tname.startsWith("Buffer<") || tname.startsWith("NonSharedBuffer<");
    if (value.type.elem !== "u8" || !isBuffer) {
      L.noLowering(
        `util.inspect of '${tname}' values`,
        valueNode,
        "Buffer's <Buffer ..> form is the lowered typed-array rendering; other typed arrays fence",
      );
    }
    const bufDepth = parseInspectOptions(L, expr.arguments[1], false);
    void bufDepth; // Buffers render fully at any depth (custom inspect)
    return inspectExpr(L, value.type, value, num(0, loc), num(2, loc), loc);
  }
  const walk = { recursive: false };
  const reason = inspectSupport(L, value.type, new Set(), walk);
  if (reason !== null) {
    L.noLowering(`util.inspect of '${L.fmt(value.type)}' values`, valueNode, reason);
  }
  const depth = parseInspectOptions(L, expr.arguments[1], walk.recursive);
  return inspectExpr(L, value.type, value, num(0, loc), num(depth, loc), loc);
}
