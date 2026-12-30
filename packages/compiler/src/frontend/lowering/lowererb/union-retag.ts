/* Lowerer part: union retagging: mapping one union's arms onto another's, narrowed
 * retags and arms, the traps for stranded units and coercions, and
 * deferred reads.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import * as ts from "../../ts7/adapter.js";
import {
  type IrExpr,
  type IrStmt,
  type IrType,
  type SrcLoc,
  BOOL,
  isUnitType,
  typeEquals,
  typeKey,
} from "../../../ir/nodes.js";
import { nearestClassArm } from "../lower-class-unions.js";
import { holdsIndexTarget } from "../index-targets.js";
import { tupleOverArray } from "../tuple-pairs.js";
import type { WidthLift } from "../width-lift.js";
import { armsHoldOthers, holdsLiteralsFunction } from "../calls/not-its-function.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";
import { noteOpening } from "../opened-types.js";

/** Can a value be one of `a` and one of `b`: a class and one below it, or
 * tuples and arrays of one element type? Whether it is so in this program is
 * the emitter's to say (ir/tuple-pairs.ts sharedArms). */
function mayShare(L: Lowerer, a: IrType, b: IrType): boolean {
  if ((a.kind === "object" || a.kind === "classval") && b.kind === a.kind) return L.isSubclassOf(a.className, b.className) || L.isSubclassOf(b.className, a.className);
  const elem = (t: IrType): IrType | null => (t.kind === "array" ? t.elem : tupleOverArray(L, t)?.elem ?? null);
  const [x, y] = [elem(a), elem(b)];
  return x !== null && y !== null && typeEquals(x, y);
}

/** For the fence that stops arm `from` of the union `value`, whose slot takes
 * the arms `taken`: what runs instead where the value is one of such an arm
 * too, held under `from` because it came in as that type (runtimeFence's
 * underSharedArm). `as` is the value as arm `j`, for the slot. */
function underSharedArm(L: Lowerer, unionId: string, from: number, value: IrExpr, taken: (j: number) => boolean, as: (j: number) => IrExpr): Partial<Extract<IrStmt, { kind: "runtimeFence" }>> {
  const arms = L.unions.get(unionId)!.arms;
  const ways = arms.flatMap((arm, j) => {
    if (j === from || !taken(j) || !mayShare(L, arms[from]!, arm)) return [];
    const then: IrStmt[] = [{ kind: "return", value: as(j), loc: value.loc }];
    return [{ tag: j, then }];
  });
  return ways.length === 0 ? {} : { underSharedArm: { unionId, value, from, ways } };
}

export const lwUnionRetagPart = {
  /** Interned `%union.retag.<n>(u)` — the runtime re-tag for a value of
   * union `fromId` flowing into a slot of union `toId`: a switch on the
   * source tag re-wraps the payload under its tag in the destination
   * (unionNarrow + unionWrap — the payload pointer moves, no copy, so
   * ref-arm identity is preserved across the re-tag). Arms map by
   * canonical type (typeEquals): every non-unit source arm must exist in
   * the destination, or the pair isn't mappable (null — the caller keeps
   * the SC2003 fence). A stranded UNIT arm (undefined/null with no
   * destination arm) is different: it means tsc's picture at the site was
   * NARROWER than the IR type — control-flow narrowing to a sub-union, or
   * a non-null assertion, both of which erase at lowering — so the arm is
   * exactly the possibility the checker proved (or the source asserted)
   * away. It compiles to a runtime trap case throwing a catchable
   * TypeError-shaped string, the lying-cast stance (SEMANTICS.md): sound
   * narrowing never reaches it, a lying `!` throws instead of smuggling
   * an unrepresentable unit into the destination. */
  /** True when unionRetagHelper can bridge the pair — every non-unit
   * source arm exists (typeEquals) in the destination, or width-lifts
   * into exactly one destination arm (widthLiftPlan — record and array
   * arms compose the re-tag with the per-arm reshape). Pure: callers that
   * must validate a WHOLE plan before interning anything (recordWidthHelper)
   * probe with this so a failed later field never orphans a helper. */
  unionRetagMappable(fromId: string, toId: string): boolean {
    const from = this.unions.get(fromId);
    if (!from || !this.unions.get(toId)) return false;
    // The union-pair face of the widthPlanning cycle guard: recursive
    // aliases can close their cycle through a union without repeating a
    // record pair (`type Json = Json[] | undefined`) — an in-progress
    // pair re-entered answers "assume mappable", same greatest-fixed-point
    // reading as recordWidthPlan's.
    const key = `u:${fromId}:${toId}`;
    if (this.widthPlanning.has(key)) return true;
    this.widthPlanning.add(key);
    try {
      const toT: IrType = { kind: "union", unionId: toId };
      return from.arms.every((arm) => isUnitType(arm) || this.widthLiftPlan(arm, toT) !== null);
    } finally {
      this.widthPlanning.delete(key);
    }
  },

  /** A checker-NARROWED union flowing into a different union: `typeof r
   * === "string" || Buffer.isBuffer(r)` proves the record arm of r away,
   * then `{ data: r }` needs `Buffer | string | Rec` in a `Buffer | string`
   * slot. Control-flow narrowing to a sub-union erases at lowering, so the
   * IR value still carries the wide union — but the SITE's checker type
   * names exactly the arms still possible, and every one of those must
   * exist in both unions. The stranded arms compile to trap cases exactly
   * like stranded units (divergence 38's trust-the-checker stance): sound
   * narrowing never reaches them, a lying cast throws a catchable
   * TypeError instead of smuggling an unrepresentable arm. Null when the
   * site type isn't a genuine sub-union of the source (the SC2003 fence
   * stays). */
  narrowedRetagHelper(node: ts.Node, fromId: string, toId: string, loc: SrcLoc): string | null {
    const from = this.unions.get(fromId);
    if (!from || !this.unions.get(toId)) return null;
    const siteT = this.mapTypeOf(this.typeOf(node));
    if (!siteT) return null;
    const siteArms = siteT.kind === "union" ? this.unions.get(siteT.unionId)?.arms : [siteT];
    if (!siteArms || siteArms.length === 0) return null;
    const allowed = new Set<number>();
    for (const a of siteArms) {
      const fi = this.armTag(fromId, a);
      if (fi < 0) return null; // not a narrowing of the source union
      allowed.add(fi);
    }
    const trappable = new Set<number>();
    from.arms.forEach((_, i) => {
      if (!allowed.has(i)) trappable.add(i);
    });
    if (trappable.size === 0) return null; // nothing stranded: the plain re-tag already declined
    return this.unionRetagHelper(fromId, toId, loc, trappable);
  },

  /** The stranded-UNIT trap for PLAIN (non-union) slots: a null/undefined
   * value flowing into a non-nullable typed slot the checker approved —
   * `null!` and `null as any as T` casts, and the non-strict world's
   * legal `let s: string = null`. The compiled representation has no null
   * to carry, so the FLOW throws the catchable stranded TypeError
   * (divergence 38's stance: Node lets the impossible value ride until it
   * is used; the trap surfaces at the assignment instead). Unit sources
   * only — they are pure, so the nullary helper evaluates nothing. */
  strandedUnitTrap(expr: IrExpr, expected: IrType, loc: SrcLoc): IrExpr | null {
    if (!isUnitType(expr.type)) return null;
    if (
      expected.kind === "union" || expected.kind === "void" || expected.kind === "dyn" ||
      expected.kind === "jsval" || isUnitType(expected)
    ) {
      return null;
    }
    const what = expr.type.kind === "undefinedT" ? "undefined" : "null";
    // Unit U (SEMANTICS.md S119): on the WasmGC lanes every plain slot
    // has an undefined — the slot holds it, exactly as Node's binding
    // does. A plain slot still has no null, so null keeps the throw.
    if (what === "undefined" && expected.kind !== "caught") {
      return { kind: "slotUndef", type: expected, loc };
    }
    const key = `strandunit:${typeKey(expected)}:${expr.type.kind}`;
    let name = this.retagHelpers.get(key);
    if (!name) {
      name = `%unit.strand.${this.retagHelpers.size}`;
      this.retagHelpers.set(key, name);
      this.liftedFns.push({
        name,
        params: [],
        returnType: expected,
        locals: [],
        body: [
          // GH #86 review (SEMANTICS.md S122): a check Node never makes — it
          // ends the program; the helper is shared, so no single line.
          { kind: "runtimeFence", code: "SC1090", message: `${what} is not representable in a '${this.fmt(expected)}' slot (a value narrowed or asserted past the type still held it) [SC1090 at a narrowed value's conversion]`, loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: [], type: expected, loc };
  },

  /** The STRANDED-SOURCE trap: a checker-approved value flowing into a
   * union that cannot represent it (armTag < 0, no class widening, no
   * width lift). Only shapes that PROVE a lying assertion trap: unit
   * sources (null/undefined literals smuggled through `null!` / `as any`
   * casts), and record/array sources with ZERO same-family width-lift
   * candidates among the arms — an AMBIGUOUS lift (several candidates)
   * stays a compile fence, because honest code lands there. The interned
   * helper evaluates the operand (JS evaluates it too) and throws the
   * stranded-arm TypeError verbatim. Null when the shape doesn't prove
   * the lie. */
  strandedCoercionTrap(expr: IrExpr, expected: IrType & { kind: "union" }, loc: SrcLoc): IrExpr | null {
    const def = this.unions.get(expected.unionId);
    if (!def) return null;
    const src = expr.type;
    let what: string;
    if (isUnitType(src)) {
      what = src.kind === "undefinedT" ? "undefined" : "null";
      // Unit U (SEMANTICS.md S119): a union with no undefined arm still
      // holds undefined on the WasmGC lanes (its reserved-tag instance).
      if (what === "undefined") return { kind: "slotUndef", type: expected, loc };
    } else if (src.kind === "f64" || src.kind === "bool" || src.kind === "string") {
      // A SCALAR the union has no arm for (`4 as any as X`, a generic
      // dummy for an unmappable instantiation): no widening exists at
      // all, so the mismatch proves the lie the same way a unit does.
      what = `a '${this.fmt(src)}' value`;
    } else if (src.kind === "record" || src.kind === "array") {
      // Zero width-lift candidates proves no honest mapping was missed.
      const candidates = def.arms.filter(
        (arm) =>
          ((src.kind === "record" && (arm.kind === "record" || arm.kind === "array")) || (src.kind === "array" && arm.kind === "array")) &&
          this.widthLiftPlan(src, arm) !== null,
      );
      if (candidates.length !== 0 || holdsIndexTarget(this, src) || holdsIndexTarget(this, expected)) return null;
      // (Nor where a closed slot declines another function: the types that
      // the checker compared are the same.)
      if (holdsLiteralsFunction(this, src) || holdsLiteralsFunction(this, expected)) return null;
      what = `a '${this.fmt(src)}' value`;
      if (src.kind === "record") noteOpening(this, src, expected, loc);
    } else {
      return null;
    }
    // Unit sources have no runtime payload and are pure — the helper is
    // nullary (unit-typed ABI params have no representation); ref sources
    // pass through so the operand still evaluates, exactly JS.
    const takesOperand = !isUnitType(src);
    const key = `strand:${expected.unionId}:${typeKey(src)}`;
    let name = this.retagHelpers.get(key);
    if (!name) {
      name = `%union.strand.${this.retagHelpers.size}`;
      this.retagHelpers.set(key, name);
      const toT: IrType = { kind: "union", unionId: expected.unionId };
      this.liftedFns.push({
        name,
        params: takesOperand ? [{ localId: "v.0", name: "v", type: src }] : [],
        returnType: toT,
        locals: takesOperand ? [{ id: "v.0", name: "v", type: src, mutable: false }] : [],
        body: [
          // GH #86 review (SEMANTICS.md S122): a check Node never makes — it
          // ends the program; the helper is shared, so no single line.
          { kind: "runtimeFence", code: "SC1090", message: `${what} is not representable in the target union (a value narrowed or asserted past it still held it) [SC1090 at a narrowed value's conversion]`, always: true, loc },
        ],
        loc,
      });
    }
    return { kind: "call", callee: name, args: isUnitType(src) ? [] : [expr], type: expected, loc };
  },

  /** `classes` (GH #171, classUnionInto): a class arm with no arm of its own
   * in the destination widens into its nearest ancestor's, the same object. */
  unionRetagHelper(fromId: string, toId: string, loc: SrcLoc, trappable?: ReadonlySet<number>, classes = false): string | null {
    const from = this.unions.get(fromId);
    const to = this.unions.get(toId);
    if (!from || !to) return null;
    // Per-arm WIDTH LIFTS: a RECORD or ARRAY arm with no identical
    // destination arm may width-lift into exactly ONE destination arm
    // (widthLiftPlan's liftWrap — the findRoute pattern: `{hostname, port,
    // tailscaleUrl?} | undefined` returning as `{hostname, port} |
    // undefined`; nested width and per-element array reshapes compose).
    // Planned PURELY first so a failing arm never orphans an interned
    // width helper; ambiguity (several liftable destination arms) declines
    // — no honest single mapping exists. A lifted arm is a COPY
    // (divergence 35's stance), unlike the identity-preserving plain
    // re-wrap.
    const toT: IrType = { kind: "union", unionId: toId };
    const lifts = new Map<number, WidthLift & { how: "liftWrap" }>();
    from.arms.forEach((arm, i) => {
      if (this.armTag(toId, arm) >= 0 || isUnitType(arm) || (trappable?.has(i) ?? false)) return;
      const lp = this.widthLiftPlan(arm, toT);
      if (lp && lp.how === "liftWrap") lifts.set(i, lp);
    });
    // `trappable` extends the unit-arm rule to arms the CHECKER proved
    // away at the coercion site (narrowedRetagHelper): those may trap too.
    const up = (arm: IrType): number => (arm.kind === "object" ? nearestClassArm(this, toId, arm.className) : -1);
    const ok = from.arms.every(
      (arm, i) => this.armTag(toId, arm) >= 0 || isUnitType(arm) || (trappable?.has(i) ?? false) || lifts.has(i) || (classes && up(arm) >= 0),
    );
    if (!ok) return null;
    const mapping = from.arms.map((arm, i) => {
      const identity = this.armTag(toId, arm);
      return identity >= 0 ? identity : (lifts.get(i)?.tag ?? (classes ? up(arm) : -1));
    });
    const stranded = mapping.flatMap((t, i) => (t < 0 ? [i] : []));
    // Lifts are a pure function of the (from, to) pair, so the historic
    // key stays sound for them; stranded arms depend on the SITE.
    const key = `${fromId}:${toId}:${stranded.join(".")}${classes ? ":classes" : ""}`;
    const existing = this.retagHelpers.get(key);
    if (existing) return existing;
    const name = `%union.retag.${this.retagHelpers.size}`;
    this.retagHelpers.set(key, name);
    const fromT: IrType = { kind: "union", unionId: fromId };
    const u: IrExpr = { kind: "varRef", localId: "u.0", type: fromT, loc };
    const body: IrStmt[] = [];
    from.arms.forEach((arm, i) => {
      const tag = mapping[i]!;
      const cond: IrExpr = { kind: "unionIsTag", unionId: fromId, tag: i, negated: false, value: u, type: BOOL, loc };
      let then: IrStmt[];
      if (tag < 0 && arm.kind === "undefinedT") {
        // Unit U (SEMANTICS.md S119): every union holds undefined on the
        // WasmGC lanes, so a cast or `!` lets it ride, as Node does.
        then = [{ kind: "return", value: { kind: "slotUndef", type: toT, loc }, loc }];
      } else if (tag < 0) {
        const what = isUnitType(arm)
          ? (arm.kind === "undefinedT" ? "undefined" : "null")
          : `a '${this.fmt(arm)}' value`;
        // A class arm the checker ruled out, boxed there as the most derived
        // one its value has, though the value reached here as an ancestor.
        const at = arm.kind === "object" ? up(arm) : -1;
        const widened: IrStmt[] | null = at < 0 ? null : [{
          kind: "return",
          value: { kind: "unionWrap", unionId: toId, tag: at, value: { kind: "upcast", value: { kind: "unionNarrow", unionId: fromId, tag: i, value: u, type: arm, loc }, type: to.arms[at]!, loc }, type: toT, loc },
          loc,
        }];
        then = [
          // GH #86 review (SEMANTICS.md S122): a check Node never makes — it
          // ends the program; the helper is shared, so no single line.
          { kind: "runtimeFence", code: "SC1090", message: `${what} is not representable in the target union (a value narrowed or asserted past it still held it) [SC1090 at a narrowed value's conversion]`, ...(widened ? { underClassUnions: widened } : {}),
            ...underSharedArm(this, fromId, i, u, (j) => mapping[j]! >= 0 && !lifts.has(j), (j) => {
              const to_ = to.arms[mapping[j]!]!;
              const held: IrExpr = { kind: "unionNarrow", unionId: fromId, tag: j, value: u, type: from.arms[j]!, loc };
              return { kind: "unionWrap", unionId: toId, tag: mapping[j]!, value: typeEquals(held.type, to_) ? held : { kind: "upcast", value: held, type: to_, loc }, type: toT, loc };
            }), loc },
        ];
      } else {
        const value: IrExpr = isUnitType(arm)
          ? { kind: "unitLit", unit: arm.kind === "undefinedT" ? "undefined" : "null", type: arm, loc }
          : { kind: "unionNarrow", unionId: fromId, tag: i, value: u, type: arm, ...(classes ? { classUnion: true as const } : {}), loc };
        const lift = lifts.get(i);
        // Width-lifted arm: the narrowed payload reshapes into the
        // destination arm and wraps (applyWidthLift — planned above, so
        // the interns cannot fail here); identity arms re-wrap the same
        // payload pointer.
        const wrapped: IrExpr = lift
          ? this.applyWidthLift(lift, value, toT, loc)
          : !typeEquals(arm, to.arms[tag]!)
          ? { kind: "unionWrap", unionId: toId, tag, value: { kind: "upcast", value, type: to.arms[tag]!, loc }, type: toT, loc }
          : { kind: "unionWrap", unionId: toId, tag, value, type: toT, loc };
        then = [{ kind: "return", value: wrapped, loc }];
      }
      body.push({ kind: "if", cond, then, else_: null, loc });
    });
    // Unreachable when tags are exhaustive (they are, by construction);
    // satisfies the all-paths-return rule and keeps a corrupted tag loud.
    // On the WasmGC lanes the one tag left is the slot's undefined, which
    // stays undefined (SEMANTICS.md S119).
    body.push({ kind: "return", value: { kind: "slotUndef", type: toT, loc }, loc });
    this.liftedFns.push({
      name,
      params: [{ localId: "u.0", name: "u", type: fromT }],
      returnType: toT,
      locals: [{ id: "u.0", name: "u", type: fromT, mutable: true }],
      body,
      loc,
    });
    return name;
  },

  /** Interned `%union.narrow.<n>(u)` — the CHECKED single-arm extraction
   * behind `x!` on union values: the asserted arm's payload comes out
   * (+1 for ref arms, like any unionNarrow), and every OTHER arm throws
   * the catchable TypeError — divergence 38's lying-assertion stance (an
   * unchecked unionNarrow would misread the payload where JS lets the
   * impossible value flow on). Null when the target isn't a non-unit arm
   * of the union — those uses keep their erasure/fences. */
  narrowedArmHelper(fromId: string, target: IrType, loc: SrcLoc, mismatch?: (what: string) => string): string | null {
    const from = this.unions.get(fromId);
    if (!from || isUnitType(target)) return null;
    const tag = this.armTag(fromId, target);
    if (tag < 0) return null;
    // A crossing that names its own mismatch (SEMANTICS.md S133's declared
    // npm surface) gets a helper of its own per message.
    const custom = mismatch?.("%what%");
    const key = custom === undefined ? `${fromId}:${tag}` : `${fromId}:${tag}:${custom}`;
    const existing = this.narrowHelpers.get(key);
    if (existing) return existing;
    if (armsHoldOthers(this, from.arms, target)) return null;
    const name = `%union.narrow.${this.narrowHelpers.size}`;
    this.narrowHelpers.set(key, name);
    const fromT: IrType = { kind: "union", unionId: fromId };
    const u: IrExpr = { kind: "varRef", localId: "u.0", type: fromT, loc };
    const body: IrStmt[] = [];
    from.arms.forEach((arm, i) => {
      if (i === tag) return; // the fall-through extraction below
      // Unit U (SEMANTICS.md S119): the plain slot holds undefined on the
      // WasmGC lanes, so `x!` / `x as T` let it ride, as Node does; only
      // the next step that needs a value throws Node's TypeError.
      if (arm.kind === "undefinedT") {
        body.push({
          kind: "if",
          cond: { kind: "unionIsTag", unionId: fromId, tag: i, negated: false, value: u, type: BOOL, loc },
          then: [{ kind: "return", value: { kind: "slotUndef", type: target, loc }, loc }],
          else_: null,
          loc,
        });
        return;
      }
      const what = isUnitType(arm) ? "null" : `a '${this.fmt(arm)}' value`;
      // A descendant's arm holds the target's values too, where boxes sit
      // under their most derived arm (GH #171).
      const below = arm.kind === "object" && target.kind === "object" && this.isSubclassOf(arm.className, target.className);
      const widened: IrStmt[] | null = !below ? null : [{
        kind: "return",
        value: { kind: "upcast", value: { kind: "unionNarrow", unionId: fromId, tag: i, value: u, type: arm, loc }, type: target, loc },
        loc,
      }];
      body.push({
        kind: "if",
        cond: { kind: "unionIsTag", unionId: fromId, tag: i, negated: false, value: u, type: BOOL, loc },
        then: [
          // GH #86 review (SEMANTICS.md S122): a check Node never makes — it
          // ends the program; the helper is shared, so no single line.
          { kind: "runtimeFence", code: "SC1090", message: mismatch !== undefined ? mismatch(what) : `${what} is not representable in the target union (a value narrowed or asserted past it still held it) [SC1090 at a narrowed value's conversion]`, ...(widened ? { underClassUnions: widened } : {}),
            ...underSharedArm(this, fromId, i, u, (j) => j === tag, (j) => ({ kind: "unionNarrow", unionId: fromId, tag: j, value: u, type: target, loc })), loc },
        ],
        else_: null,
        loc,
      });
    });
    body.push({
      kind: "return",
      value: { kind: "unionNarrow", unionId: fromId, tag, value: u, type: target, loc },
      loc,
    });
    this.liftedFns.push({
      name,
      params: [{ localId: "u.0", name: "u", type: fromT }],
      returnType: target,
      locals: [{ id: "u.0", name: "u", type: fromT, mutable: true }],
      body,
      loc,
    });
    return name;
  },

  /** The DEFERRED-INIT field read (`stream!: T` assigned past the
   * constructor's top level — the slot is `T | undefined`): interned
   * `%deferred.read.<n>(u)` extracting the declared type. Unit U
   * (SEMANTICS.md S119): every plain slot holds undefined, so a
   * not-yet-assigned field reads as the target's own undefined — Node's
   * value — for every kind. */
  deferredReadHelper(fromId: string, target: IrType, loc: SrcLoc): string | null {
    const from = this.unions.get(fromId);
    const tag = this.armTag(fromId, target);
    const utag = from ? from.arms.findIndex((a) => a.kind === "undefinedT") : -1;
    if (!from || tag < 0 || utag < 0) return null;
    const key = `deferred:${fromId}:${tag}`;
    const existing = this.narrowHelpers.get(key);
    if (existing) return existing;
    const name = `%deferred.read.${this.narrowHelpers.size}`;
    this.narrowHelpers.set(key, name);
    const fromT: IrType = { kind: "union", unionId: fromId };
    const u: IrExpr = { kind: "varRef", localId: "u.0", type: fromT, loc };
    const dflt: IrExpr = { kind: "slotUndef", type: target, loc };
    this.liftedFns.push({
      name,
      params: [{ localId: "u.0", name: "u", type: fromT }],
      returnType: target,
      locals: [{ id: "u.0", name: "u", type: fromT, mutable: true }],
      body: [
        {
          kind: "if",
          cond: { kind: "unionIsTag", unionId: fromId, tag: utag, negated: false, value: u, type: BOOL, loc },
          then: [{ kind: "return", value: dflt, loc }],
          else_: null,
          loc,
        },
        {
          kind: "return",
          value: { kind: "unionNarrow", unionId: fromId, tag, value: u, type: target, loc },
          loc,
        },
      ],
      loc,
    });
    return name;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    unionRetagMappable: (typeof lwUnionRetagPart)["unionRetagMappable"];
    narrowedRetagHelper: (typeof lwUnionRetagPart)["narrowedRetagHelper"];
    strandedUnitTrap: (typeof lwUnionRetagPart)["strandedUnitTrap"];
    strandedCoercionTrap: (typeof lwUnionRetagPart)["strandedCoercionTrap"];
    unionRetagHelper: (typeof lwUnionRetagPart)["unionRetagHelper"];
    narrowedArmHelper: (typeof lwUnionRetagPart)["narrowedArmHelper"];
    deferredReadHelper: (typeof lwUnionRetagPart)["deferredReadHelper"];
  }
}
