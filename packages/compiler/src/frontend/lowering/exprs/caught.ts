/* Reads of a caught exception value. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { CAUGHT, DYN, IrExpr, IrLocal, JSVAL, STRING, SrcLoc } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";

/** A read of a catch binding — the caught analog of maybeNarrow. Where
   * tsc's control-flow narrowing has proven a supported test (`instanceof`
   * over a hierarchy class, `typeof` over a primitive), the read bridges
   * with a kind-unchecked `caughtNarrow` extraction (trust-the-checker,
   * exactly like unionNarrow). Every OTHER read is the narrowness fence:
   * the binding's payload is a typed exception snapshot, not a dyn, so
   * un-narrowed uses have nothing sound to lower to. */
  export function caughtRead(L: Lowerer, node: ts.Identifier, local: IrLocal, loc: SrcLoc): IrExpr {
    const ref: IrExpr = { kind: "varRef", localId: local.id, type: CAUGHT, loc };
    const narrowed = L.mapTypeOf(L.typeOf(node));
    if (
      narrowed &&
      (narrowed.kind === "f64" || narrowed.kind === "bool" || narrowed.kind === "string")
    ) {
      return { kind: "caughtNarrow", value: ref, type: narrowed, loc };
    }
    if (narrowed?.kind === "object") {
      const info = L.classes.get(narrowed.className);
      if (info && L.inHierarchy(info)) {
        return { kind: "caughtNarrow", value: ref, type: narrowed, loc };
      }
    }
    // An UN-narrowed use — the occurrence still types `unknown` — converts
    // to a dyn value (`options.onError?.(error)` — the caught snapshot
    // flowing into an unknown slot): the typed→unknown deep-copy stance
    // extended to exception payloads. Error payloads keep their
    // observability (instanceof Error / .message / String() — the checked-dynamic tree's
    // error encoding); other object payloads are type-erased at runtime and
    // convert to the "[object Object]" approximation — SEMANTICS.md 67.
    if (narrowed?.kind === "dyn") {
      return { kind: "caughtToDyn", value: ref, type: DYN, loc };
    }
    // Board #260: an `any`-typed use under --dynamic (a promise `.catch`
    // handler's parameter — the lib types the reason `any`, where a catch
    // clause's binding is `unknown`) is an island value: the ENGINE value
    // the reason came from, by reference (identity, kind, aliasing as in
    // Node); a statically thrown object has no such form and throws a
    // catchable named Error at the read instead of crossing as a copy.
    // The one-world lanes without the engine: no engine value can have
    // been thrown, so the caught payload takes `unknown`'s conversion
    // (the error encoding / snapshot, SEMANTICS.md S021) as the same \$dyn
    // value under the island type.
    if (narrowed?.kind === "jsval" && L.sharedDynamic) {
      return { kind: "jsMarshal", value: { kind: "caughtToDyn", value: ref, type: DYN, loc }, type: JSVAL, loc };
    }
    if (narrowed?.kind === "jsval") {
      return { kind: "libCall", fn: "island.caughtToJsval", args: [ref], type: JSVAL, loc };
    }
    L.unsupported("SC1063", node);
  }

/** `String(e)` / `${e}` where e is a catch binding: JS's String() over
   * the exception snapshot (scr_caught_to_string) — the one un-narrowed
   * read with a sound rendering for every payload kind. Intercepts BEFORE
   * lowerExpr like the other caught lowerings (caughtRead would fence).
   * Null when the expression isn't a catch binding. */
  export function caughtToString(L: Lowerer, node: ts.Expression): IrExpr | null {
    const local = L.caughtLocalOf(node);
    if (!local) return null;
    const loc = locOf(node);
    return {
      kind: "toString",
      operand: { kind: "varRef", localId: local.id, type: CAUGHT, loc },
      type: STRING,
      loc,
    };
  }

/** The catch-binding local an expression names, or null. The dedicated
   * lowerings (instanceof, typeof tests, rethrow) intercept on this BEFORE
   * lowering the operand — a raw lowerExpr of the identifier would hit
   * caughtRead's fence. */
  export function caughtLocalOf(L: Lowerer, node: ts.Expression): IrLocal | null {
    if (!ts.isIdentifier(node)) return null;
    const local = L.resolveLocal(node);
    return local?.type.kind === "caught" ? local : null;
  }
