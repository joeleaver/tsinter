/* Builtin arguments: option object literals read member by member, Node's
 * ERR_INVALID_ARG_TYPE checks on the tabled builtins' string parameters,
 * and the existsSync probe. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { isJsSourceFile, locOf } from "../../program.js";
import { BuiltinModuleFn } from "../surfaces/module-fns.js";
import { droppableStatic } from "../exprs/operands.js";
import { holdOperands } from "../exprs/operand-hold.js";
import { asDynOperand } from "../exprs/unary.js";
import { isUndefExpr, mayHoldSlotUndef } from "../exprs/undef-values.js";
import { lowerDynObjectLiteral } from "../exprs/dyn-object-literal.js";
import { BOOL, DYN, F64, IrExpr, STRING, SrcLoc } from "../../../ir/nodes.js";
import { carriesTests, runTests, untested, withTestBehind } from "../exprs/carried-tests.js";

/** The literal `{ flag: true/false }` options shape: every property a
 * plain assignment with an identifier name from `allowed` and a boolean
 * LITERAL value (nothing to evaluate, so folding it away preserves JS
 * semantics exactly). Null for anything else — spreads, computed keys,
 * non-literal values, unknown flags. */
/** An options object literal split into literal-boolean flags (`allowed` —
 * these change WHICH lowering fires, so they must be spelled true/false)
 * and expression-valued members (`exprKeys` — number options like
 * maxRetries, lowered by the caller as ordinary expressions). Null when
 * any other member appears. */
export function literalBoolOptions(
  L: Lowerer,
  node: ts.Expression,
  allowed: string[],
  exprKeys: string[] = [],
): { bools: Record<string, boolean>; exprs: Record<string, ts.Expression> } | null {
  void L;
  if (!ts.isObjectLiteralExpression(node)) return null;
  const bools: Record<string, boolean> = {};
  const exprs: Record<string, ts.Expression> = {};
  for (const p of node.properties) {
    if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) return null;
    if (exprKeys.includes(p.name.text)) {
      exprs[p.name.text] = p.initializer;
      continue;
    }
    if (!allowed.includes(p.name.text)) return null;
    if (p.initializer.kind === ts.SyntaxKind.TrueKeyword) bools[p.name.text] = true;
    else if (p.initializer.kind === ts.SyntaxKind.FalseKeyword) bools[p.name.text] = false;
    else return null;
  }
  return { bools, exprs };
}

/** One member of an options object literal: a plain `name: value`
 * assignment, or the shorthand `{ cwd }` — whose value IS the named
 * binding (the identifier lowers like any other read). Null for spreads,
 * computed keys, and accessors, which the callers fence. */
export function optionMember(p: ts.ObjectLiteralElementLike): { name: string; value: ts.Expression } | null {
  if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name)) {
    return { name: p.name.text, value: p.initializer };
  }
  if (ts.isShorthandPropertyAssignment(p)) {
    const shName = p.name as ts.Identifier; // shorthand names are identifiers
    return { name: shName.text, value: shName };
  }
  return null;
}

/** GH #86 review: Node's own name for each string parameter of the tabled
   * builtins, and what it requires there. A value that is not a string
   * (dynamic in a JavaScript source, or a slot holding undefined) throws
   * Node's ERR_INVALID_ARG_TYPE for that parameter instead of failing the
   * tier's own string check. */
  export const FS_PATH_TEXT = "of type string or an instance of Buffer or URL";

  export const FS_DATA_TEXT = "of type string or an instance of Buffer, TypedArray, or DataView";

  export const PATH_PARAMS: Record<string, readonly string[]> = {
    normalize: ["path"], dirname: ["path"], basename: ["path", "suffix"], extname: ["path"], isAbsolute: ["path"], relative: ["from", "to"],
  };

  export const FS_PARAMS: Record<string, readonly string[]> = {
    readFileSync: ["path"], writeFileSync: ["path"], appendFileSync: ["path"], mkdirSync: ["path"], rmSync: ["path"], rmdirSync: ["path"],
    readdirSync: ["path"], statSync: ["path"], lstatSync: ["path"], unlinkSync: ["path"], accessSync: ["path"],
    chmodSync: ["path"], chownSync: ["path"], openSync: ["path"], copyFileSync: ["src", "dest"], mkdtempSync: ["prefix"],
    renameSync: ["oldPath", "newPath"], linkSync: ["existingPath", "newPath"], symlinkSync: ["target", "path"], readlinkSync: ["path"],
  };

  /** The members whose path parameter also takes a file descriptor: a
   * dynamic number there is the fd form, not Node's type error. */
  export const FS_FD_MEMBERS: ReadonlySet<string> = new Set(["readFileSync", "writeFileSync", "appendFileSync"]);

  export const isPathModule = (m: string): boolean => m === "path" || m === "path/posix" || m === "path/win32";

  /** A builtin argument of any type: a JavaScript object literal builds as
   * the dynamic object it is (its contextual string type has no shape). */
  export function lowerArgLoose(L: Lowerer, node: ts.Expression): IrExpr {
    let lit: ts.Expression = node;
    while (ts.isParenthesizedExpression(lit)) lit = lit.expression;
    return ts.isObjectLiteralExpression(lit) && isJsSourceFile(lit.getSourceFile()) ? lowerDynObjectLiteral(L, lit) : L.lowerExpr(node);
  }

  /** One builtin string parameter, checked as `dyn.argStr` says; the plain
   * lowering outside the WasmGC lanes, for a value proved to be a string,
   * and for a value that cannot box. */
  export function checkedStrParam(L: Lowerer, node: ts.Expression, name: string, expected: string, wide: boolean | "fd"): IrExpr {
    const loc = locOf(node);
    const mapped = L.mapTypeOf(L.typeOf(node));
    const raw = mapped?.kind === "string" ? L.lowerExprExpecting(node, STRING) : lowerArgLoose(L, node);
    if (raw.type.kind === "string" && !mayHoldSlotUndef(raw)) return raw;
    // One world (U1a): an island value is the dyn value the check reads.
    const boxed: IrExpr | null = raw.type.kind === "dyn" || (raw.type.kind === "jsval" && L.sharedDynamic)
      ? asDynOperand(raw)
      : raw.type.kind === "string" || L.dynConvertible(raw.type)
        ? { kind: "dynFrom", value: raw, type: DYN, loc }
        : null;
    if (boxed === null) return L.coerceInto(node, raw, STRING);
    return {
      kind: "libCall",
      fn: "dyn.argStr",
      args: [
        boxed,
        { kind: "strLit", value: name, type: STRING, loc },
        { kind: "strLit", value: expected, type: STRING, loc },
        { kind: "numLit", value: wide === "fd" ? 2 : wide ? 1 : 0, type: F64, loc },
      ],
      type: STRING,
      loc,
    };
  }

  /** GH #105: Node validates a builtin's arguments inside the call, after
   * every argument evaluated. `build` makes the call from `args`; where a
   * `dyn.argStr` check would run ahead of a later argument with effects,
   * each argument evaluates first into a hidden local (a checked one as its
   * unchecked value), in order, and the checks then run over those reads. */
  export function deferArgChecks(L: Lowerer, args: IrExpr[], loc: SrcLoc, build: (args: IrExpr[]) => IrExpr): IrExpr {
    const isCheck = (e: IrExpr): e is IrExpr & { kind: "libCall" } => e.kind === "libCall" && e.fn === "dyn.argStr";
    const first = args.findIndex(isCheck);
    const later = args.slice(first + 1);
    if (first >= 0 && later.some(carriesTests) && later.every(droppableStatic)) {
      const check = args[first] as IrExpr & { kind: "libCall" };
      const [value, ...rest] = check.args;
      const held = withTestBehind(L, value!, () => later.flatMap(runTests));
      return build([...args.slice(0, first), { ...check, args: [held, ...rest] }, ...later.map(untested)]);
    }
    if (first < 0 || args.slice(first + 1).every((a) => isCheck(a) ? droppableStatic(a.args[0]!) : droppableStatic(a))) return build(args);
    const { stmts, values } = holdOperands(L, args.map((a) => (isCheck(a) ? a.args[0]! : a)), "%arg", loc);
    const out = args.map((a, i) => (isCheck(a) ? { ...a, args: [values[i]!, ...a.args.slice(1)] } : values[i]!));
    const result = build(out);
    return { kind: "seqExpr", stmts, result, type: result.type, loc };
  }

  /** fs.existsSync on the WasmGC lanes: Node's validation failure is
   * swallowed, so anything that is not a path answers false — a slot
   * holding undefined and a dynamic non-string included. Null where the
   * value is proved a string, or cannot box. */
  export function lowerExistsProbe(L: Lowerer, node: ts.Expression, fn: BuiltinModuleFn, loc: SrcLoc): IrExpr | null {
    const mapped = L.mapTypeOf(L.typeOf(node));
    const raw = mapped?.kind === "string" ? L.lowerExprExpecting(node, STRING) : lowerArgLoose(L, node);
    if (raw.type.kind === "string" && !mayHoldSlotUndef(raw)) return null;
    // One world (U1a): an island value is the dyn value the check reads.
    const boxed: IrExpr | null = raw.type.kind === "dyn" || (raw.type.kind === "jsval" && L.sharedDynamic)
      ? asDynOperand(raw)
      : raw.type.kind === "string" || L.dynConvertible(raw.type)
        ? { kind: "dynFrom", value: raw, type: DYN, loc }
        : null;
    if (boxed === null) return null;
    const tmp = L.declareHiddenLocal("%existsPath", STRING);
    const ref: IrExpr = { kind: "varRef", localId: tmp.id, type: STRING, loc };
    return {
      kind: "seqExpr",
      stmts: [{
        kind: "varDecl",
        localId: tmp.id,
        init: {
          kind: "libCall",
          fn: "dyn.argStr",
          args: [boxed, { kind: "strLit", value: "path", type: STRING, loc }, { kind: "strLit", value: "", type: STRING, loc }, { kind: "numLit", value: 3, type: F64, loc }],
          type: STRING,
          loc,
        },
        loc,
      }],
      result: {
        kind: "ternary",
        cond: isUndefExpr(ref, false, loc),
        then: { kind: "boolLit", value: false, type: BOOL, loc },
        else_: { kind: "libCall", fn: fn.fn, args: [ref], type: BOOL, loc },
        type: BOOL,
        loc,
      },
      type: BOOL,
      loc,
    };
  }
