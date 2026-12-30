/* Where a typed array, tuple or record is read from, and how long a test of
 * that place holds (GH #1199): a local, or a field, record field or array
 * element reached from one.
 *
 * A place *lasts* where a value once there stays there, whatever runs in
 * between: a local that is never assigned again, and a field of what such a
 * local holds that the whole program only ever writes a value to (across.ts
 * `kept`). Any other place holds a value through a loop only where nothing
 * in the loop can change what is read on the way (`stillLoop`). */
import { goesOn, type IrFunction, type IrType, type Missing } from "../../../ir/nodes.js";
import { JUDGED_ACROSS, type ModuleProof } from "./across.js";

export type Node = Record<string, unknown> & { kind: string };

export interface Place {
  /** The same for each read of the place. */
  key: string;
  /** The locals and globals read on the way. */
  roots: readonly string[];
  /** What is read on the way, from the first: each may be missing. */
  through: readonly Node[];
  value: Node;
  lasts: boolean;
}

/** The read of a field declared without a value (`b!: T`), out of its slot
 * `T | undefined`: a missing one is a missing T, and it never throws. */
const isDeferredRead = (n: Node): boolean => n.kind === "call" && (n["callee"] as string).startsWith("%deferred.read.");

export const each = (n: unknown, f: (node: Node) => void): void => {
  if (n === null || typeof n !== "object") return;
  if (Array.isArray(n)) return n.forEach((x) => each(x, f));
  if (typeof (n as Node).kind === "string") f(n as Node);
  for (const key of Object.keys(n)) if (key !== "type" && key !== "loc") each((n as Node)[key], f);
};

const kindOf = (n: Node): string | undefined => (n["type"] as IrType | undefined)?.kind;

/** The accesses of a record by a key. */
const KEYED: ReadonlySet<string> = new Set(["recordKeyGet", "recordKeySet"]);
/** The operand an access tests itself (`checked`). */
export const testedSlot = (n: Node): string => (KEYED.has(n.kind) ? "obj" : n.kind === "bytesSet" ? "arr" : "receiver");

/** The value a missing-value test looks at, which is there wherever the
 * program goes on after it: `present` around it, or an element access of a
 * typed array, or one of a record by a key, that lists it (`checked`). Of the
 * tests around a record, only one the lowering carried counts (`only`). A
 * `present` that puts something in a missing value's place goes on without
 * one, so it is no such test. */
export function testedValue(n: Node): Node | null {
  let value: Node | undefined;
  if (n.kind === "present") {
    if (goesOn(n["why"] as Missing)) return null;
    value = n["value"] as Node;
    if (n["only"] !== undefined) return value;
  } else if (n["checked"] === undefined) return null;
  else if (KEYED.has(n.kind)) return n["obj"] as Node;
  else if (n.kind === "bytesSet") value = n["arr"] as Node;
  else if (n.kind === "bytesIntrinsic" && n["method"] === "get") value = n["receiver"] as Node;
  return value !== undefined && JUDGED_ACROSS.has(kindOf(value) as IrType["kind"]) ? value : null;
}

/** Does a read of the local throw before its declaration has run? */
export const mayBeUnset = (fn: IrFunction, id: string): boolean => fn.locals.some((l) => l.id === id && l.tdz === true);

/** The place `e` reads, or null where it does anything else. */
export function placeOf(e: Node, fn: IrFunction, proof: ModuleProof): Place | null {
  if (e.kind === "varRef") {
    const id = e["localId"] as string;
    if (mayBeUnset(fn, id)) return null;
    return { key: id, roots: [id], through: [], value: e, lasts: proof.once(fn, id) };
  }
  if (isDeferredRead(e)) {
    const slot = placeOf((e["args"] as Node[])[0]!, fn, proof);
    return slot === null ? null : { ...slot, key: `${slot.key}\0?`, value: e, lasts: false };
  }
  const field = e.kind === "fieldGet" || (e.kind === "recordGet" && e["spreadCopy"] !== true && e["single"] !== true);
  if (!field && !(e.kind === "arrayGet" && proof.missReads)) return null;
  const from = (field ? e["obj"] : e["arr"]) as Node;
  if (kindOf(from) !== (e.kind === "fieldGet" ? "object" : e.kind === "recordGet" ? "record" : "array")) return null;
  const base = placeOf(from, fn, proof);
  if (base === null) return null;
  const through = [...base.through, from];
  if (field) {
    const lasts = from.kind === "varRef" && base.lasts && proof.kept(e);
    return { key: `${base.key}\0.${String(e["className"] ?? e["shapeId"])}\0${e["field"] as string}`, roots: base.roots, through, value: e, lasts };
  }
  const index = e["index"] as Node;
  if (index.kind === "numLit") return { key: `${base.key}\0[${String(index["value"])}`, roots: base.roots, through, value: e, lasts: false };
  if (index.kind !== "varRef") return null;
  const at = placeOf(index, fn, proof);
  return at === null ? null : { key: `${base.key}\0[@${at.key}`, roots: [...base.roots, ...at.roots], through, value: e, lasts: false };
}

/** The place's value, with everything it is read through known to be there. */
export function readKnown(e: Node): Node {
  if (isDeferredRead(e)) return { ...e, args: [readKnown((e["args"] as Node[])[0]!)] };
  const base = e.kind === "arrayGet" ? "arr" : e.kind === "varRef" ? null : "obj";
  return base === null ? e : { ...e, [base]: { ...readKnown(e[base] as Node), known: true } };
}

/** What changes no field, element or global but by what it names itself. */
const STILL: ReadonlySet<string> = new Set([
  "varDecl", "assign", "assignExpr", "incDec", "exprStmt", "if", "while", "doWhile", "for", "switch", "block", "break", "continue", "return",
  "numLit", "boolLit", "strLit", "unitLit", "slotUndef", "varRef", "bin", "unary", "toBool", "logical", "ternary", "seqExpr", "nullish",
  "strConcat", "strEq", "strCmp", "isUndef", "present", "fieldGet", "recordGet", "arrayGet", "bytesSet",
]);
const STILL_BYTES = /^(get|length|byteLength|byteOffset|dv[GS]et.*)$/;
/** The kinds no place is read through. */
const SCALAR: ReadonlySet<string | undefined> = new Set(["f64", "bool", "string"]);

/** What a `for...of` steps through without running code of the program's. */
const LISTS: ReadonlySet<string | undefined> = new Set(["array", "bytes", "string"]);

/** The locals and globals the loop may write, where that and typed arrays'
 * elements are all it can change of what a place is read through; else null.
 * (Any node but a read that names a local counts as writing it.) */
export function stillLoop(loop: Node): ReadonlySet<string> | null {
  const written = new Set<string>();
  let still = true;
  each(loop, (n) => {
    if (!still || n.kind === "varRef") return;
    if (n.kind === "fieldSet" || n.kind === "recordSet" || n.kind === "arraySet") still = SCALAR.has(kindOf(n["value"] as Node));
    else if (n.kind === "forOf") still = LISTS.has(kindOf(n["iterable"] as Node));
    else if (n.kind === "fieldIncDec") still = n["fieldDyn"] !== true;
    else if (n.kind === "bytesIntrinsic") still = STILL_BYTES.test(n["method"] as string);
    else if (n.kind === "arrIntrinsic" || n.kind === "strIntrinsic") still = n["method"] === "length" || n["method"] === "charCodeAt";
    else if (n.kind === "libCall") still = (n["fn"] as string).startsWith("math.");
    else still = STILL.has(n.kind) || isDeferredRead(n);
    for (const [key, v] of Object.entries(n)) if (key !== "kind" && typeof v === "string") written.add(v);
  });
  return still ? written : null;
}
