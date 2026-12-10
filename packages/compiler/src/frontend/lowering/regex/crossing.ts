/* Board #301's regex lowering: the fence on a RegExp VALUE crossing into
 * the island, where its lastIndex would not be shared (GH #86). */
import type { Lowerer } from "../lowerer.js";
import { BOOL, F64, IrExpr, IrStmt, REGEX, STRING } from "../../../ir/nodes.js";
import { strLit, num, ref, bin, helperName } from "./ir-helpers.js";

/* ── a regex value crossing into dynamically-typed code ───────────────── */

/** The island boundary rebuilds a static regex as a FRESH engine RegExp
 * from its source and flags (island/marshal-in.ts islandRegexpOf), where Node
 * passes the same object: lastIndex neither crosses nor comes back. That
 * was unobservable while this tier had no lastIndex (board #301 gave it
 * one), so a VALUE crossing (a literal crossing directly is a fresh object
 * either way) ends the program at a named fence (GH #86) when it is global or sticky — the
 * flags whose methods read and write lastIndex on either side — or
 * already holds a lastIndex other than 0. Answers `re` itself otherwise. */
export function regexCrossingChecked(L: Lowerer, re: IrExpr): IrExpr {
  const loc = re.loc;
  const fn = helperName(L, "crossing", (fname) => {
    const R = ref("r.0", REGEX, loc);
    const flags: IrExpr = { kind: "regexIntrinsic", method: "flags", receiver: R, args: [], type: STRING, loc };
    const has = (f: string): IrExpr => ({ kind: "strIntrinsic", method: "includes", receiver: flags, args: [strLit(f, loc)], type: BOOL, loc });
    const li: IrExpr = { kind: "regexIntrinsic", method: "lastIndex", receiver: R, args: [], type: F64, loc };
    const bad = (cond: IrExpr): IrStmt => ({
      kind: "if",
      cond,
      // GH #86: a runtime fence — it ends the program (one helper serves
      // every crossing, so the text names no single line).
      then: [{
        kind: "runtimeFence",
        code: "SC1090",
        message:
          "passing a global or sticky RegExp value, or one whose lastIndex is not 0, into dynamically-typed code is not supported (the engine gets a fresh RegExp, so lastIndex would not be shared); pass a regex literal, or drop the g/y flag [SC1090 at a RegExp value's crossing]",
        loc,
      }],
      else_: null,
      loc,
    });
    return {
      name: fname,
      params: [{ localId: "r.0", name: "r", type: REGEX }],
      returnType: REGEX,
      locals: [{ id: "r.0", name: "r", type: REGEX, mutable: false }],
      body: [bad(has("g")), bad(has("y")), bad(bin("!==", li, num(0, loc), loc)), { kind: "return", value: R, loc }],
      loc,
    };
  });
  return { kind: "call", callee: fn, args: [re], type: REGEX, loc };
}
