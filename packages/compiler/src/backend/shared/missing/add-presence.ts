/* The pass that puts the missing-value checks in (GH #1199, SEMANTICS.md
 * S119): every operand whose rule acts on a missing value, and that isn't
 * surely there, is wrapped in `present`; an operation that tests them once
 * all have run lists them (`checked`). It also drops a `present` the
 * lowering made around a value that surely is there, and notes whether a
 * bigint or symbol may be missing at all (`mayMiss`). */
import type { IrExpr, IrFunction, IrModule } from "../../../ir/nodes.js";
import { mayMissOf } from "./may-miss.js";
import { actingOperands } from "./operands.js";
import { proveModule, type ModuleProof } from "./across.js";
import { testOnce } from "./once.js";
import { isLate } from "./rule.js";

type AnyNode = Record<string, unknown> & { kind: string };

/** `mod` with its checks. Shares what doesn't change; a module that needs
 * none, and can hold no missing bigint or symbol, is returned itself. */
export function addPresence(mod: IrModule): IrModule {
  const proof = proveModule(mod);
  const functions = mapSame(mod.functions, (fn) => testOnce(addToFunction(fn, proof), proof));
  const checked = functions === mod.functions ? mod : { ...mod, functions };
  const mayMiss = mayMissOf(checked);
  return mayMiss.bigint || mayMiss.symbol ? { ...checked, mayMiss } : checked;
}

function addToFunction(fn: IrFunction, proof: ModuleProof): IrFunction {
  const proven = proof.of(fn);

  const rewrite = (n: unknown): unknown => {
    if (n === null || typeof n !== "object") return n;
    if (Array.isArray(n)) return mapSame(n, rewrite);
    let node = n as Record<string, unknown>;
    for (const key of Object.keys(node)) {
      if (key === "type" || key === "loc") continue;
      const was = node[key];
      const now = rewrite(was);
      if (!Object.is(now, was)) node = { ...node, [key]: now };
    }
    return typeof node["kind"] === "string" ? check(node as AnyNode) : node;
  };

  const check = (node: AnyNode): unknown => {
    if (node.kind === "present") return proven(node["value"] as IrExpr) ? node["value"] : node;
    const late: number[] = [];
    let out = node;
    for (const { slot, index, value, rule } of actingOperands(node)) {
      if (proven(value)) continue;
      if (isLate(rule)) {
        late.push(index ?? 0);
        continue;
      }
      const present: IrExpr = { kind: "present", value, why: rule, type: value.type, loc: value.loc };
      const held = out[slot];
      out = { ...out, [slot]: Array.isArray(held) ? held.map((x, i) => (i === index ? present : x)) : present };
    }
    return late.length > 0 ? { ...out, checked: late } : out;
  };

  const body = rewrite(fn.body) as IrFunction["body"];
  return body === fn.body ? fn : { ...fn, body };
}

/** `list.map(f)`, or `list` itself where nothing changed. (Object.is, here and
 * above: a constant may be a NaN.) */
function mapSame<T>(list: T[], f: (item: T) => T): T[] {
  let out: T[] | null = null;
  list.forEach((item, i) => {
    const now = f(item);
    if (!Object.is(now, item)) (out ??= [...list])[i] = now;
  });
  return out ?? list;
}
