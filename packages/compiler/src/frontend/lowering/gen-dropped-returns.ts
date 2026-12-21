/* GH #677: a generator whose return channel carries no value (VOID) can
 * still `return v` — `Generator<number>` is Generator<number, any, any>,
 * whose defaulted TReturn has no channel representation beside a concrete
 * yield channel (genChannels), and a `return anyValue` passes tsc under a
 * void TReturn. The value is CARRIED per object, not per type:
 *
 * - The body parks it on its own generator object as it returns (the
 *   `return` statement's `park`, written by the backend into the
 *   generator's `retPark` slot, which a VOID channel never uses for
 *   anything else): the value itself when the result record's value type
 *   has an arm for it (`return 7` beside number yields) or it is dynamic,
 *   else the "self" mark. Every other `return` of that body clears the
 *   slot, so the last `return` that ran decides — a `finally`'s `return;`
 *   overrides, as in Node.
 * - for-of, spread, `yield*` and the dynamic walks never look at the
 *   slot: they drop a done result's value, as Node's do.
 * - A `.next()`, `.return()` or `.throw()` the program wrote answers a
 *   resume that finishes the generator with the parked value
 *   (genResume `dropRead`): a typed value as it is, a dynamic one checked
 *   into the value type (S009's checked boundary, SC1100 when it does not
 *   fit), and the "self" mark stops by name (SC1071) — the one value
 *   with no representation in the record.
 *
 * A generator value only flows into a slot of its own IR type (there is no
 * generator coercion), so a resume on a type none of whose bodies parks
 * can never see a parked value: finishDroppedReturns drops its
 * `dropRead`, and such programs pay nothing. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { type IrExpr, type IrFunction, type IrStmt, type IrType, type SrcLoc, typeEquals, typeKey, DYN, VOID } from "../../ir/nodes.js";
import { genResultRecord } from "../types/generators.js";

type GenType = IrType & { kind: "generator" };
type ReturnStmt = IrStmt & { kind: "return" };

/** Does `return e` in a generator body return a value its VOID return
 * channel cannot carry? (A value undefined by type is what the done
 * result holds anyway.) */
export function dropsGeneratorReturnValue(L: Lowerer, stmt: ts.ReturnStatement & { expression: ts.Expression }): boolean {
  if (!L.ctx.generator || L.ctx.returnType.kind !== "void") return false;
  const UNDEFINED_BY_TYPE = ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never;
  return (L.typeOf(stmt.expression).flags & UNDEFINED_BY_TYPE) === 0;
}

/** The value type of the result record of a generator with these
 * channels and a VOID return channel. */
export function droppedValueType(L: Lowerer, yieldT: IrType): IrType {
  const rec = genResultRecord(yieldT, VOID, L.shapes, L.unions);
  if (!rec) throw new Error("lowerer bug: a mapped generator without a result record");
  return L.shapes.get(rec.shapeId)!.fields.find((f) => f.name === "value")!.type;
}

/** Does a value of type `t` have an arm of the record's value union? */
function carries(L: Lowerer, valueT: IrType, t: IrType): boolean {
  if (t.kind === "dyn") return true;
  if (valueT.kind !== "union") return false;
  const arms = L.unions.get(valueT.unionId)?.arms ?? [];
  const has = (a: IrType): boolean => arms.some((b) => typeEquals(a, b));
  if (t.kind === "union") return (L.unions.get(t.unionId)?.arms ?? []).every(has);
  return has(t);
}

/** The statements that evaluate a returned value nobody reads, for its
 * effects only: a unit literal (`null`, `undefined`, `void 0`) has none and
 * no representation outside a unionWrap, so it lowers to nothing. Shared by
 * a void-returning `return e` (lowerReturnStmt) and a parking one below. */
export function droppedValueEffect(e: IrExpr, loc: SrcLoc): IrStmt[] {
  return e.kind === "unitLit" ? [] : [{ kind: "exprStmt", expr: e, gives: true, loc }];
}

/** `return e` whose value a VOID channel drops (dropsGeneratorReturnValue):
 * evaluate e once and park it (see the header). */
export function lowerDroppingReturn(L: Lowerer, expr: ts.Expression, loc: SrcLoc): IrStmt {
  const lowered = L.lowerExpr(expr);
  // An 'any' value held as an engine value parks as the dyn it wraps to.
  const e: IrExpr = lowered.type.kind === "jsval" ? { kind: "dynFromJsval", value: lowered, type: DYN, loc } : lowered;
  const valueT = droppedValueType(L, L.ctx.generator!.yieldT);
  if (e.type.kind !== "void" && carries(L, valueT, e.type)) {
    const tmp = L.declareHiddenLocal("%genret", e.type);
    const read: IrExpr = { kind: "varRef", localId: tmp.id, type: e.type, loc };
    return { kind: "block", body: [{ kind: "varDecl", localId: tmp.id, init: e, loc }, { kind: "return", value: null, park: read, loc }], loc };
  }
  return { kind: "block", body: [...droppedValueEffect(e, loc), { kind: "return", value: null, park: "self", loc }], loc };
}

/** genResume's `dropRead` for a written resume of `genT` (null when its
 * return channel carries values itself). */
export function dropReadOf(genT: GenType, valueT: IrType, mode: string, loc: SrcLoc): NonNullable<(IrExpr & { kind: "genResume" })["dropRead"]> | null {
  if (genT.retT.kind !== "void") return null;
  return {
    valueT,
    fence: {
      kind: "runtimeFence",
      code: "SC1071",
      message:
        `reading the result of '.${mode}()' on a generator whose body returned a value its type cannot carry ` +
        `(Generator<T> defaults TReturn to any: declare it, as in Generator<T, R>, or yield the value)`,
      loc,
    },
  };
}

/** The key of a generator type whose return channel is VOID. */
const channelKey = (yieldT: IrType, nextT: IrType): string => `${typeKey(yieldT)}|${typeKey(nextT)}`;

/** Once the whole program is lowered (`functions` is every function the
 * build emits): in each body that parks, every other `return` clears the
 * slot and the body ends in one; every `dropRead` on a generator type no
 * body parks for is dropped. */
export function finishDroppedReturns(functions: readonly IrFunction[]): void {
  const parking = new Set<string>();
  const resumes: { key: string; node: IrExpr & { kind: "genResume" } }[] = [];
  for (const f of functions) {
    const returns: ReturnStmt[] = [];
    walk(f.body, (n) => {
      if (n.kind === "return") returns.push(n as ReturnStmt);
      else if (n.kind === "genResume" && (n as IrExpr & { kind: "genResume" }).dropRead !== undefined) {
        const node = n as IrExpr & { kind: "genResume" };
        const genT = node.gen.type as GenType;
        resumes.push({ key: channelKey(genT.yieldT, genT.nextT), node });
      }
    });
    if (!f.generator || f.returnType.kind !== "void" || !returns.some((r) => r.park !== undefined)) continue;
    parking.add(channelKey(f.generator.yieldT, f.generator.nextT));
    for (const r of returns) if (r.park === undefined) r.park = null;
    if (f.body.at(-1)?.kind !== "return") f.body.push({ kind: "return", value: null, park: null, loc: f.loc });
  }
  for (const { key, node } of resumes) if (!parking.has(key)) delete node.dropRead;
}

/** Every IR node under `root` with a kind (functions are separate
 * IrFunctions: no body nests another's). */
function walk(root: unknown, visit: (n: { kind: string }) => void): void {
  const seen = new Set<object>();
  const go = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      n.forEach(go);
      return;
    }
    const r = n as { kind?: unknown; [k: string]: unknown };
    if (typeof r.kind === "string") visit(r as { kind: string });
    for (const [k, v] of Object.entries(r)) if (k !== "type" && k !== "loc") go(v);
  };
  go(root);
}
