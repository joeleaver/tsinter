/* `c ? { ...v } : {}` that becomes a map keeps the keys of `v` (GH #1432).
 *
 * The checker types the whole `?:` by the literals' own types, which name no
 * key of an `unknown` spread. So each arm is built as that type, `{}` say, and
 * the record that comes out is copied into the map its slot wants
 * (`%rec.capture`, containers/index-capture.ts). The dynamic object the spread
 * built had all the keys; its exit into `{}` left them behind.
 *
 * This pass moves the copy into the arms. A spread literal then leaves for the
 * map itself, with every key, exactly as it does without the `?:`; any other
 * arm is copied as before. The literal is new and nobody else holds it, so
 * nothing can tell which of the two objects was made.
 *
 * ONLY FOR A MAP THAT HOLDS NO TYPED OBJECT, LIST OR MAP, neither as its values
 * nor in a field it names (`partsShared`). An
 * exit into such a map copies each of those too: `f(v).a === f(v).a` turns
 * false, a write no longer reaches the source, and a source with a cycle
 * overflows. S125 judged the program before that copy was there. So these maps
 * keep only the named keys, as before (GH #1323); an `unknown` value is shared.
 *
 * WHY A PASS, AND WHY AFTER S125 (widthCopyPass). A program that is refused for
 * such a copy has to stay refused, or come to the lift of GH #1323
 * (exprs/slot-map.ts), which compiles it in a later walk: the choices the
 * lowering makes, the trial of GH #870 among them, hang on that refusal
 * (refusal-lifts.ts). Here all of them are made. The pass asks for no type and
 * reports nothing.
 *
 * What it leaves alone (GH #1323): a value that was given a name of its own type
 * first (`const x = c ? { ...v } : {}`), `m ?? { ...v }` with a typed `m`, a map
 * of typed objects, lists or maps, and a slot of a type without an index
 * signature. */
import type { IrExpr, IrFunction, IrType } from "../../ir/nodes.js";
import { partsShared } from "./island-views/freshness.js";
import type { Lowerer } from "./lowerer.js";

type Copy = IrExpr & { kind: "call" };

/** `e` with `value` put for the value it answers. */
type Put = (value: IrExpr) => IrExpr;

const CAPTURE = /^%rec\.capture\.\d+$/;

/** Is `e` a dynamic object that a spread just built? */
function isSpread(e: IrExpr): boolean {
  const built = e.kind === "dynFromJsval" ? e.value : e;
  return built.kind === "jsOp" && built.op === "objSpread";
}

/** The exit of a spread literal into a record type, or into a union with one:
 * an object takes the record's place in it. */
const isSpreadExit = (e: IrExpr): e is IrExpr & { kind: "jsExit" | "dynCheck" } => (e.kind === "jsExit" || e.kind === "dynCheck") && isSpread(e.value);

/** Is a value `e` may answer a spread literal's exit? */
function answersSpread(e: IrExpr): boolean {
  if (e.kind === "ternary") return answersSpread(e.then) || answersSpread(e.else_);
  if (e.kind === "seqExpr") return answersSpread(e.result);
  if (e.kind === "nullish" || e.kind === "orDefault") return unitArms(e.left) === 1 && (answersSpread(e.left) || answersSpread(e.right));
  return isSpreadExit(e);
}

/** How many arms of the `?:` `e` are null or undefined, where each of its arms
 * is a unit, a record put into the union there, or a spread's exit into it; NaN
 * where one is not. */
function unitArms(e: IrExpr): number {
  if (e.kind === "ternary") return unitArms(e.then) + unitArms(e.else_);
  if (isSpreadExit(e)) return 0;
  if (e.kind !== "unionWrap") return NaN;
  return e.value.kind === "unitLit" ? 1 : e.value.type.kind === "record" ? 0 : NaN;
}

/** `copy` of `e`, made in each arm that `e` may answer. */
function intoArms(copy: Copy, e: IrExpr): IrExpr {
  const type: IrType = copy.type;
  const put: Put = (value) => intoArms(copy, value);
  if (!answersSpread(e)) return { ...copy, args: [e] };
  if (e.kind === "ternary") return { ...e, then: put(e.then), else_: put(e.else_), type };
  if (e.kind === "seqExpr") return { ...e, result: put(e.result), type };
  // `(c ? { ...v } : null) ?? d`: a record is there and true, so the one arm
  // that is null answers `d`.
  if (e.kind === "nullish" || e.kind === "orDefault") return withDefault(e.left, put, e.right, type);
  return { ...e, type } as IrExpr;
}

function withDefault(left: IrExpr, put: Put, right: IrExpr, type: IrType): IrExpr {
  if (left.kind === "ternary") return { ...left, then: withDefault(left.then, put, right, type), else_: withDefault(left.else_, put, right, type), type };
  const value = left.kind === "unionWrap" ? left.value : left;
  return put(value.kind === "unitLit" ? right : value);
}

/** Moves the copies into maps over the finished function list. A node reached
 * twice is rewritten once. */
export function spreadArmKeysPass(L: Lowerer, functions: readonly IrFunction[]): void {
  if (![...L.widthHelpers.values()].some((name) => CAPTURE.test(name))) return;
  const done = new Map<object, unknown>();
  const visit = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    const prior = done.get(v);
    if (prior !== undefined) return prior;
    done.set(v, v);
    const node = v as Record<string, unknown>;
    for (const key of Object.keys(node)) if (key !== "type" && key !== "loc") node[key] = visit(node[key]);
    const e = v as IrExpr;
    if (e.kind !== "call" || !CAPTURE.test(e.callee) || !answersSpread(e.args[0]!) || !L.boundaryExitSafe(e.type) || partsShared(L, e.type)) return v;
    const moved = intoArms(e, e.args[0]!);
    done.set(v, moved);
    return moved;
  };
  for (const fn of functions) visit(fn.body);
}
