/* Round L's checks (void-gave.ts, SEMANTICS.md S083): writes and reads the
 * register at the nodes void-gave.ts marked.
 *
 * It runs after every pass that judges the lowered program, so a program
 * that builds with void mode off builds with the checks: they add a bool
 * global, bool and operand variables, helpers and named stops, and no
 * record, copy, dynamic form or comparison. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, type IrExpr, type IrFunction, type IrStmt, type IrType, isUnitType, JSVAL, type SrcLoc, typeKey, UNDEFINED_T, VOID } from "../../../ir/nodes.js";
import { iceDiag } from "../../../diagnostics/registry/process.js";
import { pureReemittable } from "../exprs/operands.js";
import { unitEffects } from "../unit-values.js";
import { givenType } from "./given-value.js";
import { defineHelper } from "./helper-fn.js";
import { whenArm } from "./settle.js";
import { checksGave, readGave, setGave } from "./void-gave.js";
import { done, isReturns, taskOf, tasksLeft } from "./void-marks.js";
import { NOT_UNDEFINED } from "./void-narrow.js";
import { GIVEN } from "./void-results.js";

type CallE = IrExpr & { kind: "call" | "callValue" | "virtualCall" };

const back = (loc: SrcLoc): IrStmt => ({ kind: "return", value: null, loc });
const voidCall = (callee: string, args: IrExpr[], loc: SrcLoc): IrExpr => ({ kind: "call", callee, args, type: VOID, loc });
const run = (expr: IrExpr): IrStmt => ({ kind: "exprStmt", expr, loc: expr.loc });

/** A void call that clears the register. */
const cleared = (L: Lowerer, loc: SrcLoc): IrExpr =>
  voidCall(defineHelper(L, "void.gaveNothing:", loc, { params: [], ret: VOID }, () => [setGave(false, loc), back(loc)]), [], loc);

/** A void call that notes whether `value`, which a void function returns,
 * is something other than undefined. */
function noted(L: Lowerer, value: IrExpr): IrExpr {
  const { type, loc } = value;
  const callee = defineHelper(L, `void.gave:${typeKey(type)}`, loc, { params: [type], ret: VOID }, (_, held) => {
    const nothing = (): IrStmt[] => [setGave(false, loc), back(loc)];
    const when = (cond: IrExpr): IrStmt => ({ kind: "if", cond, then: nothing(), else_: null, loc });
    const none = (v: IrExpr): IrStmt[] => {
      if (v.type.kind === "undefinedT") return nothing();
      if (v.type.kind === "dyn") return [when({ kind: "dynTest", test: "undefined", value: v, type: BOOL, loc })];
      if (v.type.kind === "jsval") return none({ kind: "dynFromJsval", value: v, type: { kind: "dyn" }, loc });
      return [];
    };
    const tests = type.kind === "union" ? L.unions.get(type.unionId)!.arms.flatMap((arm) => whenArm(L, held!, arm, none)) : none(held!);
    // A plain slot may hold its undefined (SEMANTICS.md S119).
    const slot = type.kind === "dyn" || type.kind === "jsval" || type.kind === "caught" ? [] : [when({ kind: "isUndef", operand: held!, type: BOOL, loc })];
    return [...slot, ...tests, setGave(true, loc), back(loc)];
  });
  return voidCall(callee, [value], loc);
}

/** The check, a void call, after a used void call: a stop by name where it
 * gave something, and with `adopted` nothing a promise adopts. */
function check(L: Lowerer, adopted: boolean, loc: SrcLoc): IrExpr {
  const beside = adopted && L.globalsList.some((g) => g.id === GIVEN);
  const callee = defineHelper(L, `void.${beside ? "notAdopted" : "notUndefined"}:`, loc, { params: [], ret: VOID }, () => {
    const stop: IrStmt = { kind: "runtimeFence", code: "SC1090", message: NOT_UNDEFINED, loc };
    const then = beside ? whenArm(L, { kind: "varRef", localId: GIVEN, type: givenType(L), loc }, UNDEFINED_T, () => [stop]) : [stop];
    return [{ kind: "if", cond: readGave(loc), then, else_: null, loc }, back(loc)];
  });
  return voidCall(callee, [], loc);
}

/** What evaluates to the same wherever it is written. */
const FIXED: ReadonlySet<string> = new Set(["numLit", "strLit", "boolLit", "unitLit", "slotUndef", "closure", "selfRef", "chainRecv"]);

class Checks {
  private readonly seen = new Set<object>();
  private count = 0;

  constructor(private readonly L: Lowerer, private readonly fn: IrFunction) {}

  run(): void {
    this.visit(this.fn.body);
  }

  private bind(init: IrExpr, out: IrStmt[]): IrExpr {
    const id = `%gave${this.count++}`;
    this.fn.locals.push({ id, name: id, type: init.type, mutable: true });
    out.push({ kind: "varDecl", localId: id, init, loc: init.loc });
    return { kind: "varRef", localId: id, type: init.type, loc: init.loc };
  }

  /** The call `e` with its operands, in order, and then the register's
   * clearing in `out`: nothing but the callee writes it after that. (A
   * function the runtime made, a promise's `resolve`, writes nothing.) */
  private ready(e: CallE, out: IrStmt[]): CallE {
    const operands = e.kind === "callValue" ? [e.callee, ...e.args] : e.args;
    const fixed = (x: IrExpr): boolean => FIXED.has(x.kind) || x.type.kind === "caught";
    const still = operands.every((x) => fixed(x) || pureReemittable(x));
    const operand = (x: IrExpr): IrExpr => {
      if (still || fixed(x)) return x;
      if (x.type.kind === "void") {
        out.push(run(x));
        return cleared(this.L, x.loc);
      }
      if (isUnitType(x.type)) {
        out.push(...unitEffects(x, x.loc));
        return { kind: "unitLit", unit: x.type.kind === "nullT" ? "null" : "undefined", type: x.type, loc: x.loc };
      }
      return this.bind(x, out);
    };
    const ready = e.kind === "callValue" ? { ...e, callee: operand(e.callee), args: e.args.map(operand) } : { ...e, args: e.args.map(operand) };
    out.push(setGave(false, e.loc));
    return ready;
  }

  private expr(e: IrExpr): IrExpr {
    const task = taskOf(e);
    if (task === undefined) return e;
    done(this.L, e);
    const { loc } = e;
    const stmts: IrStmt[] = [];
    const seq = (result: IrExpr): IrExpr => ({ kind: "seqExpr", stmts, result, type: result.type, loc });
    switch (task) {
      case "pass":
        return seq(this.ready(e as CallE, stmts));
      case "value":
      case "adopted":
        stmts.push(run(this.ready(e as CallE, stmts)));
        return seq(check(this.L, task === "adopted", loc));
      case "nothing":
        stmts.push(run(e));
        return seq(cleared(this.L, loc));
      case "receiver": {
        const chain = e as IrExpr & { kind: "optChain" };
        const receiver = this.bind(chain.receiver, stmts);
        stmts.push(setGave(false, loc));
        return { ...chain, receiver: seq(receiver) };
      }
      case "result": {
        const value = (e as IrExpr & { kind: "seqExpr" }).result;
        if (isUnitType(value.type) || value.type.kind === "caught") {
          stmts.push(setGave(value.type.kind !== "undefinedT", loc));
          return seq(value);
        }
        const held = this.bind(value, stmts);
        stmts.push(run(noted(this.L, held)));
        return seq(held);
      }
      case "returns":
        return e;
    }
  }

  /** The statements a "returns" statement `s` becomes. */
  private returns(s: IrStmt & { kind: "exprStmt" }): IrStmt[] {
    const { expr, loc } = s;
    done(this.L, s);
    if (expr.type.kind === "void") return [s];
    if (isUnitType(expr.type) || expr.type.kind === "caught") return [...(isUnitType(expr.type) ? unitEffects(expr, loc) : [run(expr)]), setGave(expr.type.kind !== "undefinedT", loc)];
    return [run(noted(this.L, expr))];
  }

  private visit(node: unknown): void {
    if (node === null || typeof node !== "object" || this.seen.has(node)) return;
    this.seen.add(node);
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const n: unknown = node[i];
        this.visit(n);
        if (typeof n !== "object" || n === null || !("kind" in n)) continue;
        if ("type" in n) node[i] = this.expr(n as IrExpr);
        else if (taskOf(n) === "returns") {
          const quiet = isReturns(n);
          const ends = quiet || (node[i + 1] as IrStmt | undefined)?.kind === "return";
          const s = n as IrStmt & { kind: "exprStmt" };
          const out = [...this.returns(s), ...(ends ? [] : [back(s.loc)])];
          node.splice(i, 1, ...out);
          i += out.length - 1;
        }
      }
      return;
    }
    const r = node as Record<string, unknown>;
    for (const key of Object.keys(r)) {
      if (key === "type" || key === "loc") continue;
      const child = r[key];
      this.visit(child);
      if (typeof child === "object" && child !== null && !Array.isArray(child) && "kind" in child && "type" in child) r[key] = this.expr(child as IrExpr);
    }
  }
}

/** Applies the pass to `functions`, the whole program; the helpers it lifts
 * land in `L.liftedFns`. `dynamicGiven` names the function the backend calls
 * with what a dynamic function returned; answers its name, which then notes
 * that for this register too. */
export function gaveChecksPass(L: Lowerer, functions: readonly IrFunction[], dynamicGiven: string | null): string | null {
  if (!checksGave(L)) return dynamicGiven;
  for (const fn of functions) new Checks(L, fn).run();
  const { loc } = functions[0]!;
  if (tasksLeft(L)) L.pushDiag(iceDiag("a void call's check lost its place in the lowered program (thenables/void-gave-checks.ts)", loc));
  if (!L.sharedDynamic) return dynamicGiven;
  const known = functions.find((fn) => fn.name === dynamicGiven);
  if (known === undefined) {
    return defineHelper(L, "void.dynamicGave:", loc, { params: [JSVAL], ret: VOID }, (_, v) => [run(noted(L, v!)), back(loc)]);
  }
  const { localId, type } = known.params[0] as { localId: string; type: IrType };
  known.body.splice(-1, 0, run(noted(L, { kind: "varRef", localId, type, loc })));
  return known.name;
}
