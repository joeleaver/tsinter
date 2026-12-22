/* mapTypeInner's union mapper (map-type.ts). */
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  ARRAYBUFFER_T,
  DYN,
  isUnitType,
  JSVAL,
  NULL_T,
  typeKey,
  UNDEFINED_T,
  VOID_VALUE,
} from "../../ir/nodes.js";
import { dynSubsumableUnionArm, isStdlibBufferPart } from "./blockers.js";
import { isUninhabitedRecordArm } from "./generic-forms.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { givenUnion, thenableSlotOf, thenableUnionArms } from "./thenable-slot.js";
import { voidSlotType } from "./void-slot.js";
import { contextResolutions, bumpMapRecordBackRefs, mapType } from "./map-type.js";

/** Unions: deduplicated arms, tagged and named recursive unions (a
 * back-reference bumps mapRecordBackRefs). */
export function mapUnionType(
  ctx: TypeMapperCtx,
  unions: TypeMapperCtx["unions"],
  widened: ts.Type,
): IrType | null | undefined {
  // Unions. `boolean` is internally `true | false`, and narrowing produces
  // literal unions like `"a" | "b"` — parts that map to the SAME IR type
  // collapse (deduplicated by typeKey), so a single surviving arm is just
  // that type. Two or more distinct arms become a TAGGED union: the
  // typeKey-sorted arm list is interned (its identity), and an arm's index
  // in that list is its runtime tag. `undefined` and `null` PARTS become
  // the unit arms undefinedT/nullT — strictNullChecks spells optionality
  // as exactly these unions (`string | undefined`, `number | null`), and
  // union membership is the only position where the units are
  // representable. Deliberately unmapped: any other unmappable part
  // (poisons the union), void parts, func arms (closure identity vs tag
  // interplay, later). RECURSIVE unions (`type Tree = Leaf | { children:
  // Tree[] }`, the optional-field spelling `a?: A` of a mutually recursive
  // pair) map as NAMED RECURSIVE UNIONS: a back-reference to an in-progress
  // union answers a placeholder id whose arms fill in when this frame
  // completes — the ShapeRegistry knot, mirrored (identity per checker
  // type; context-sensitive frames stay fenced).
  if (widened.isUnionType()) {
    const knownRecursive = unions.recursiveUnionFor(widened);
    if (knownRecursive !== undefined) return { kind: "union", unionId: knownRecursive };
    if (unions.inProgress.has(widened)) {
      // A back-reference (see mapRecordMemo): the answer of every record
      // walk around it depends on the stack.
      bumpMapRecordBackRefs();
      return { kind: "union", unionId: unions.recursiveRef(widened) };
    }
    unions.inProgress.add(widened);
    const sensitivityAtEntry = contextResolutions;
    try {
      const byKey = new Map<string, IrType>();
      // In void mode a `void` part holds what a `() => void` call gave
      // (void-slot.ts).
      let holdsVoid = false;
      for (const part of widened.getTypes()) {
        // A `void` PART is inhabited only by undefined (`Promise<void> |
        // void` return types, `string | void`): it becomes the undefinedT
        // unit arm, exactly like an undefined part — the value either
        // exists or is undefined, and the union tag is the test. Standalone
        // void stays VOID (the return-position mapping in mapPrimitiveType).
        if (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) {
          byKey.set(typeKey(UNDEFINED_T), UNDEFINED_T);
          holdsVoid ||= ctx.voidMode === true && (part.flags & ts.TypeFlags.Void) !== 0;
          continue;
        }
        if (part.flags & ts.TypeFlags.Null) {
          byKey.set(typeKey(NULL_T), NULL_T);
          continue;
        }
        // An UNINHABITED record arm — a required field of type `never`,
        // the `Result<never, E>` spelling of the ok/err helper idiom
        // (`ok = <T>(v: T): Result<T, never>`) — holds no value, so it
        // gets no arm: the union is its inhabited arms (SEMANTICS.md S135).
        // Mapping it would give the field the dead-read placeholder (f64),
        // and the helper's result would no longer re-tag into the
        // caller's `Result<T, E>`.
        if (isUninhabitedRecordArm(part, ctx.checker)) continue;
        // A SharedArrayBuffer PART beside an ArrayBuffer one (cosmokit's
        // `Source<ArrayBufferLike>` = ArrayBuffer | SharedArrayBuffer |
        // ArrayBufferView, flattened by the checker) is the ArrayBuffer arm:
        // no SharedArrayBuffer value ever exists here (the ArrayBufferLike
        // rule in mapPrimitiveType).
        if (ctx.sharedDynamic === true && isStdlibBufferPart(part, "SharedArrayBuffer", ctx) &&
            widened.getTypes().some((q) => isStdlibBufferPart(q, "ArrayBuffer", ctx))) {
          byKey.set(typeKey(ARRAYBUFFER_T), ARRAYBUFFER_T);
          continue;
        }
        const mapped = mapType(part, ctx);
        // (A type parameter bound to void.)
        if (mapped?.kind === "void" && ctx.voidMode === true) {
          byKey.set(typeKey(UNDEFINED_T), UNDEFINED_T);
          holdsVoid = true;
          continue;
        }
        // A jsval PART absorbs the union: `GeneratedFile | undefined` (a
        // package-declared arm) is one island handle — the engine's
        // undefined/null ARE handle values, and any data sibling is
        // representable in the engine too, so the handle is the one
        // runtime representation. Exactly tsc's own collapse for `any | T`
        // (which never even reaches here as a union). Sibling arms that
        // already mapped don't matter — and ones that would NOT map on
        // their own don't block the absorb either: a STATIC value of such
        // an arm flowing in still fences per-site at the marshal
        // (jsvalIn's boundary message).
        if (mapped?.kind === "jsval") return JSVAL;
        if (!mapped) {
          // Before failing the whole union, let a LATER jsval part absorb.
          for (const rest of widened.getTypes()) {
            if (mapType(rest, ctx)?.kind === "jsval") return JSVAL;
          }
          return null;
        }
        // An ArrayBufferView PART maps to the union of the view kinds
        // (`ArrayBuffer | ArrayBufferView`, cosmokit's Source): its arms
        // join this union's directly.
        if (mapped.kind === "union" && part.getSymbol()?.name === "ArrayBufferView") {
          for (const arm of unions.get(mapped.unionId)?.arms ?? []) byKey.set(typeKey(arm), arm);
          continue;
        }
        // `void | PromiseLike<void>`, what a then callback gives: the
        // thenable's arms join this union's (thenable-slot.ts). Beside any
        // other sibling a PromiseLike part has no home.
        if (mapped.kind === "union" && part.getSymbol()?.name === "PromiseLike") {
          const slot = thenableSlotOf(ctx, mapped);
          if (slot === null) return null;
          for (const arm of [slot.promise, slot.record]) byKey.set(typeKey(arm), arm);
          continue;
        }
        byKey.set(typeKey(mapped), mapped);
      }
      let arms = [...byKey.values()];
      // `void | Promise<void>` in a program that keeps a `() => void`
      // function's result in one: the given type, which has an arm for the
      // object too (lowering/thenables/void-places.ts).
      if (ctx.voidMode !== true && ctx.voidPlaces?.unions === true && arms.length === 2 && arms.some((a) => a.kind === "undefinedT") && arms.some((a) => a.kind === "promise" && a.inner.kind === "void")) {
        arms = unions.get(givenUnion(ctx).unionId)!.arms.slice();
      }
      const thenable = thenableUnionArms(ctx, arms);
      if (thenable !== undefined) {
        if (thenable === null || unions.recursivePending(widened)) return null;
        return { kind: "union", unionId: unions.intern(thenable) };
      }
      // A single surviving UNIT arm cannot stand alone (degenerate — the
      // checker collapsed everything else away); anything else single is
      // just that type. A single arm UNDER A MINTED PLACEHOLDER cannot
      // stand either: back-references already handed out the union id, and
      // a one-armed union has no representation — fence the degenerate
      // recursive spelling honestly.
      if (holdsVoid && arms.length === 1) return unions.recursivePending(widened) ? null : voidSlotType(ctx);
      if (arms.length === 1 && isUnitType(arms[0]!)) return null;
      if (arms.length === 1) {
        if (unions.recursivePending(widened)) return null;
        return arms[0]!;
      }
      // The `string | object`-family COLLAPSE (world unification lane 3):
      // a union with an 'object'/'unknown'/`{}`-flavored arm (dyn) beside
      // arms the checked-dynamic representation FAITHFULLY holds maps to
      // DYN WHOLESALE — the checked-dynamic tree's scalar kinds ARE the scalar arms (===,
      // typeof, switch dispatch all exact), typeof/Array.isArray/unit
      // narrowing on dyn already dispatches natively (dynTest +
      // maybeNarrow's validated scalar extraction), and engine-valued
      // arms ride the island kind (SCR_DYN_JSVAL), so no per-arm runtime
      // tag is ever needed and the component fence retires at these
      // sites. The domain is dynSubsumableUnionArm's: scalars, units, dyn
      // itself, and records/arrays inside the dynFrom conversion domain
      // (those enter as dyn data — the deep-copy stance, so identity and
      // mutation coupling with the source value end at the slot;
      // SEMANTICS.md). Arms with real typed representations whose
      // semantics would DEGRADE under the collapse — class instances,
      // Maps/Sets, functions (closure identity, `x === String`
      // narrowing), promises, regexes, generators, handles — keep their
      // existing union homes and fences below. A pending recursive
      // placeholder cannot collapse (back-references already hold the
      // union id); the degenerate recursive spelling keeps its fence.
      if (
        arms.some((a) => a.kind === "dyn") &&
        arms.every((a) => dynSubsumableUnionArm(a, ctx)) &&
        !unions.recursivePending(widened)
      ) {
        return DYN;
      }
      if (
        arms.some(
          (a) =>
            a.kind === "void" || a.kind === "union" ||
            // Map/Set arms stay out (like func against data arms: no
            // narrowing test — no discriminant fields on them). REGEX
            // arms map: `x instanceof RegExp` is their narrowing test
            // (the skip-utility `string | RegExp` shape), and the arm
            // rides the ref machinery like array regex elements.
            // Object keys unit: a Map/Set arm maps beside unit arms only
            // (`Set<T> | undefined` — the tag is the narrowing test),
            // the promise rule below.
            a.kind === "dyn" ||
            ((a.kind === "map" || a.kind === "set") && !arms.every((b) => b === a || isUnitType(b))) ||
            // Generator arms follow the map/set rule: no narrowing test.
            a.kind === "generator" ||
            // Func arms map beside ANY sibling: `typeof x === "function"`
            // is the narrowing against data arms (typeofAnswer knows every
            // arm kind), unit TAG tests cover the nullable-callback shape
            // (cb !== null, cb ?? f, cb?.()), and against FUNC siblings
            // (`StringConstructor | NumberConstructor` — the option-table
            // field) closures compare by pointer identity per tag
            // (unionEq), so `x === String` narrows. No restriction left.
            // Promise arms follow the func rule (typeof gives no test
            // against sibling data arms): only the promise-or-absent shape
            // maps — `Promise<T> | undefined`, and `Promise<T> | void`
            // return types whose void part became the undefined arm above.
            (a.kind === "promise" && !arms.every((b) => b === a || isUnitType(b))),
        )
      ) {
        return null;
      }
      if (holdsVoid) arms.push(VOID_VALUE);
      arms.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
      if (unions.recursivePending(widened)) {
        // The knot closed through this union. A frame that resolved
        // through context-sensitive hooks (generic type parameters, mixin
        // instantiations) cannot intern by checker-type identity — the
        // same ts.Type answers differently per instantiation — so
        // recursive generic-open unions stay fenced.
        if (contextResolutions !== sensitivityAtEntry) return null;
        return { kind: "union", unionId: unions.finalizeRecursive(widened, arms) };
      }
      return { kind: "union", unionId: unions.intern(arms) };
    } finally {
      unions.inProgress.delete(widened);
    }
  }
  return undefined;
}
