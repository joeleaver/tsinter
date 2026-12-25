/* Library options whose literal TYPE decides the lowering (SEMANTICS.md S162
 * item 8, GH #722) at the fs and readline sites: an encoding typed "utf8",
 * `flag: "wx"`, `withFileTypes: true`, fs/promises open's flags,
 * createInterface's `terminal: false`. Where the program text proves each
 * such argument nothing changes, bytes included. Where it does not, the
 * call evaluates every operand once, in Node's order (CallGuards), and
 * stops by name before the library call unless each guarded one holds a
 * value the site lowers the same way: one spelling of the same encoding,
 * a flag string with the same open(2) disposition, or undefined or null
 * where Node's default is what the site lowers. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import type { IrExpr, IrStmt } from "../../../ir/nodes.js";
import { argGuard, literalArgOf, provenBoolean, type ArgGuard } from "../exprs/literal-arg.js";
import { constantValueOf } from "../exprs/literal-key.js";
import { readLater } from "../exprs/operand-hold.js";
import { OPEN_FLAG_CODES } from "../../../ir/open-flags.js";

/** Every spelling Node reads as UTF-8 at a site (normalizeEncoding:
 * "utf8" or "utf-8" in any letter case; only ASCII letters lowercase to
 * these, so the ASCII case variants are all of them), the exact two first.
 * A write's or readdir's options also take "", undefined and null as the
 * default, UTF-8 (assertEncoding passes a falsy name); a read answers a
 * Buffer for each. */
export function utf8Spellings(emptyIsUtf8: boolean): string[] {
  const variants = (w: string): string[] => [...w].reduce<string[]>(
    (acc, ch) => acc.flatMap((p) => (ch.toUpperCase() === ch ? [p + ch] : [p + ch, p + ch.toUpperCase()])), [""]);
  const all = ["utf8", "utf-8", ...variants("utf8").slice(1), ...variants("utf-8").slice(1)];
  return emptyIsUtf8 ? [...all, ""] : all;
}

/** Does the text prove the encoding `node` names UTF-8? */
export const utf8Proven = (L: Lowerer, node: ts.Expression, emptyIsUtf8: boolean): boolean => {
  const c = constantValueOf(L, node);
  return typeof c === "string" && utf8Spellings(emptyIsUtf8).includes(c);
};

/** Does the text prove `node` holds a value the site lowers as it lowers
 * `accepted`? A boolean by provenBoolean, anything else by constantValueOf
 * (argGuard's own proof). */
export function argProven(L: Lowerer, node: ts.Expression, accepted: readonly (string | number | boolean)[]): boolean {
  const first = accepted[0];
  if (typeof first === "boolean") return provenBoolean(L, node, first);
  const c = constantValueOf(L, node);
  return c !== null && accepted.includes(c);
}

/** An encoding argument the site lowers as UTF-8 (its type is "utf8" or
 * "utf-8"): null where the text spells a UTF-8 name (argGuard's proof over
 * the same set), else evaluated and compared with every spelling Node
 * reads as UTF-8 there (utf8Spellings; undefined and null where "" is).
 * The stop names the type's spelling: "<what> whose value is not 'utf8'". */
export function utf8Guard(L: Lowerer, node: ts.Expression, typed: string, what: string, emptyIsUtf8: boolean): ArgGuard | null {
  return argGuard(L, node, [typed, ...utf8Spellings(emptyIsUtf8).filter((v) => v !== typed)], what, false, emptyIsUtf8);
}

/** Every open(2) flag string Node reads as the one `flag` names
 * (stringToFlags: 'wx' and 'xw' are one disposition), `flag` first; just
 * `flag` where Node knows no such flag. */
export function sameOpenFlags(flag: string): [string, ...string[]] {
  if (!Object.hasOwn(OPEN_FLAG_CODES, flag)) return [flag];
  const code = OPEN_FLAG_CODES[flag];
  return [flag, ...Object.keys(OPEN_FLAG_CODES).filter((k) => k !== flag && OPEN_FLAG_CODES[k] === code)];
}

/** The flags a write lowers as it lowers `flag`: sameOpenFlags, and for
 * "w" the empty string, for which Node takes the default "w" (as it does
 * for undefined and null). */
export const sameWriteFlags = (flag: string): [string, ...string[]] =>
  flag === "w" ? [...sameOpenFlags(flag), ""] : sameOpenFlags(flag);

/** The guards of one call. Inactive (the text proves every guarded
 * argument) it changes nothing: hold answers its operand, take answers
 * null and wrap answers the call. Active, hold evaluates each operand into
 * a hidden local where it sits, unless nothing a later operand does can
 * change it (readLater; a `dyn.argStr` check keeps its place in
 * the call, around the evaluated value, so a TypeError still comes from
 * inside it), take places a guard's evaluation the same way and queues its
 * check, and wrap runs the evaluations, then the checks, then the call, as
 * Node validates the options inside it. */
export class CallGuards {
  private readonly stmts: IrStmt[] = [];
  private readonly checks: IrStmt[] = [];

  constructor(private readonly L: Lowerer, readonly active: boolean) {}

  hold(e: IrExpr): IrExpr {
    if (!this.active) return e;
    if (e.kind === "libCall" && e.fn === "dyn.argStr") return { ...e, args: [this.hold(e.args[0]!), ...e.args.slice(1)] };
    const now = readLater(this.L, e, this.stmts, e.loc);
    if (now !== null) return now;
    const t = this.L.declareHiddenLocal("%arg", e.type);
    this.stmts.push({ kind: "varDecl", localId: t.id, init: e, loc: e.loc });
    return { kind: "varRef", localId: t.id, type: e.type, loc: e.loc };
  }

  /** A guard (argGuard's or utf8Guard's), placed: its value, or null where
   * the argument is proven. */
  take(g: ArgGuard | null): IrExpr | null {
    if (g === null) return null;
    this.stmts.push(...g.bind);
    this.checks.push(...g.check);
    return g.value;
  }

  /** The argument `node`, which the site lowers as `accepted[0]` (and the
   * rest of `accepted` the same; `loose` as argGuard's): guarded unless
   * proven. */
  guard(node: ts.Expression, accepted: Parameters<typeof argGuard>[2], what: string, loose = false): IrExpr | null {
    return this.active ? this.take(argGuard(this.L, node, accepted, what, false, loose)) : null;
  }

  /** An encoding the site lowers as UTF-8 (its type names "utf8" or
   * "utf-8"): guarded unless proven. */
  utf8(node: ts.Expression, what: string, emptyIsUtf8: boolean): IrExpr | null {
    return this.active ? this.take(utf8Guard(this.L, node, String(literalArgOf(this.L, node).value), what, emptyIsUtf8)) : null;
  }

  wrap(call: IrExpr): IrExpr {
    if (this.stmts.length === 0 && this.checks.length === 0) return call;
    return { kind: "seqExpr", stmts: [...this.stmts, ...this.checks], result: call, type: call.type, loc: call.loc };
  }
}
