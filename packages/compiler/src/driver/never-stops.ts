/* Can no place of a module end the program, or go another way than Node?
 *
 * A module with something put right (frontend/lowering/correct-lowering.ts) has
 * a value where the first had a missing one. The code after it was compiled for
 * both, but only now gets to see that value, or to run at all:
 *
 *   const w = v ?? null; const q = w as number; console.log(!q);
 *
 * Both modules test `w` at the cast. A missing value passes there, `null` ends
 * the program, and Node prints `true`, as the first module did. So it is not
 * enough that the second has no stop the first lacks, by any list of places.
 * What a value can reach, through calls, fields and conditions, is not followed
 * here. The question is asked of the whole module instead: is every node of it
 * of a kind that is Node's own in all it does? A kind nobody looked at is not on
 * the lists, so the answer for it is no.
 *
 * A `try` is on none of them. Without one, what Node throws ends the program,
 * and shows. So a kind may stay whose stop stands for an error of Node's: a call
 * of a missing function, a loop over a missing list, a stack that overflows. It
 * also makes harmless that a call may throw now that could not before, for no
 * handler is there to take what another call left behind (GH #1051).
 *
 * What a printed value looks like shows as well. So printing may stop at a value
 * it does not know: the first module printed "undefined" there, or nothing. */
import { addPresence } from "../backend/shared/missing/add-presence.js";
import type { IrFunction, IrModule, IrType } from "../ir/nodes.js";

type Rec = Record<string, unknown>;
const words = (s: string): ReadonlySet<string> => new Set(s.trim().split(/\s+/));

/** They hand values on, whatever these are. */
const MOVES = words(`varRef varDecl assign assignExpr block if for while doWhile break continue return exprStmt
  ternary logical seqExpr closure call callValue new virtualCall upcast fieldGet recordLit recordGet recordSet
  arrayLit forOf unionWrap unitLit slotUndef isUndef throw mapNew setNew`);
/** They look into their operands, which are none of LOOSE here. */
const WORKS = words(`numLit strLit boolLit unary bin incDec strConcat strEq strCmp toString toBool switch nullish
  unionIsTag unionEq arrayGet fieldSet jsonStringify awaitExpr`);
/** The same, by method or function. */
const CALLS: Readonly<Record<string, ReadonlySet<string>>> = {
  intrinsic: words("console.log console.error promise.resolve"),
  arrIntrinsic: words("push pop length"),
  strIntrinsic: words("length charCodeAt indexOf slice"),
  mapIntrinsic: words("get set has size"),
  setIntrinsic: words("add has size"),
  libCall: words("error.new num.fromString num.parseFloat num.parseInt insp.f64 insp.str"),
};
/** A value put into a dynamic slot. */
const BOXES = words("dynFrom jsMarshal");
const SCALARS = words("f64 bool string undefinedT nullT");
const LOOSE = words("dyn jsval caught bigint symbol");
/** Helpers that print a value, and those that take a union apart by its tag. */
const PRINTS = /^%util\.(insp|inspm|fmtv)\.\d+$/;
const BY_TAG = /^%(union\.(retag|narrow|same)|nullish\.retag|util\.fmt[a-z]+)\.\d+$/;

/** Where a node stands: is its value printed as it is, and which arms do the
 * tests around it leave a variable (its one tag)? */
interface Place {
  readonly shown: boolean;
  readonly tags: ReadonlyMap<string, number>;
}

/** The first node of `module` that may stop, as `<function> <kind>`, or null. */
export function whereItStops(module: IrModule): string | null {
  const mod = addPresence(module);
  const unions = new Map((mod.unions ?? []).map((u) => [u.id, u.arms]));
  for (const fn of mod.functions) {
    const walk = new Walk(unions, fn);
    if (!PRINTS.test(fn.name) && !walk.takes(fn.body, { shown: false, tags: new Map() })) return `${fn.name} ${walk.met}`;
  }
  return null;
}

const typeOf = (n: unknown): IrType | undefined => (n as { type?: IrType } | null | undefined)?.type;

/** Is no operand of `e`, which looks into them, a LOOSE one? */
const isTight = (e: Rec): boolean => Object.values(e).flat().every((x) => !LOOSE.has(typeOf(x)?.kind ?? ""));

class Walk {
  private readonly consts: ReadonlySet<string>;
  private readonly byTag: boolean;
  /** The kind of the last node it did not take. */
  met = "";

  constructor(private readonly unions: ReadonlyMap<string, readonly IrType[]>, fn: IrFunction) {
    this.consts = new Set(fn.locals.filter((l) => !l.mutable).map((l) => l.id));
    this.byTag = BY_TAG.test(fn.name);
  }

  takes(n: unknown, at: Place): boolean {
    if (n === null || typeof n !== "object") return true;
    if (Array.isArray(n)) return n.every((x) => this.takes(x, at));
    const e = n as Rec;
    if (typeof e["kind"] !== "string") return this.parts(e, { ...at, shown: false });
    if (!this.allows(e, e["kind"], at)) {
      this.met = e["kind"];
      return false;
    }
    if (e["kind"] === "ternary" || e["kind"] === "if") {
      const then = this.known(e["cond"] as Rec, true, at);
      return this.takes(e["cond"], { ...at, shown: false }) && this.takes(e["then"], then) && this.takes(e["else_"], this.known(e["cond"] as Rec, false, at));
    }
    const shown = (e["kind"] === "intrinsic" && (e["name"] as string).startsWith("console.")) || (at.shown && (e["kind"] === "strConcat" || e["kind"] === "toString"))
      || (e["kind"] === "call" && at.shown && (e["callee"] as string).startsWith("%util."));
    return this.parts(e, { ...at, shown });
  }

  private parts(e: Rec, at: Place): boolean {
    return Object.entries(e).every(([key, x]) => key === "loc" || key === "type" || this.takes(x, at));
  }

  private allows(e: Rec, kind: string, at: Place): boolean {
    if (kind === "unionNarrow") return e["classUnion"] !== true && (this.byTag || this.narrows(e, at));
    // (The scan of a format string writes at places it has counted itself.)
    if (kind === "arraySet") return this.byTag;
    if (BOXES.has(kind)) return SCALARS.has(typeOf(e["value"])?.kind ?? "") || (kind === "dynFrom" && typeOf(e["value"])?.kind === "func");
    if (kind === "libCall" && e["fn"] === "insp.dynS") return at.shown;
    if (kind === "call") return !(e["callee"] as string).startsWith("%util.") || at.shown || this.byTag;
    if ((kind === "new" || kind === "fieldSet") && (e["className"] as string).startsWith("%")) return false;
    if (kind === "jsonStringify") return this.isScalar(typeOf(e["value"]));
    // (Where a missing text makes the sum NaN, the program ends.)
    if (e["undefNaN"] !== undefined) return false;
    if (MOVES.has(kind)) return true;
    return (WORKS.has(kind) || CALLS[kind]?.has((e["name"] ?? e["method"] ?? e["fn"]) as string) === true) && isTight(e);
  }

  private isScalar(t: IrType | undefined): boolean {
    return t !== undefined && (t.kind === "union" ? this.unions.get(t.unionId)!.every((a) => SCALARS.has(a.kind)) : SCALARS.has(t.kind));
  }

  /** Does the union `e` takes apart hold that arm, or a missing value, which
   * passes? */
  private narrows(e: Rec, at: Place): boolean {
    const value = e["value"] as Rec;
    if (value["kind"] === "varRef" && at.tags.get(value["localId"] as string) === e["tag"]) return true;
    return this.others(e["unionId"] as string, e["tag"] as number).length === 0;
  }

  /** The other arms of the union than `tag`, but for undefined. */
  private others(unionId: string, tag: number): number[] {
    return this.unions.get(unionId)!.flatMap((a, i) => (i === tag || a.kind === "undefinedT" ? [] : [i]));
  }

  /** `at`, where `cond` came out as `yes`. */
  private known(cond: Rec, yes: boolean, at: Place): Place {
    const value = cond["value"] as Rec | undefined;
    if (cond["kind"] !== "unionIsTag" || value?.["kind"] !== "varRef" || !this.consts.has(value["localId"] as string)) return at;
    const tag = cond["tag"] as number;
    const left = yes !== (cond["negated"] === true) ? [tag] : this.others(cond["unionId"] as string, tag);
    return left.length === 1 ? { ...at, tags: new Map([...at.tags, [value["localId"] as string, left[0]!]]) } : at;
  }
}
