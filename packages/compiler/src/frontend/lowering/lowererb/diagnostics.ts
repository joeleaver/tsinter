/* Lowerer part: diagnostics plumbing: pushing and fencing diagnostics, the one-world
 * and dynamic-exit refusals, badType's refusal reasons, and the scans for
 * files that mention Error.prototype or their own symbols.
 *
 * Installed on Lowerer.prototype by installPart (lowerer.ts). */
import { arrayIfaceRefusal } from "../../types/array-iface.js";
import * as ts from "../../ts7/adapter.js";
import type { ScrDiagnostic } from "../../../diagnostics/registry/diagnostic.js";
import {
  anyOpRequiresDynamicDiag,
  requiresDynamicApiDiag,
  requiresDynamicPackageDiag,
} from "../../../diagnostics/registry/dynamic.js";
import {
  componentTypeDiag,
  genericSignatureTypeDiag,
  indexSignatureTypeDiag,
  intersectionTypeDiag,
  noLoweringDiag,
  overloadedSignatureTypeDiag,
  requiresDynamicTypeDiag,
  unsupportedTypeDiag,
} from "../../../diagnostics/registry/type-rules.js";
import { UNSUPPORTED, unsupportedDiag } from "../../../diagnostics/registry/unsupported.js";
import { type IrExpr, JSVAL, typeKey } from "../../../ir/nodes.js";
import { locOf } from "../../program.js";
import { describeComponentBlocker, describeRecordMemberBlocker } from "../../types/blockers.js";
import { soleClassMixedTypeMessage } from "../sole-class-diags.js";
import { ISLAND_AMBIENT_TYPES } from "../../types/provenance.js";
import { exitIsConsumedCopy, exitIsOwnView, exitRefusal, s115Diag, unviewWhat } from "../island-views/exits.js";
import { exitIsFresh } from "../island-views/freshness.js";
import { exitFromArm, noteDynArmExit } from "../dyn-arm-exits.js";
import { stdlibMemberFence } from "../surfaces/provenance.js";
import { stubDiagFor } from "../stub-builtins.js";
import { PoisonError } from "../lower-errors.js";
import type { Lowerer } from "../lowerer.js";
import type { PartMethods } from "../../../partial-class/install-part.js";

export const lwDiagnosticsPart = {
  /* ── diagnostics plumbing ─────────────────────────────────────────── */

  /** All diagnostics land here; while a generic instance body is lowering,
   * the instantiation context is appended so the user knows which concrete
   * types made the (source-anchored) construct fail. */
  /** U1a: on the one-world lanes a TypeScript program's `any`/`unknown`
   * values are compiled, so the dynamic-family texts' "runs in the
   * embedded dynamic engine, which this build does not include" is not
   * the reason a construct refuses: the compiled dynamic values have no
   * form for it yet. Same code; the text and hint say that. */
  oneWorldDiag(d: ScrDiagnostic): ScrDiagnostic {
    if (!this.sharedDynamic) return d;
    if (d.code !== "SC2010" && d.code !== "SC2011" && d.code !== "SC2012") return d;
    const m = /^(.*?) (?:have no static representation but )?(?:runs?|requires) (?:in )?the embedded dynamic engine, which this build does not include$/.exec(d.message)
      ?? /^(.*?) (?:have no static representation but )?run in the embedded dynamic engine, which this build does not include$/.exec(d.message);
    if (!m) return d;
    // A static type with no static representation (a tuple's toString)
    // is not a dynamic value: the engine text stays the true one.
    const vt = /^values of type '(.*)'$/.exec(m[1]!);
    if (vt && !/\b(any|unknown|object)\b/.test(vt[1]!)) return d;
    return {
      ...d,
      message: `${m[1]}: dynamic ('any'/'unknown') values are compiled on this lane, and this construct has no compiled form for them yet`,
      hint: "the construct runs only in the embedded dynamic engine (--dynamic); narrow or validate the value to a static type first ('typeof', 'Array.isArray', or a checked cast 'x as T')",
    };
  },

  pushDiag(diag0: ScrDiagnostic): void {
    const diag = this.oneWorldDiag(diag0);
    const d = this.instantiationContext
      ? { ...diag, message: `${diag.message} (${this.instantiationContext})` }
      : diag;
    this.pushDiagRaw(d);
  },

  /** pushDiag's delivery half: a diagnostic already in its final form (a
   * held probe's, transformed when it was first pushed) goes to the sink,
   * or to the build's list unless an exact duplicate is there. */
  pushDiagRaw(d: ScrDiagnostic): void {
    // Deferred collection: the wrapper decides whether these ever report
    // (a reference flushes them; unreferenced declarations stay silent in
    // builds and report under coverage's unreached group).
    if (this.diagSink) {
      this.diagSink.push(d);
      return;
    }
    // One site, one report: some declarations map a type twice (module
    // globals pre-register before their initializers lower) — an exact
    // duplicate (code + span + message) adds noise, not information.
    if (
      this.diags.some(
        (p) =>
          p.code === d.code &&
          p.loc.start === d.loc.start &&
          p.loc.end === d.loc.end &&
          p.message === d.message,
      )
    ) {
      return;
    }
    this.diags.push(d);
  },

  /** A checked-dynamic (`unknown`) value leaving into typed storage
   * (`check` is its dynCheck): `any`'s rule (S115 (d)) — its own view
   * unwraps, a fresh value copies, anything else refuses by name. */
  dynExitGate(this: Lowerer, node: ts.Node, value: IrExpr, check: IrExpr): IrExpr {
    if (!this.dynamic || !this.copiesOnCrossing(check.type)) return check;
    const t = check.type;
    if (ts.isExpression(node) && exitIsOwnView(this, node, t)) {
      return {
        kind: "jsUnview",
        value: { kind: "jsMarshal", value, type: JSVAL, loc: value.loc },
        typeKey: typeKey(t),
        what: unviewWhat(this, t),
        type: t,
        loc: check.loc,
      };
    }
    if (ts.isExpression(node) && !(this.sharedDynamic && exitFromArm(this, node)) && (exitIsFresh(this, node, t) || exitIsConsumedCopy(this, node, t))) return check;
    // S115 (d)'s WasmGC amendment: the dynCheck IS the judged copy (at a
    // contained slot, the dynamic arm where S125 (c) refuses it — U2a).
    if (this.sharedDynamic) return noteDynArmExit(this, check, node);
    this.refuse115(node, exitRefusal(this, t, "an 'unknown'"));
  },

  /** A unit-H refusal (SEMANTICS.md S115): SC1090 with its full
   * sentence, poisoning the statement like `unsupported`. */
  refuse115(node: ts.Node, message: string): never {
    this.pushDiag(s115Diag(locOf(node), message));
    throw new PoisonError();
  },

  unsupported(
    code: keyof typeof UNSUPPORTED & `SC${number}`,
    node: ts.Node,
    featureOverride?: string,
    hintOverride?: string,
  ): never {
    this.pushDiag(unsupportedDiag(code, locOf(node), featureOverride, hintOverride));
    this.openedTypes.refusedAt.push(node);
    throw new PoisonError();
  },

  /** The dynamic-family fence for an OPERATION on an `any`-origin
   * checked-dynamic value that only the engine can execute (operators,
   * iteration, computed member names, ...). Carries SC2011 — the same
   * code as the `any` type fence — so the coverage report groups it with
   * the dynamic-capable family and the two-tier retry knows the island
   * lifts the site. Use exactly when the blocking operand IS dyn-typed
   * and its checker type is `any`-flavored; genuine `unknown` keeps the
   * SC1100-family fences (tsc constrains what unknown can do, so those
   * sites are checker-error territory, not engine territory). */
  anyOpFence(feature: string, node: ts.Node): never {
    this.pushDiag(anyOpRequiresDynamicDiag(feature, locOf(node)));
    throw new PoisonError();
  },

  /** True when this expression's CHECKER type is `any`-flavored — the
   * gate anyOpFence's call sites use to tell `any`-origin dyn values
   * (the engine could run the operation) from genuine `unknown` ones. */
  anyOrigin(node: ts.Node): boolean {
    return (this.typeOf(node).flags & ts.TypeFlags.Any) !== 0;
  },

  badType(this: Lowerer, node: ts.Node, type: ts.Type): never {
    const widened = this.checker.getBaseTypeOfLiteralType(type);
    {
      // An interface with several implementations and no record form (SEMANTICS.md S157).
      const mixed = soleClassMixedTypeMessage(this, widened);
      if (mixed !== null) this.unsupported("SC1090", node, mixed);
    }
    // Types declared by the ADOPTED @types/node (Buffer, NodeJS.Timeout,
    // the undici Response, ...) are supported-surface provenance, not npm
    // packages — their values never lower, so the honest blame is the
    // SC2020-family fence naming @types/node. Checked FIRST: Buffer has
    // an index signature and would otherwise get the misleading use-a-Map
    // hint below, and no user-side remedy the other messages suggest
    // applies to node-typed values.
    const typeSym = widened.getAliasSymbol() ?? widened.getSymbol();
    if (this.nodeTypesOnlySymbol(typeSym)) {
      const d = noLoweringDiag(this.checker.typeToString(type), locOf(node), undefined, true);
      // R2 (S129): a type a stub builtin declares — its values only come
      // out of a stub touch, so the refusal defers with the touch.
      this.pushDiag(stubDiagFor(this, typeSym, node, d) ?? d);
      throw new PoisonError();
    }
    // Island-backed ambient TYPES (Response, AbortSignal, RequestInit) in a
    // STATIC build: the values live in the embedded engine, so the honest
    // story is the per-site SC2012 — the same one the fetch call itself
    // reports — not the generic supported-types recitation.
    if (
      !this.engine &&
      typeSym &&
      (ISLAND_AMBIENT_TYPES as readonly string[]).includes(typeSym.name) &&
      this.isStdlibSymbol(typeSym)
    ) {
      this.pushDiag(requiresDynamicApiDiag(`a value of type '${typeSym.name}'`, locOf(node)));
      throw new PoisonError();
    }
    // ENUM OBJECTS (`typeof e` — a numeric enum's type carries the
    // reverse-map index signature, a string enum's just its members):
    // shaped like a hybrid record, but the enum identifier has no value
    // lowering, so the honest fence names the construct in the same voice
    // as the per-site identifier fence — never the index-signature
    // recitation.
    if (typeSym && (typeSym.flags & ts.SymbolFlags.Enum) !== 0) {
      this.pushDiag(
        unsupportedDiag(
          "SC1090",
          locOf(node),
          `enum objects as values ('${typeSym.name}' — member reads like '${typeSym.name}.X' compile to constants; the object itself has no runtime representation)`,
        ),
      );
      throw new PoisonError();
    }
    // Would-be records with INDEX SIGNATURES (`Record<string, T>`,
    // `{ [k: string]: T }`) get the index-signature fence (SC2006) naming
    // the supported key/value domain instead of the generic
    // supported-types recitation.
    if (
      widened.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection) &&
      this.checker.getCallSignatures(widened).length === 0 &&
      this.checker.getConstructSignatures(widened).length === 0 &&
      !this.checker.isTupleType(widened) &&
      !this.checker.isArrayLikeType(widened) &&
      this.checker.getIndexInfosOfType(widened).length > 0
    ) {
      // STANDARD-LIBRARY interface/class types that carry index signatures
      // (the typed arrays — Int8Array..Float16Array): the honest story is
      // the lib fence naming the type (SC2020 — only the supported surface
      // compiles), not a use-a-Map hint no user can act on. NOMINAL lib
      // declarations only: a lib-declared ALIAS or mapped type
      // (`Record<string, object>`) is still a data shape whose own story
      // (the value type, the key domain) the fences below tell better.
      const ownSym = widened.getSymbol();
      if (
        ownSym &&
        this.checker.declarationsOf(ownSym).some(
          (d) =>
            (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
            this.isStdlibFile(d.getSourceFile()),
        )
      ) {
        this.pushDiag(noLoweringDiag(this.checker.typeToString(type), locOf(node)));
        throw new PoisonError();
      }
      // The MEASURED island probe, same mechanism as the general dynamic
      // reroute below: an index-signature shape the dynamic mapping
      // accepts (an `any`-valued signature absorbing into an island
      // object, jsval-entangled members) reports the retry-eligible
      // SC2011 choice instead of the static recitation.
      if (
        !this.engine &&
        !(widened.flags & ts.TypeFlags.Any) &&
        this.mapTypeAt(widened, node, { ...this.typeCtx, dynamic: true, engine: true }) !== null
      ) {
        this.pushDiag(requiresDynamicTypeDiag(this.checker.typeToString(type), locOf(node)));
        throw new PoisonError();
      }
      this.pushDiag(indexSignatureTypeDiag(this.checker.typeToString(type), locOf(node)));
      throw new PoisonError();
    }
    // Package-declared types in a STATIC build: name the package, not the
    // type — the per-package requires-dynamic diagnostic (and the coverage
    // report's one-line-per-package attribution). Under --dynamic these
    // types map to jsval, so reaching here means the type is genuinely
    // unrepresentable (a jsval union arm, a jsval array element) — the
    // generic type message tells that story better.
    if (!this.engine) {
      const pkg = this.npmPackageOf(widened);
      if (pkg) {
        this.pushDiag(requiresDynamicPackageDiag(pkg, locOf(node)));
        throw new PoisonError();
      }
    }
    // A type that keeps a GENERIC call signature (`<T>(x: T) => T` slots,
    // stored generic functions, higher-order-generic call results): the
    // pointed monomorphization message instead of the recitation. Union
    // arms count — a `(<T>(x: T) => T) | undefined` slot is the same
    // story through its callable arm. After the package check: a
    // package-declared generic signature stays the package's story.
    {
      const parts = widened.isUnionType() ? widened.getTypes() : [widened];
      if (
        parts.some((p) =>
          this.checker.getCallSignatures(p).some((s) => (s.typeParameters?.length ?? 0) > 0),
        )
      ) {
        this.pushDiag(genericSignatureTypeDiag(this.checker.typeToString(type), locOf(node)));
        throw new PoisonError();
      }
    }
    // A type the DYNAMIC mapping accepts (`any[]`, records/functions with
    // `any`-typed members, .d.ts-declared shapes whose values are island
    // handles): the honest per-site story is the dynamic-family choice, not
    // the supported-types recitation — proved by re-running mapType with
    // `dynamic: true`, never guessed from the type text. Probing is safe
    // here: a diagnostic means this build already failed, so anything the
    // probe interns or registers on the way is never emitted. Checked LAST
    // so every more specific story above (island ambients, index
    // signatures, per-package attribution, generic signatures) keeps its
    // own fence class. Bare `any` is excepted: unsupportedTypeDiag's own
    // SC2011 arm tells that story with the stronger stay-static remedy
    // ('unknown' + a checked cast).
    if (
      !this.engine &&
      !(widened.flags & ts.TypeFlags.Any) &&
      this.mapTypeAt(widened, node, { ...this.typeCtx, dynamic: true, engine: true }) !== null
    ) {
      this.pushDiag(requiresDynamicTypeDiag(this.checker.typeToString(type), locOf(node)));
      throw new PoisonError();
    }
    // STANDARD-LIBRARY nominal provenance, decided once: interface/class
    // declarations in the lib's own files (Date, ArrayBuffer, WeakMap, the
    // iterator/constructor interfaces). Such types report the SC2020 story
    // below — the same one the index-signature-carrying lib types above
    // tell — rather than an overload/record claim no user can act on.
    const stdlibOwnSym = widened.getSymbol();
    const stdlibNominal =
      stdlibOwnSym !== undefined &&
      this.checker.declarationsOf(stdlibOwnSym).some(
        (d) =>
          (ts.isInterfaceDeclaration(d) || ts.isClassDeclaration(d)) &&
          this.isStdlibFile(d.getSourceFile()),
      );
    // OVERLOADED call signatures (SC2007) — after the generic branch, so a
    // generic overload set keeps the monomorphization story: a value of a
    // multi-signature type has no single compiled signature to hold.
    if (!stdlibNominal && this.checker.getCallSignatures(widened).length > 1) {
      this.pushDiag(overloadedSignatureTypeDiag(this.checker.typeToString(type), locOf(node)));
      throw new PoisonError();
    }
    // An array-extending interface this tier refuses names its reason.
    {
      const why = arrayIfaceRefusal(widened, { checker: this.checker, isStdlibFile: this.isStdlibFile });
      if (why !== null) {
        this.pushDiag(componentTypeDiag(this.checker.typeToString(type), why, locOf(node)));
        throw new PoisonError();
      }
    }
    // INTERSECTIONS that resolved to no lowering (SC2008). The ones that
    // compile never get here: member intersections intern through the
    // record path, callable hybrids map to '%call' records, and pinned
    // mixin instantiations resolve by chain structure.
    if (widened.isIntersectionType()) {
      this.pushDiag(intersectionTypeDiag(this.checker.typeToString(type), locOf(node)));
      throw new PoisonError();
    }
    // SUPPORTED shapes over a component outside its slot (SC2009): the
    // Map/Set domains, array/tuple elements, union arms, function
    // parameters/returns. The container is not the blocker — name the
    // component instead of reciting the supported set. Checked BEFORE the
    // lib claim so Map/Set/Promise instantiation failures keep their
    // component story (describeComponentBlocker always answers for those
    // heads).
    {
      const detail = describeComponentBlocker(widened, this.typeCtx);
      if (detail !== null) {
        this.pushDiag(componentTypeDiag(this.checker.typeToString(type), detail, locOf(node)));
        throw new PoisonError();
      }
    }
    // STANDARD-LIBRARY nominal types with no lowering at all: the SC2020
    // story, naming the type — and for the families with a WHY, the same
    // pointed reason the identifier/constructor chokepoints teach.
    if (stdlibNominal) {
      const intlHint =
        "Intl formatter values have no representation — the COMPOSED en-US forms lower: " +
        'new Intl.NumberFormat("en-US").format(x) and x.toLocaleString("en-US") with default options; ' +
        "the rest is ICU locale data the binary does not carry";
      const typeHints: Record<string, string | undefined> = {
        ArrayBuffer:
          "no free-standing ArrayBuffer value exists — typed arrays own their storage " +
          "(new Uint8Array(n) allocates; new Uint8Array(new ArrayBuffer(n)) erases the buffer into the view)",
        SharedArrayBuffer:
          "no shared-memory threads exist in a compiled program — Uint8Array is the byte storage",
        NumberFormat: intlHint,
        DateTimeFormat: intlHint,
        DurationFormat: intlHint,
        PluralRules: intlHint,
        Collator: intlHint,
        ListFormat: intlHint,
        RelativeTimeFormat: intlHint,
        Segmenter: intlHint,
        DisplayNames: intlHint,
      };
      this.pushDiag(
        noLoweringDiag(this.checker.typeToString(type), locOf(node), typeHints[stdlibOwnSym?.name ?? ""]),
      );
      throw new PoisonError();
    }
    // USER record shapes blocked by ONE member (SC2009's record arm):
    // name the member and its type.
    {
      const detail = describeRecordMemberBlocker(widened, this.typeCtx);
      if (detail !== null) {
        this.pushDiag(componentTypeDiag(this.checker.typeToString(type), detail, locOf(node)));
        throw new PoisonError();
      }
    }
    this.pushDiag(unsupportedTypeDiag(this.checker.typeToString(type), locOf(node)));
    throw new PoisonError();
  },

  /** The lib fence (SC2020): a reached use of standard-library surface
   * nothing lowers. Poisons the statement like every other rejection.
   * `sym`, when given, picks the wording: surface declared only by the
   * adopted @types/node is blamed at @types/node. */
  noLowering(surface: string, node: ts.Node, hint?: string, sym?: ts.Symbol | null): never {
    const d = noLoweringDiag(surface, locOf(node), hint, this.nodeTypesOnlySymbol(sym));
    // R2 (S129): surface a stub builtin declares (a member of its types)
    // is only reached through a value a stub touch produced.
    this.pushDiag(stubDiagFor(this, sym, node, d) ?? d);
    throw new PoisonError();
  },

  stdlibMemberFence(access: ts.PropertyAccessExpression): void {
    return stdlibMemberFence(this, access);
  },

  fileMentionsErrProto(sf: ts.SourceFile): boolean {
    let hit = this.errProtoFiles.get(sf);
    if (hit === undefined) {
      // (review: the bracket and template spellings too)
      hit = /\b(Error|String|Number|Boolean)\s*(\.\s*prototype\b|\[\s*["'`]prototype["'`]\s*\])/.test(sf.text);
      this.errProtoFiles.set(sf, hit);
    }
    return hit;
  },

  fileMentionsOwnSymbols(sf: ts.SourceFile): boolean {
    let hit = this.ownSymbolsFiles.get(sf);
    if (hit === undefined) {
      hit = sf.text.includes("getOwnPropertySymbols");
      this.ownSymbolsFiles.set(sf, hit);
    }
    return hit;
  },
} satisfies ThisType<Lowerer> & PartMethods;

declare module "../lowerer.js" {
  interface Lowerer {
    oneWorldDiag: (typeof lwDiagnosticsPart)["oneWorldDiag"];
    pushDiag: (typeof lwDiagnosticsPart)["pushDiag"];
    pushDiagRaw: (typeof lwDiagnosticsPart)["pushDiagRaw"];
    dynExitGate: (typeof lwDiagnosticsPart)["dynExitGate"];
    refuse115: (typeof lwDiagnosticsPart)["refuse115"];
    unsupported: (typeof lwDiagnosticsPart)["unsupported"];
    anyOpFence: (typeof lwDiagnosticsPart)["anyOpFence"];
    anyOrigin: (typeof lwDiagnosticsPart)["anyOrigin"];
    badType: (typeof lwDiagnosticsPart)["badType"];
    noLowering: (typeof lwDiagnosticsPart)["noLowering"];
    stdlibMemberFence: (typeof lwDiagnosticsPart)["stdlibMemberFence"];
    fileMentionsErrProto: (typeof lwDiagnosticsPart)["fileMentionsErrProto"];
    fileMentionsOwnSymbols: (typeof lwDiagnosticsPart)["fileMentionsOwnSymbols"];
  }
}
