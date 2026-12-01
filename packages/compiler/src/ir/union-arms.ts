import { isUnitType, type IrType } from "./nodes.js";

/** Can arm `tag`'s box be another arm's too? Arm structs compare by layout,
 * so a class (or record) arm's cast may take a sibling with the same
 * fields: only the tag tells them apart. Scalars and strings cannot. The
 * frontend asks the same question to know which narrowings are checked by
 * tag (lowering/lower-unnarrowed.ts). */
export function armStructAmbiguous(arms: readonly IrType[], tag: number): boolean {
  const own = arms[tag]!;
  const scalar = (t: IrType): boolean => isUnitType(t) || t.kind === "f64" || t.kind === "bool" || t.kind === "string" || t.kind === "bigint";
  if (scalar(own)) return false;
  return arms.some((t, i) => i !== tag && !scalar(t));
}
