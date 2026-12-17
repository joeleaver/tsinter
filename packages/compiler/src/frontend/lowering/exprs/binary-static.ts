/* Binary operators over typed operands: loose equality, and the arithmetic,
 * bitwise, strict-equality and ordering operators over two lowered static
 * operands (exprs/binary.ts's lowerBinary dispatches here). */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import {
  BOOL,
  DYN_HANDLE_KINDS,
  F64,
  IrExpr,
  IrStmt,
  IrType,
  STRING,
  SrcLoc,
  typeEquals,
} from "../../../ir/nodes.js";
import { NARROW_FIRST } from "../surfaces/syntax.js";
import { lowerBigBinary } from "../lower-bigint.js";
import { lowerLooseNullCompare } from "./comparisons.js";
import { evaluateArgsFirst, afterArgs } from "./operands.js";
import { ensureConcatString } from "./to-string.js";
import { undefPlusGuard } from "./undef-values.js";
import { lowerUnionEquality } from "./union-equality.js";

// `==` / `!=`: the loose null compare, then same-kind loose equality
// (which IS strict equality); mixed kinds refuse.
export function lowerLooseEquality(
  L: Lowerer,
  expr: ts.BinaryExpression,
  op: ts.SyntaxKind,
  loc: SrcLoc,
): IrExpr {
  const nullTest = lowerLooseNullCompare(L, expr, loc);
  if (nullTest) return nullTest;
  // SAME-KIND loose equality IS strict equality (the spec's ==
  // dispatches to === when both operands share a type): `typeof v ==
  // 'object'`, `n != 0`, `flag == true` all lower exactly. Mixed
  // kinds (where == coerces) keep the fence.
  {
    const negated = op === ts.SyntaxKind.ExclamationEqualsToken;
    const left = L.lowerExpr(expr.left);
    const right = L.lowerExpr(expr.right);
    if (left.type.kind === "string" && right.type.kind === "string") {
      return { kind: "strEq", negated, left, right, type: BOOL, loc };
    }
    // bigint == bigint (by value), bigint == number (mathematical
    // value: 1n == 1, never 1n == 1.5)
    if (left.type.kind === "bigint" || right.type.kind === "bigint") {
      const big = lowerBigBinary(L, expr, left, right);
      if (big) return big;
    }
    if (
      (left.type.kind === "f64" && right.type.kind === "f64") ||
      (left.type.kind === "bool" && right.type.kind === "bool")
    ) {
      return { kind: "bin", op: negated ? "!==" : "===", left, right, type: BOOL, loc };
    }
  }
  L.unsupported("SC1040", expr);
}

// Operators over two typed (static) operands: arithmetic, the bitwise
// six, strict equality and ordering; anything else refuses.
export function lowerStaticBinary(
  L: Lowerer,
  expr: ts.BinaryExpression,
  op: ts.SyntaxKind,
  loc: SrcLoc,
  left: IrExpr,
  right: IrExpr,
): IrExpr {
  const bothNum = left.type.kind === "f64" && right.type.kind === "f64";
  const bothStr = left.type.kind === "string" && right.type.kind === "string";

  switch (op) {
    case ts.SyntaxKind.PlusToken:
      if (bothNum) return { kind: "bin", op: "+", left, right, type: F64, loc };
      if (left.type.kind === "string" || right.type.kind === "string") {
        // GH #117 sweep: both operands evaluate before either converts
        // (`a + String(a.reverse())` joins the reversed array twice).
        const ops = evaluateArgsFirst(L, [left, right], loc);
        return afterArgs(ops.stmts, undefPlusGuard(L, ops.values[0]!, ops.values[1]!, loc, (l, r) => ({
          kind: "strConcat",
          left: ensureConcatString(L, l, expr.left),
          right: ensureConcatString(L, r, expr.right),
          type: STRING, loc,
        })), loc);
      }
      L.unsupported("SC1043", expr);
      break;
    case ts.SyntaxKind.MinusToken:
    case ts.SyntaxKind.AsteriskToken:
    case ts.SyntaxKind.SlashToken:
    case ts.SyntaxKind.PercentToken:
    case ts.SyntaxKind.AsteriskAsteriskToken: {
      if (!bothNum) L.unsupported("SC1043", expr);
      const binOp = op === ts.SyntaxKind.MinusToken ? "-"
        : op === ts.SyntaxKind.AsteriskToken ? "*"
        : op === ts.SyntaxKind.SlashToken ? "/"
        : op === ts.SyntaxKind.PercentToken ? "%" : "**";
      return { kind: "bin", op: binOp, left, right, type: F64, loc };
    }
    // The bitwise six, JS-exact: operands through ToInt32/ToUint32
    // (NaN/±Infinity → 0, truncate, wrap mod 2^32), the operation in
    // 32-bit space (shift counts masked to 5 bits), the result back to
    // f64 — `>>>` as Uint32, the rest as Int32 (runtime scr_bit_*).
    case ts.SyntaxKind.AmpersandToken:
    case ts.SyntaxKind.BarToken:
    case ts.SyntaxKind.CaretToken:
    case ts.SyntaxKind.LessThanLessThanToken:
    case ts.SyntaxKind.GreaterThanGreaterThanToken:
    case ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken: {
      if (!bothNum) L.unsupported("SC1043", expr);
      const bitOp = op === ts.SyntaxKind.AmpersandToken ? "&"
        : op === ts.SyntaxKind.BarToken ? "|"
        : op === ts.SyntaxKind.CaretToken ? "^"
        : op === ts.SyntaxKind.LessThanLessThanToken ? "<<"
        : op === ts.SyntaxKind.GreaterThanGreaterThanToken ? ">>" : ">>>";
      return { kind: "bin", op: bitOp, left, right, type: F64, loc };
    }
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsEqualsToken: {
      const negated = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
      if (bothNum) return { kind: "bin", op: negated ? "!==" : "===", left, right, type: BOOL, loc };
      if (bothStr) return { kind: "strEq", negated, left, right, type: BOOL, loc };
      // bool === bool: a plain value compare (the config-drift checks'
      // `desired.lanMode !== actual.lanMode` shape).
      if (left.type.kind === "bool" && right.type.kind === "bool") {
        return { kind: "bin", op: negated ? "!==" : "===", left, right, type: BOOL, loc };
      }
      // GH #248: two operands that are each statically one unit (a
      // literal, or a JavaScript source's read of a key its record lacks
      // — the unit behind its receiver guard): strict equality is known,
      // after both operands' statements.
      {
        const unitOf = (e: IrExpr): { stmts: IrStmt[]; unit: string } | null =>
          e.kind === "unitLit" ? { stmts: [], unit: e.unit } : e.kind === "seqExpr" && e.result.kind === "unitLit" ? { stmts: e.stmts, unit: e.result.unit } : null;
        const lu = unitOf(left);
        const ru = unitOf(right);
        if (lu !== null && ru !== null && (lu.stmts.length > 0 || ru.stmts.length > 0)) {
          const value: IrExpr = { kind: "boolLit", value: (lu.unit === ru.unit) !== negated, type: BOOL, loc };
          return { kind: "seqExpr", stmts: [...lu.stmts, ...ru.stmts], result: value, type: BOOL, loc };
        }
      }
      const unitTest = L.lowerUnitComparison(left, right, negated, loc);
      if (unitTest) return unitTest;
      if (left.type.kind === "union" || right.type.kind === "union") {
        // JS strict equality of the ARM values, per union tag (a
        // per-union helper): equal tags compare payloads (f64 ==, string
        // bytes, bool ==, ref-arm POINTER identity), different tags are
        // never equal. Two shapes lower so: same union on both sides, and
        // union vs plain arm value (`u === "text"` where the checker
        // didn't narrow) — the plain side wraps into the union, which
        // preserves payload identity. Everything else (different unions,
        // a value that can sit under two arms) goes arm by arm
        // (union-equality.ts), or needs narrowing first.
        const byArms = lowerUnionEquality(L, left, right, negated, loc);
        if (byArms !== null) return byArms;
        const ut = left.type.kind === "union" ? left.type : (right.type as IrType & { kind: "union" });
        const bothUnion = left.type.kind === "union" && right.type.kind === "union";
        const sameUnion = bothUnion && typeEquals(left.type, right.type);
        if ((sameUnion || !bothUnion) && L.eqComparableUnion(ut.unionId)) {
          return {
            kind: "unionEq",
            unionId: ut.unionId,
            negated,
            sameValue: false,
            left: L.coerceInto(expr.left, left, ut),
            right: L.coerceInto(expr.right, right, ut),
            type: BOOL,
            loc,
          };
        }
        L.unsupported(
          "SC1090",
          expr,
          `comparisons of union-typed values (${NARROW_FIRST})`,
        );
      }
      // Arrays, maps, functions, class instances and records compare by
      // reference identity (pointer compare) — JS-exact object equality.
      // Hierarchy-related classes compare after widening the derived side
      // (same pointer either way — prefix layout).
      let idLeft = left;
      let idRight = right;
      if (left.type.kind === "object" && right.type.kind === "object") {
        if (L.isSubclassOf(left.type.className, right.type.className)) {
          idLeft = L.upcastTo(left, right.type.className);
        } else if (L.isSubclassOf(right.type.className, left.type.className)) {
          idRight = L.upcastTo(right, left.type.className);
        }
      }
      // Two function values compare by identity whatever their STATIC
      // signatures (tsc admits the comparison when one side is
      // assignable to the other — a tuple-typed listeners() element
      // against a prefix-declared handler): the pointer answers it.
      if (idLeft.type.kind === "func" && idRight.type.kind === "func") {
        return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
      }
      // Two CLASS values compare by identity whatever their static
      // classes — one immortal object per class, one pointer compare
      // (the function-identity rule verbatim; `X === D` through a
      // base-typed slot answers exactly JS).
      if (idLeft.type.kind === "classval" && idRight.type.kind === "classval") {
        return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
      }
      if (
        (idLeft.type.kind === "array" ||
          idLeft.type.kind === "map" ||
          idLeft.type.kind === "set" ||
          idLeft.type.kind === "object" ||
          idLeft.type.kind === "record" ||
          // Symbols ARE identity: `Symbol('a') === Symbol('a')` is false,
          // a symbol equals exactly itself, and Symbol.for's interned
          // values compare equal across call sites — all one pointer
          // compare, JS's spec without approximation.
          idLeft.type.kind === "symbol" ||
          // Typed arrays / Buffers ARE objects to ===: pointer identity
          // (buf === buf.swap16() — the in-place mutators return this).
          idLeft.type.kind === "bytes" ||
          // ArrayBuffers: the storage array IS the value, so two reads of
          // one view's .buffer compare equal (docs/design/arraybuffer.md).
          idLeft.type.kind === "arraybuffer" ||
          // RegExps are objects to === (see the note below the handle
          // rule): every literal evaluation and every `new RegExp` is a
          // fresh value (board #301's %w.re.fresh), so pointer identity
          // is Node's. The WasmGC lanes only (the legacy lanes keep
          // SC1043).
          (idLeft.type.kind === "regex" && L.regexSharesIntoDynamic()) ||
          idLeft.type.kind === "promise") &&
        typeEquals(idLeft.type, idRight.type)
      ) {
        return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
      }
      // Runtime HANDLES are objects to === too: one handle per socket/
      // request/response, so pointer identity IS JS's object equality
      // (`c.pause() === c` — Node's chaining assertions). */
      if (DYN_HANDLE_KINDS.has(idLeft.type.kind) && typeEquals(idLeft.type, idRight.type)) {
        return { kind: "bin", op: negated ? "!==" : "===", left: idLeft, right: idRight, type: BOOL, loc };
      }
      // REGEX IDENTITY (formerly a tripwire note here): regex-vs-regex
      // `===`/`!==` now compares by pointer in the object rule above.
      // The note's precondition held when it was lifted: a regex LITERAL
      // is no longer one interned immortal per (pattern, flags) — board
      // #301 made every literal EVALUATION a fresh value (%w.re.fresh
      // copies the interned template), and `new RegExp` was never
      // interned — so pointer identity is exactly Node's object
      // identity, with no divergence to register. A RegExp shared into
      // dynamic code keeps that identity there too (its one island box,
      // dyn.ts regexBox).
      L.unsupported("SC1043", expr);
      break;
    }
    case ts.SyntaxKind.LessThanToken:
    case ts.SyntaxKind.LessThanEqualsToken:
    case ts.SyntaxKind.GreaterThanToken:
    case ts.SyntaxKind.GreaterThanEqualsToken: {
      const cmpOp = op === ts.SyntaxKind.LessThanToken ? "<"
        : op === ts.SyntaxKind.LessThanEqualsToken ? "<="
        : op === ts.SyntaxKind.GreaterThanToken ? ">" : ">=";
      if (bothNum) return { kind: "bin", op: cmpOp, left, right, type: BOOL, loc };
      if (bothStr) return { kind: "strCmp", op: cmpOp, left, right, type: BOOL, loc };
      L.unsupported("SC1043", expr);
      break;
    }
    default:
      break;
  }
  L.unsupported("SC1090", expr, `operator '${ts.tokenToString(op) ?? ts.SyntaxKind[op]}'`);
}
