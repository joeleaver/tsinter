import a0 from "./defs/a.json" with { type: "json" };
import a1 from "./defs/b.json" with { type: "json" };
import type { AppDef } from "./types.ts";
export const DEFS = [a0, a1] as AppDef[];
