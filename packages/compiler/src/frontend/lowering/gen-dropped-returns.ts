/* GH #677: a generator whose return channel carries no value (VOID) can
 * still `return v` — `Generator<number>` is Generator<number, any, any>,
 * whose defaulted TReturn has no representation beside a concrete yield
 * channel (genChannels), and a `return anyValue` passes tsc under a void
 * TReturn. Such a return evaluates v and drops it, marked `dropsValue`
 * (dispatch.ts).
 *
 * Dropping is exact wherever nothing reads the done result's value: for-of,
 * spread, Array.from, a `yield*` statement and a class instance walked from
 * a dynamic value all discard it, as Node does. Only a `.next()`,
 * `.return()` or `.throw()` the program wrote (genResume `written`) hands it
 * to program code, where Node shows v and the dropped value would read as
 * undefined. So once the whole program is lowered, every written resume
 * that could reach a generator with a dropped return stops the build by
 * name. "Could reach" is by generator type: a generator value only flows
 * into a slot of its own IR type (there is no generator coercion), so a
 * resume on a type no dropping body has can never see a dropped value. */
import * as ts from "../ts7/adapter.js";
import type { Lowerer } from "./lowerer.js";
import { unsupportedDiag } from "../../diagnostics/registry/unsupported.js";
import { typeKey, type IrFunction, type IrType, type SrcLoc } from "../../ir/nodes.js";

/** The key of a generator type whose return channel is VOID. */
const channelKey = (yieldT: IrType, nextT: IrType): string => `${typeKey(yieldT)}|${typeKey(nextT)}`;

/** Refuses each program-written resume of a generator type one of whose
 * bodies drops a returned value (see the header). `functions` is every
 * function the build emits. */
export function refuseDroppedReturnReads(L: Lowerer, functions: readonly IrFunction[]): void {
  const dropped = new Map<string, SrcLoc>();
  const resumes: { key: string; mode: string; loc: SrcLoc }[] = [];
  const seen = new Set<object>();
  let owner: IrFunction | null = null;
  const visit = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      n.forEach(visit);
      return;
    }
    const r = n as { kind?: unknown; [k: string]: unknown };
    if (r.kind === "return" && r["dropsValue"] === true && owner?.generator) {
      const key = channelKey(owner.generator.yieldT, owner.generator.nextT);
      if (!dropped.has(key)) dropped.set(key, r["loc"] as SrcLoc);
    } else if (r.kind === "genResume" && r["written"] === true) {
      const genT = (r["gen"] as { type: IrType }).type;
      if (genT.kind === "generator" && genT.retT.kind === "void") {
        resumes.push({ key: channelKey(genT.yieldT, genT.nextT), mode: r["mode"] as string, loc: r["loc"] as SrcLoc });
      }
    }
    for (const [k, v] of Object.entries(r)) if (k !== "type" && k !== "loc") visit(v);
  };
  for (const f of functions) {
    owner = f;
    visit(f.body);
  }
  if (dropped.size === 0) return;
  for (const { key, mode, loc } of resumes) {
    const at = dropped.get(key);
    if (at === undefined) continue;
    L.pushDiag(
      unsupportedDiag(
        "SC1071",
        loc,
        `reading the result of '.${mode}()' on a generator whose body returns a value its type cannot carry ` +
          `(the 'return' at ${where(L, at, loc)}; Generator<T> defaults TReturn to any: declare it, as in Generator<T, R>, or yield the value)`,
      ),
    );
  }
}

/** Where the dropping `return` is: its line, and its file when that is
 * not the resume's. */
function where(L: Lowerer, loc: SrcLoc, from: SrcLoc): string {
  const sf = L.program.getSourceFile(loc.file);
  const file = loc.file === from.file ? "" : `${loc.file} `;
  if (sf === undefined) return loc.file;
  return `${file}line ${ts.getLineAndCharacterOfPosition(sf, loc.start).line + 1}`;
}
