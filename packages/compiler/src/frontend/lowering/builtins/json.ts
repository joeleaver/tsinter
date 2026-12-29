/* `JSON.parse`/`JSON.stringify` calls and `JSON` property reads. */
import { accessorJsonValue } from "./accessor-json.js";
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { nodeThrowExpr } from "../lower-errors.js";
import { locOf } from "../../program.js";
import { genericLiteralAsDynamic, markJsonLiteral } from "../exprs/object-literal-generic.js";
import { bindOnce } from "../exprs/operands.js";
import { asDynOperand } from "../exprs/unary.js";
import { mayBeMissing } from "../exprs/present.js";
import { slotUndefOf, undefElse, undefinedAsText } from "../exprs/undef-values.js";
import { BOOL, DYN, IrExpr, JSVAL, STRING, type SrcLoc } from "../../../ir/nodes.js";

/** `JSON.parse(text)` / `JSON.stringify(value)`.
   * - parse → a may-throw `libCall` producing a dyn value (the runtime JSON
   *   dyn); malformed input throws a catchable SyntaxError-shaped string.
   *   The divergence override types the one-argument form `unknown`; the
   *   lib's reviver form typechecks (returning `any`) and is fenced here.
   * - stringify → the type-DIRECTED `jsonStringify` node: the lib
   *   signature honestly says `any`, but lowering requires the argument's
   *   STATIC IR type to be JSON-safe — the backend emits a per-type
   *   serializer, never a dynamic walk, so dyn (and closures/class
   *   instances) are rejected here with a specific message. The
   *   `stringify(v, null, space)` pretty-print form compiles when the
   *   replacer is the literal null (or undefined) and the space is a
   *   LITERAL — Node's rules apply at compile time (numbers clamp to 0–10
   *   spaces, strings truncate to 10 code units) and the resolved indent
   *   rides the node to the backend's re-indenter. Function replacers and
   *   non-literal spaces stay fenced.
   * Null when this isn't a JSON member call. */
  export function lowerJsonMethodCall(L: Lowerer, call: ts.CallExpression,
    access: ts.PropertyAccessExpression,): IrExpr | null {
    if (call.questionDotToken) return null;
    const member = L.stdlibGlobalMember(access, "JSON");
    if (member === null) return null;
    const loc = locOf(call);
    if (member === "parse" && call.arguments.length !== 1) {
      L.noLowering(
        "JSON.parse with a reviver",
        call,
        "parse to `unknown` and validate with a checked cast ('as T') instead",
      );
    }
    if (member === "parse") {
      const text = undefinedAsText(L.lowerExprExpecting(call.arguments[0]!, STRING), loc); // GH #104: ToString (S119)
      return { kind: "libCall", fn: "json.parse", args: [text], type: DYN, loc };
    }
    if (member === "stringify") {
      // `JSON.stringify(value, null, cond ? 2 : 0)` over a dynamic value
      // (paperclip's `--json` result writer): the value, then the space's
      // condition (Node's argument order), then the serializer with the
      // arm's indent.
      const condSpace = stringifyCondSpace(L, call);
      if (condSpace !== null) {
        const v0 = L.lowerExpr(call.arguments[0]!);
        const v = L.sharedDynamic ? asDynOperand(v0) : v0;
        if (v.type.kind === "dyn") {
          return bindOnce(L, v, loc, (read) => {
            const ser = (indent: string): IrExpr =>
              indent !== "" ? Object.assign({ kind: "jsonStringify", value: read, type: STRING, loc } as IrExpr, { indent }) : { kind: "jsonStringify", value: read, type: STRING, loc };
            return {
              kind: "ternary",
              cond: { kind: "logical", op: "||", left: { kind: "dynTest", test: "undefined", value: read, type: BOOL, loc }, right: { kind: "dynTest", test: "function", value: read, type: BOOL, loc }, type: BOOL, loc },
              then: { kind: "seqExpr", stmts: [{ kind: "exprStmt", expr: L.lowerCondition(condSpace.cond), loc }], result: { kind: "slotUndef", type: STRING, loc }, type: STRING, loc },
              else_: { kind: "ternary", cond: L.lowerCondition(condSpace.cond), then: ser(condSpace.whenTrue), else_: ser(condSpace.whenFalse), type: STRING, loc },
              type: STRING,
              loc,
            };
          });
        }
        L.noLowering("JSON.stringify with replacer/space parameters", call, "the conditional space lowers over a dynamic value");
      }
      const indent = stringifySpaceIndent(L, call);
      const argNode = call.arguments[0]!;
      markJsonLiteral(L, argNode);
      const value0 = genericLiteralAsDynamic(L, argNode, L.lowerExpr(argNode));
      // One world (U1a): an island value is the \$dyn value the dyn ROOT
      // arm below serializes — with S119's undefined result for a dropped
      // root (GH #102), where the engine arm answers the text.
      // A record carrying get/set accessors reads into a plain record first
      // (accessor-json.ts).
      const value = accessorJsonValue(L, L.sharedDynamic ? asDynOperand(value0) : value0, loc);
      // An ISLAND value (`JSON.stringify(err)` on a package handle — the
      // island error-inspection idiom): the ENGINE's own JSON.stringify
      // runs, so key order, nesting, toJSON, and getters match Node by
      // construction, and the result converts to a static string through
      // the engine's own ToString — a root the stringify DROPS (undefined,
      // a bare function, a symbol) produces the TEXT "undefined" where
      // Node produces the undefined VALUE, exactly the dyn-root rule
      // (SEMANTICS.md 285: tsc's own lib types the return `string`, so no
      // statically-typed consumer can distinguish them). The compile-time-
      // resolved indent rides as the engine's own space argument.
      if (value.type.kind === "jsval") {
        const json: IrExpr = { kind: "jsOp", op: "globalGet", name: "JSON", args: [], type: JSVAL, loc };
        const args: IrExpr[] = [json, value];
        if (indent !== "") {
          args.push(
            { kind: "jsOp", op: "nullLit", args: [], type: JSVAL, loc },
            { kind: "jsMarshal", value: { kind: "strLit", value: indent, type: STRING, loc }, type: JSVAL, loc },
          );
        }
        const raw: IrExpr = { kind: "jsOp", op: "callMethod", name: "stringify", args, type: JSVAL, loc };
        return { kind: "jsOp", op: "toStr", args: [raw], type: STRING, loc };
      }
      // A dyn ROOT (`JSON.stringify(u)` over unknown / `{}` / `Object` /
      // `object` slots, the JSON.parse round-trip) serializes with the
      // runtime's dyn walker instead of a type-directed serializer — the
      // dyn is JSON-representable by construction (non-JSON values fenced
      // at their conversion INTO the slot). Two edges, both documented:
      // a root the stringify drops (runtime undefined) produces the TEXT
      // "undefined" where Node produces the undefined VALUE (tsc's own lib
      // types the return `string`, so no static consumer can tell), and a
      // runtime handle inside the tree throws (Node would walk its own
      // enumerable props, which the handle does not model).
      // An ArrayBuffer root has no own enumerable properties and no
      // toJSON: Node's "{}", after the argument evaluates.
      if (value.type.kind === "arraybuffer") {
        return {
          kind: "seqExpr",
          stmts: [{ kind: "exprStmt", expr: value, loc }],
          result: { kind: "strLit", value: "{}", type: STRING, loc },
          type: STRING,
          loc,
        };
      }
      // A bigint root: Node's TypeError, after the argument evaluates. A
      // missing one stringifies to undefined (S119).
      if (value.type.kind === "bigint") {
        const refused = (read: IrExpr): IrExpr => ({
          kind: "seqExpr",
          stmts: [{ kind: "exprStmt", expr: read, loc }],
          result: nodeThrowExpr(1, "", "Do not know how to serialize a BigInt", STRING, loc),
          type: STRING,
          loc,
        });
        return mayBeMissing(L, value) ? undefElse(L, value, loc, slotUndefOf(loc), refused) : refused(value);
      }
      // A root union with an undefined arm (`number | undefined`): Node's
      // stringify of undefined is the undefined VALUE, which a string slot
      // holds on the WasmGC lanes (S119); every other arm stringifies as
      // the union without it does (unit N4 of
      // docs/design/narrowing-after-calls.md).
      if (!L.jsonSafe(value.type)) {
        const viaUndef = stringifyUndefinedArmed(L, value, indent, loc);
        if (viaUndef !== null) return viaUndef;
      }
      if (!L.jsonSafe(value.type) && value.type.kind !== "dyn") {
        // An undefined-armed union whose other arms are JSON-safe reaches
        // here only when stringifyUndefinedArmed has no narrowing helper
        // for them (the rest is a unit: `null | undefined`), so the
        // undefined arm is what blocks it and the wording says so. Where
        // another arm is not JSON-safe (`(() => number) | undefined`),
        // narrowing past undefined would not help: the general wording
        // below names the type instead.
        if (L.bareUndefinedArmedUnion(value.type) && L.jsonSafe(L.stripUndefinedArm(value.type))) {
          L.unsupported(
            "SC1090",
            argNode,
            `JSON.stringify of '${L.fmt(value.type)}' values ` +
              `(Node's stringify of bare undefined is not a string at all — ` +
              `narrow with '!== undefined' first, ` +
              `or use an optional record field ('{ a?: string }'), which drops ` +
              `from the output like Node's)`,
          );
        }
        L.unsupported(
          "SC1090",
          argNode,
          `JSON.stringify of '${L.fmt(value.type)}' values ` +
            `(only number, string, boolean, records, arrays, unions of those, and 'unknown' stringify)`,
        );
      }
      // GH #102 (SEMANTICS.md S119): on the WasmGC lanes a string slot
      // holds undefined, so a dyn root the stringify drops (undefined, a
      // function) answers the undefined VALUE, as in Node, not its text.
      if (value.type.kind === "dyn") {
        return bindOnce(L, value, loc, (read) => ({
          kind: "ternary",
          cond: {
            kind: "logical",
            op: "||",
            left: { kind: "dynTest", test: "undefined", value: read, type: BOOL, loc },
            right: { kind: "dynTest", test: "function", value: read, type: BOOL, loc },
            type: BOOL,
            loc,
          },
          then: { kind: "slotUndef", type: STRING, loc },
          else_: indent !== "" ? Object.assign({ kind: "jsonStringify", value: read, type: STRING, loc } as IrExpr, { indent }) : { kind: "jsonStringify", value: read, type: STRING, loc },
          type: STRING,
          loc,
        }));
      }
      // GH #101/#102 (SEMANTICS.md S119): a root holding its slot's
      // undefined stringifies to the undefined VALUE, not "null".
      return undefElse(L, value, loc, slotUndefOf(loc), (read) => {
        const node: IrExpr = { kind: "jsonStringify", value: read, type: STRING, loc };
        if (indent !== "") {
          // The compile-time-resolved indent rides as an extra property (the
          // node shape in ir/nodes.ts is unchanged); the backend re-indents
          // the compact serializer output with Node's gap algorithm.
          (node as { indent?: string }).indent = indent;
        }
        return node;
      });
    }
    return null; // unknown members are tsc errors before lowering
  }

/** The compile-time indent of a `JSON.stringify(v[, replacer[, space]])`
   * call, with Node's space rules applied: a number clamps to 0–10 spaces
   * (ToInteger truncation), a string truncates to its first 10 code units,
   * and null/undefined/0/"" mean compact ("" here). Only literal
   * replacer/space spellings compile — the replacer must be `null` (or
   * `undefined`), the space a numeric/string literal or `null`/`undefined`;
   * everything else keeps the existing fence. */
  /** A `null` replacer and a space `c ? <literal> : <literal>` (each arm a
   * numeric or string literal): the condition and the two arms' indents
   * (Node's space rules), or null. */
  function stringifyCondSpace(L: Lowerer, call: ts.CallExpression): { cond: ts.Expression; whenTrue: string; whenFalse: string } | null {
    if (call.arguments.length !== 3 || call.arguments.some((a) => ts.isSpreadElement(a))) return null;
    const unwrap = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e);
    const replacer = unwrap(call.arguments[1]!);
    if (replacer.kind !== ts.SyntaxKind.NullKeyword) return null;
    const space = unwrap(call.arguments[2]!);
    if (!ts.isConditionalExpression(space)) return null;
    const arm = (e0: ts.Expression): string | null => {
      const e = unwrap(e0);
      if (ts.isNumericLiteral(e)) return " ".repeat(Math.min(10, Math.max(0, Math.trunc(Number(e.text.replace(/_/g, ""))))));
      if (ts.isStringLiteral(e)) return e.text.slice(0, 10);
      return null;
    };
    const t = arm(space.whenTrue);
    const f = arm(space.whenFalse);
    if (t === null || f === null) return null;
    void L;
    return { cond: space.condition, whenTrue: t, whenFalse: f };
  }

  function stringifySpaceIndent(L: Lowerer, call: ts.CallExpression): string {
    const fence = (): never =>
      L.noLowering(
        "JSON.stringify with replacer/space parameters",
        call,
        "the serializer is type-directed — shape the value before stringifying",
      );
    if (call.arguments.length <= 1) return "";
    const unwrap = (e: ts.Expression): ts.Expression =>
      ts.isParenthesizedExpression(e) ? unwrap(e.expression) : e;
    const isUndefined = (e: ts.Expression): boolean =>
      ts.isIdentifier(e) && e.text === "undefined";
    const replacer = unwrap(call.arguments[1]!);
    if (replacer.kind !== ts.SyntaxKind.NullKeyword && !isUndefined(replacer)) fence();
    if (call.arguments.length === 2) return "";
    const space = unwrap(call.arguments[2]!);
    if (space.kind === ts.SyntaxKind.NullKeyword || isUndefined(space)) return "";
    if (ts.isNumericLiteral(space)) {
      const n = Number(space.text.replace(/_/g, ""));
      return " ".repeat(Math.min(10, Math.max(0, Math.trunc(n))));
    }
    // A negative space literal (`-2`) clamps to 0 — compact, like Node.
    if (
      ts.isPrefixUnaryExpression(space) &&
      space.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(unwrap(space.operand))
    ) {
      return "";
    }
    if (ts.isStringLiteral(space) || ts.isNoSubstitutionTemplateLiteral(space)) {
      return space.text.slice(0, 10); // first 10 code units, like Node
    }
    fence();
    throw new Error("unreachable"); // fence() never returns
  }

/** `JSON.parse` / `JSON.stringify` referenced without a call: rejected
   * specifically, like process methods as values. Null for non-JSON
   * receivers (the property chain keeps trying other lowerings). */
  export function lowerJsonProperty(L: Lowerer, expr: ts.PropertyAccessExpression): IrExpr | null {
    const member = L.stdlibGlobalMember(expr, "JSON");
    if (member === null) return null;
    L.unsupported("SC1090", expr, `JSON methods as values (call '${member}' directly)`);
  }

/** `JSON.stringify(u)` for a union `u` with an undefined arm whose other
 * arms are JSON-safe: undefined answers the undefined value (S119's string
 * slot), anything else the stringify of `u` narrowed past that arm. Null
 * when `u` is no such union. */
function stringifyUndefinedArmed(L: Lowerer, value: IrExpr, indent: string, loc: SrcLoc): IrExpr | null {
  if (value.type.kind !== "union") return null;
  const unionId = value.type.unionId;
  const arms = L.unions.get(unionId)?.arms;
  const undefTag = arms?.findIndex((a) => a.kind === "undefinedT") ?? -1;
  if (arms === undefined || undefTag < 0 || arms.length < 2) return null;
  const inner = L.stripUndefinedArm(value.type);
  if (!L.jsonSafe(inner)) return null;
  const helper = inner.kind === "union" ? L.unionRetagHelper(unionId, inner.unionId, loc) : L.narrowedArmHelper(unionId, inner, loc);
  if (helper === null) return null;
  return bindOnce(L, value, loc, (read) => {
    const narrowed: IrExpr = { kind: "call", callee: helper, args: [read], type: inner, loc };
    const json: IrExpr = { kind: "jsonStringify", value: narrowed, type: STRING, loc };
    if (indent !== "") (json as { indent?: string }).indent = indent;
    return {
      kind: "ternary",
      cond: { kind: "unionIsTag", unionId, tag: undefTag, negated: false, value: read, type: BOOL, loc },
      then: { kind: "slotUndef", type: STRING, loc },
      else_: json,
      type: STRING,
      loc,
    };
  });
}
