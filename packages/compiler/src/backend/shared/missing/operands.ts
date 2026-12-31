/* The operands the check acts on: the tables, asked of one node. */
import type { IrExpr, Missing } from "../../../ir/nodes.js";
import { EXPR_RULES, STMT_RULES } from "./node-rules.js";
import { acts, NULL_IS_MISSING, type LateRule, type Rule } from "./rule.js";

type AnyNode = Record<string, unknown> & { kind: string };
type SlotRule = Rule | ((node: unknown, i: number) => Rule);

const TABLE = new Map<string, [slot: string, rule: SlotRule][]>(
  [...Object.entries(EXPR_RULES), ...Object.entries(STMT_RULES)].map(([kind, slots]) => [
    kind,
    (Object.entries(slots) as [string, SlotRule][]).filter(([, rule]) => typeof rule === "function" || acts(rule)),
  ]),
);

export interface Operand {
  slot: string;
  /** The index in a list slot. */
  index: number | null;
  value: IrExpr;
  rule: Exclude<ReturnType<typeof only>, null>;
}

const only = (rule: Rule) => (acts(rule) ? rule : null);

/** Does the check have nothing to do for `value`? A rule for a list asks about
 * its elements too. */
export function isAllThere(value: IrExpr, rule: LateRule | Missing, proven: (e: IrExpr) => boolean): boolean {
  if (rule !== "list" && rule !== "pairs") return proven(value);
  return value.kind === "arrayLit" && value.holes !== true && value.elems.every((e) => isAllThere(e, rule === "pairs" && e.type.kind === "array" ? rule : "mixed", proven));
}

/** The operands of `node` whose rule acts on a missing value, of a kind
 * that can be missing. */
export function actingOperands(node: AnyNode): Operand[] {
  const slots = TABLE.get(node.kind);
  if (slots === undefined || slots.length === 0) return [];
  const out: Operand[] = [];
  for (const [slot, given] of slots) {
    const held = node[slot] as IrExpr | IrExpr[] | null | undefined;
    if (held === null || held === undefined) continue;
    (Array.isArray(held) ? held : [held]).forEach((value, i) => {
      if (NULL_IS_MISSING[value.type.kind] !== true) return;
      const rule = only(typeof given === "function" ? given(node, i) : given);
      if (rule !== null) out.push({ slot, index: Array.isArray(held) ? i : null, value, rule });
    });
  }
  return out;
}
