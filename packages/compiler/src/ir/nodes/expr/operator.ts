/* Operators: arithmetic, update, assignment, logical, string, conditional and
 * optional chaining: the IrExpr members from "bin" to "chainRecv". One family
 * of the IrExpr union (../expr.ts), which is the union of its families, each
 * a contiguous run of the members in their original order. Internal: the ir
 * barrel does not re-export this module, so the family's name is not part of
 * the public `ir` namespace. */
import type { IrType, SrcLoc } from "../types.js";
import type { IrNumBinOp, IrStrCmpOp, IrExpr } from "../expr.js";

export type IrExprOperator =
  /** Numeric operands; comparisons yield bool. `===`/`!==` additionally
   * accept two same-typed arrays: reference identity (pointer compare),
   * matching JS object equality — and two same-typed CLASS VALUES, where
   * the pointer compare IS class identity (one immortal object per
   * class). */
  | { kind: "bin"; op: IrNumBinOp; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** `~` is JS bitwise NOT: ToInt32 the operand, complement, back to f64. */
  | { kind: "unary"; op: "-" | "!" | "~"; operand: IrExpr; type: IrType; loc: SrcLoc }
  /** `x++` / `x--` / `++x` / `--x` in EXPRESSION position over an f64 local
   * or module global: reads the binding, writes the binding ±1, and yields
   * the OLD value (postfix, prefix=false) or the NEW value (prefix=true) —
   * JS-exact for typed-number receivers (no ToNumber coercion can be
   * observed). Statement-position ++/-- keeps its historic `assign`
   * desugar; this node exists for value positions (`arr[i++]`, `{ index:
   * jobIndex++ }`). Type is always f64. */
  | { kind: "incDec"; op: "+" | "-"; prefix: boolean; localId: string; type: IrType; loc: SrcLoc }
  /** `--obj.f` / `obj.f++` in EXPRESSION position over a CLASS field: one
   * receiver evaluation, read-modify-write of the field, yielding the OLD
   * (postfix) or NEW (prefix) value — countdown.js's `if (--this.limit ===
   * 0)`. f64 fields compute in place (JS-exact); fieldDyn marks a
   * CHECKED-DYNAMIC field (a JS implicit-any ctor assignment): the number
   * validates OUT of the box (dynCheck's catchable TypeError on
   * non-numbers — the documented dyn arithmetic stance, never a silent
   * ToNumber), computes, and boxes back into the slot (old box released
   * after the unlink, like fieldSet). Type is always f64. */
  | { kind: "fieldIncDec"; op: "+" | "-"; prefix: boolean; obj: IrExpr; className: string; field: string; fieldDyn: boolean; type: IrType; loc: SrcLoc }
  /** `x = e` in EXPRESSION position over a local or module global: evaluates
   * `value` once, writes the binding, and yields the assigned value — JS
   * evaluation order (`while ((idx = s.indexOf("\n")) !== -1)`). The type is
   * the binding's type (the frontend coerces the RHS into it, exactly like
   * statement-position `assign`). Statement position keeps the `assign`
   * statement; this node exists for value positions. */
  | { kind: "assignExpr"; localId: string; value: IrExpr; type: IrType; loc: SrcLoc }
  /** JS ToBoolean: f64 is false iff 0, -0, or NaN; string is false iff empty.
   * Operand is f64|string (bool needs no conversion) or a UNION — the ARM
   * value's ToBoolean via a per-union interned helper (unit arms false;
   * f64/string/bool arms per-value; ref arms — arrays, records, objects,
   * functions, maps, sets, promises, ... — always true; jsval arms ask the
   * engine). Result is bool. */
  | { kind: "toBool"; operand: IrExpr; type: IrType; loc: SrcLoc }
  /** Distinct from `bin`: short-circuits, and has JS value semantics — the
   * result is the deciding operand itself (`a && b` ≡ `toBool(a) ? b : a`),
   * not a bool. Operands and result share one kind: f64, string, bool, or
   * one UNION type (the deciding test is the union's per-arm ToBoolean; the
   * frontend pre-coerces plain arm operands into the union, so both sides
   * arrive union-typed). */
  | { kind: "logical"; op: "&&" | "||"; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** `undefNaN` (WasmGC lanes only, Unit U — SEMANTICS.md S119 (h)): JS
   * `+` whose string-typed side may hold the slot undefined while the
   * other side is a number/boolean ("left"/"right": that side undefined)
   * or another such string ("both": both undefined) — Node's answer is
   * the NUMBER NaN there, which this string result cannot hold, so the
   * backend ends the program at the pre-rendered fence `message`. `when`:
   * the other operand is a union, and this pure test says it does not
   * hold a string at run time. */
  | { kind: "strConcat"; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc; undefNaN?: { side: "left" | "right" | "both"; message: string; when?: IrExpr } }
  | { kind: "strEq"; negated: boolean; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** String ordering. Ordinary source comparisons omit `utf16` and retain
   * scriptc's documented code-point order; the default Array sort comparator
   * sets it to request ECMAScript's UTF-16 code-unit order. */
  | { kind: "strCmp"; op: IrStrCmpOp; left: IrExpr; right: IrExpr; utf16?: boolean; type: IrType; loc: SrcLoc }
  /** f64|bool → string, JS-exact (Number::toString / "true"/"false").
   * Union operands dispatch through the per-union ToString helper (arms
   * fenced to unit/string/f64/bool by the frontend); a CAUGHT operand is
   * `String(e)` over the exception snapshot (scr_caught_to_string).
   * `hint: "default"` (GH #134, dyn operands only): the `+` operator's
   * conversion — ToPrimitive with the DEFAULT hint (`valueOf` before
   * `toString`), then ToString — where a bare node is `String(u)` /
   * `${u}`, the STRING hint (`toString` first). Backends without the
   * object protocol may ignore it. `hint: "message"` (dyn operands only):
   * the text V8 puts into an error message for the value (`#<Object>`,
   * `[object Array]`), which runs none of the program's code. `stringCall` (dyn and caught operands, GH
   * #600): the conversion is `String(u)` itself, where a symbol answers
   * its descriptive text ("Symbol(desc)") — every other ToString of a
   * symbol is a TypeError. `lateKey` (dyn operands only, objmodel/keys.ts
   * lateKey): the key of the keyed read, write or Object.hasOwn this node is
   * the key operand of, which converts it itself, after its receiver's test
   * and a write's right side. Without it a key converts where it stands, as
   * a literal's computed key does; so does one that is no such operand, so a
   * pass that takes operands into temps takes this node's operand and leaves
   * the node (smb/hoist.ts holdOperand). */
  | { kind: "toString"; operand: IrExpr; hint?: "default" | "message"; stringCall?: true; lateKey?: true; type: IrType; loc: SrcLoc }
  /** Lazily-branched conditional: exactly one arm evaluates. */
  | { kind: "ternary"; cond: IrExpr; then: IrExpr; else_: IrExpr; type: IrType; loc: SrcLoc }
  /** Nullish coalescing `a ?? b` — `logical`'s lazily-branched shape with
   * the left's runtime TAG against its unit arms as the test instead of
   * ToBoolean (JS-exact: ONLY null/undefined take the right side — 0, "",
   * and false do not). `left` is a unit-armed union; `right` evaluates
   * lazily, only when the tag IS a unit arm, and has the node's type.
   * Exactly two result shapes exist (frontend-enforced, validated):
   * pass-through — `type` equals `left.type` and the non-unit left value is
   * the result box itself — and narrowed — the union has ONE non-unit arm,
   * `type` equals it, and the payload is extracted unionNarrow-style (+1
   * for ref kinds) under the checker's proof that the tag matches. Unions
   * with several non-unit arms narrowing to a sub-union are fenced. */
  | { kind: "nullish"; left: IrExpr; right: IrExpr; type: IrType; loc: SrcLoc }
  /** `u || d` where u is a union and the checker types the RESULT as u's
   * single non-unit arm (`value || null`-style picks resolved to a plain
   * default: `marker() || "default"`): evaluate u exactly ONCE, ToBoolean
   * of the ARM value (the per-union truthy helper — unit arms falsy,
   * ""/0/NaN/false falsy, object arms truthy), extract the arm when
   * truthy (+1 for ref kinds — the only truthy values live in that arm),
   * evaluate d lazily otherwise. JS value semantics exactly; `nullish`'s
   * sibling with truthiness in place of the unit-tag test.
   *
   * `retag` widens that to the case where the checker types the result as
   * ANOTHER UNION (`process.env.X || null` is `string | null`; `||
   * 3000` is `string | number`): `type` is then that union and the truthy
   * side hands the whole left box to the named union→union retag helper
   * instead of extracting one arm, so u may have any number of non-unit
   * arms. The helper's stranded-unit-arm throw is unreachable here BY
   * CONSTRUCTION — the truthiness test has already ruled those arms out,
   * which is exactly why the left cannot be coerced eagerly into a target
   * the checker built by DROPPING them. The helper consumes its argument
   * (the ordinary call convention), so the truthy side must not also
   * release the left. */
  /** `falseArm`: the left union's bool arm is proved (syntactically, by the
   * frontend) to hold only `false`, so it is falsy like a unit arm and the
   * node's type is the one other arm. */
  | { kind: "orDefault"; left: IrExpr; right: IrExpr; retag?: string; falseArm?: true; type: IrType; loc: SrcLoc }
  /** Optional chaining `a?.b` / `a?.m(...)` / `f?.()` / `a?.[i]` — the
   * `nullish` test inverted: `receiver` is a unit-armed union with a
   * non-unit arm, evaluated exactly once; when its runtime tag is a
   * unit arm the result is the interned undefined arm of `type` (JS-exact:
   * a null receiver still yields undefined) and `body` never evaluates —
   * argument side effects included. Otherwise the narrowed receiver binds
   * to `id` — the one non-unit arm's payload, or the union itself when it
   * has several (read via chainRecv inside `body`, +1 per read for ref kinds)
   * and `body` produces the result: `type` when non-void (an
   * undefined-armed union; the frontend pre-wraps the member value into
   * it), or nothing (`type` void — the `cb?.()` statement form, where the
   * checker's `void | undefined` maps to void). */
  | { kind: "optChain"; id: string; receiver: IrExpr; body: IrExpr; type: IrType; loc: SrcLoc }
  /** The narrowed receiver inside an enclosing optChain's `body`, by the
   * chain's `id` — typed as the union's single non-unit arm; each read is
   * +1 for ref kinds (a borrowed bind temp backs it). Valid nowhere else
   * (validated against the active-chain stack). */
  | { kind: "chainRecv"; id: string; type: IrType; loc: SrcLoc };
