/* Array hole fences and field-presence tests. */
import type { Lowerer } from "../lowerer.js";
import { BOOL, IrExpr, IrStmt, SrcLoc, UNDEFINED_T, typeKey } from "../../../ir/nodes.js";
import { type IrKeyQuestion, isPlainField } from "../../../ir/copied-keys.js";
import { isUndefExpr } from "./undef-values.js";

/** Unit U (SEMANTICS.md S119): the loud fence of an operation where Node
 * tells a HOLE from undefined (it skips or prints holes) — this tier
 * stores a hole as the element's undefined, so once the program has made
 * a hole (a write past an array's end) and `arr` holds an undefined
 * element, the operation throws a named Error instead of guessing. */
function holeFenceMessage(what: string, undefOnly?: string): string {
  return undefOnly !== undefined
    ? `${what} over an array holding undefined (${undefOnly} — SEMANTICS.md S119)`
    : `${what} over an array that may hold holes (a write past an array's end leaves undefined where Node keeps a hole, and ${what} tells them apart — SEMANTICS.md S119)`;
}

function holeFenceCond(arr: IrExpr, loc: SrcLoc, undefOnly?: string): IrExpr {
  return { kind: "arrHasUndef", arr, ...(undefOnly === undefined ? { holes: true as const } : {}), type: BOOL, loc };
}

export function holeFenceStmt(arr: IrExpr, what: string, loc: SrcLoc, undefOnly?: string): IrStmt {
  return {
    kind: "if",
    cond: holeFenceCond(arr, loc, undefOnly),
    then: [{ kind: "runtimeFence", code: "SC1090", message: holeFenceMessage(what, undefOnly), loc }],
    else_: null,
    loc,
  };
}

/** Unit U: `call` (a call whose first argument is the array receiver)
 * behind the hole fence — the receiver passes through an interned
 * `%undef.fence.<n>(a)` helper that runs the check (holeFenceStmt) and
 * answers `a`, so evaluation order and the call's own shape are kept. */
export function holeFencedCall(L: Lowerer, call: IrExpr, what: string, loc: SrcLoc, undefOnly?: string): IrExpr {
  if (call.kind !== "call" || call.args.length === 0) return call;
  const recv = call.args[0]!;
  if (recv.type.kind !== "array") return call;
  return { ...call, args: [holeFencedArray(L, recv, what, loc, undefOnly), ...call.args.slice(1)] };
}

/** Unit U: the array expression `recv` through the hole fence's
 * pass-through helper (holeFencedCall's receiver step, for the non-call
 * observers: `i in a`, for-in). */
export function holeFencedArray(L: Lowerer, recv: IrExpr, what: string, loc: SrcLoc, undefOnly?: string): IrExpr {
  const arrT = recv.type;
  if (arrT.kind !== "array") return recv;
  const key = `holefence:${typeKey(arrT)}:${what}:${undefOnly ?? ""}`;
  let name = L.retagHelpers.get(key);
  if (!name) {
    name = `%undef.fence.${L.retagHelpers.size}`;
    L.retagHelpers.set(key, name);
    const a: IrExpr = { kind: "varRef", localId: "a.0", type: arrT, loc };
    L.liftedFns.push({
      name,
      params: [{ localId: "a.0", name: "a", type: arrT }],
      returnType: arrT,
      locals: [{ id: "a.0", name: "a", type: arrT, mutable: false }],
      body: [holeFenceStmt(a, what, loc, undefOnly), { kind: "return", value: a, loc }],
      loc,
    });
  }
  return { kind: "call", callee: name, args: [recv], type: arrT, loc };
}

/** Unit U (SEMANTICS.md S119): a primitive receiver read for a MEMBER
 * (`n.toFixed(2)`, `b.toString()`): Node throws a TypeError reading a
 * member of undefined, so a receiver holding its slot's undefined throws
 * that TypeError, with Node's text, instead of answering a NaN's or a
 * stored 2's method. The operand passes through an interned
 * `%undef.recv.<n>(x)` check helper. */
/** Unit U (SEMANTICS.md S119 (i)): is this plain-typed record field an own
 * key? (What lists a record's keys in their order asks plainFieldListed.) A checked dynamic value can fill a required field from a key it
 * lacks, and the slot's undefined cannot tell that from an explicit one;
 * the record does (backend/wasm/assembler/record/lacking.ts). Null where
 * the question does not arise. */
export function plainFieldPresent(read: IrExpr, loc: SrcLoc): IrExpr | null {
  return negated(plainFieldMissing(read, loc), loc);
}

/** The same question the other way round. */
export function plainFieldMissing(read: IrExpr, loc: SrcLoc, fn: IrKeyQuestion = "undef.fieldAbsent"): IrExpr | null {
  return isPlainField(read.type) ? { kind: "libCall", fn, args: [isUndefExpr(read, false, loc)], type: BOOL, loc } : null;
}

const negated = (missing: IrExpr | null, loc: SrcLoc): IrExpr | null =>
  missing === null ? null : { kind: "unary", op: "!", operand: missing, type: BOOL, loc };

/** The same for a list of the record's keys, in the order of its type: a key
 * created out of that order stops by name. */
export const plainFieldListed = (read: IrExpr, loc: SrcLoc): IrExpr | null => negated(plainFieldMissing(read, loc, "undef.fieldUnlisted"), loc);

/** Does a record field read in a spread supply the key? An optional field
 * holding undefined does not, and a plain field answers through the
 * record (S119 (i)). Null where the field is always present. */
export function spreadFieldPresent(L: Lowerer, read: IrExpr & { kind: "recordGet" }, loc: SrcLoc): IrExpr | null {
  const t = read.type;
  if (t.kind === "union") {
    const tag = L.armTag(t.unionId, UNDEFINED_T);
    return tag >= 0 ? { kind: "unionIsTag", unionId: t.unionId, tag, negated: true, value: read, type: BOOL, loc } : null;
  }
  return plainFieldPresent(read, loc);
}
