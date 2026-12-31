/* mapRecordTypeInner: an object type → its record shape (members, slots,
 * provenance checks), the walk that runs it in a hook frame, and the
 * mapped-shape and generic-callable-member tests it shares with the
 * blocker descriptions. */
import { foreignDtsDecl, isProgramOwnedDtsDecl } from "./program-dts.js";
import * as ts from "../ts7/adapter.js";
import {
  type IrType,
  arrayOf,
  canMarshalIntoIsland,
  DYN,
  F64,
  funcOf,
  isSupportedIndexValue,
  isUnitType,
  JSVAL,
  STRING,
  typeEquals,
  typeKey,
  UNDEFINED_T,
  VOID,
  accessorSlotProp,
} from "../../ir/nodes.js";
import { isJsSourceFile } from "../program.js";
import { ITERATOR_SLOT, isIteratorMember, iteratorSlotType } from "./iterator-slot.js";
import { constAssertedEmptyArrayProp } from "./const-assertion.js";
import { dualSlotFields } from "./dual-members.js";
import { contextResolutions, mapRecordStack, mapType } from "./map-type.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { isNodeOptionRecordType, isNodeOptionMember, nodeOptionMemberSlot, slotOfMember } from "./node-options.js";
import { isCjsExportLiteral } from "./provenance.js";
import { indexTargetShape } from "./index-target-shape.js";
import { keyedIndexShape } from "./keyed-index.js";
import { inSpreadOrder, spreadLiteralOf } from "./spread-key-order.js";
import { hookDepth, frameHookDepth } from "./record-groups.js";
import { closedSlotType } from "./sole-literal.js";
import { esOwnKeyOrder, unitOnlyUnion, isUnitOnlyTsType } from "./type-queries.js";
import { unitSlotType } from "./thenable-slot.js";

/** True for MAPPED-type results — `Partial<Config>`, `Record<"a", n>`,
 * whatever `Pick`/`Omit` reduce to. Their shape is computed by the checker,
 * not declared anywhere: the only declaration behind them is the utility
 * type's `{ [P in keyof T]: ... }` machinery in lib.es5.d.ts. */
export function isMappedShape(t: ts.Type): boolean {
  return (
    (t.flags & ts.TypeFlags.Object) !== 0 &&
    ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped) !== 0
  );
}

/** The record path's provenance fence. Declared shapes (object literals,
 * interfaces, type literals) must come from user code, never a .d.ts — the
 * empty ambient interfaces (Object, Function, Boolean, ...) exist only to
 * satisfy tsc and must not become zero-field records. Checker-COMPUTED
 * shapes (mapped-type results, intersections) have no user declaration to
 * point at: mapped types pass here and get per-MEMBER provenance in the
 * field walk instead; an intersection passes when every part is itself an
 * ordinary provenance-passing object type (class parts keep their nominal
 * identity and never flatten into a struct). */
function recordProvenanceOk(t: ts.Type, checker: ts.TypeChecker, ctx: TypeMapperCtx): boolean {
  if (t.isIntersectionType()) {
    return t.getTypes().every(
      (part) => {
        const partSym = part.getSymbol();
        return (part.flags & ts.TypeFlags.Object) !== 0 &&
          !(partSym && partSym.flags & ts.SymbolFlags.Class) &&
          checker.getCallSignatures(part).length === 0 &&
          checker.getConstructSignatures(part).length === 0 &&
          recordProvenanceOk(part, checker, ctx);
      },
    );
  }
  if (isMappedShape(t)) return true;
  const tSym = t.getSymbol();
  const decls = tSym ? checker.declarationsOf(tSym) : undefined;
  if (!decls || decls.length === 0) return false;
  return !decls.some((d) => foreignDtsDecl(d, ctx));
}

/** A GENERIC-callable member type (`m<T>(x: T): T` / `f: <T>(x: T) => T` in
 * an object type): pure function-shaped — call signatures only, every one
 * carrying its own type parameters — with no data properties, no construct
 * signatures, no index signatures. Such members are EXCLUDED from record
 * shapes instead of failing them: no single closure slot can hold a generic
 * function, so the shape keeps its data fields and calls of the member
 * monomorphize per call site against the defining declaration (see
 * lowering/calls/generic-fn-bindings.ts, lowerObjLitGenericMethodCall). Node's JSON.stringify drops
 * function-valued properties, so serialization of the shape stays exact;
 * Object.keys over such a shape omits the member (a pin — every excluded
 * member is a function the key walk would name). */
export function isGenericCallableMemberType(t: ts.Type, checker: ts.TypeChecker): boolean {
  const sigs = checker.getCallSignatures(t);
  if (sigs.length === 0 || !sigs.every((s) => s.getTypeParameters().length > 0)) return false;
  return (
    checker.getConstructSignatures(t).length === 0 &&
    checker.getPropertiesOfType(t).length === 0 &&
    checker.getIndexInfosOfType(t).length === 0
  );
}

/** The computed pieces of a record shape mapRecordTypeInner hands back for
 * the OUTER frame to intern — or, when a back-reference minted a recursive
 * placeholder for the type mid-construction, to finalize INTO that
 * placeholder (the named-recursive-shape knot). */
export interface RecordShapeParts {
  fields: { name: string; type: IrType; optional?: true; internal?: true }[];
  indexValue?: IrType;
  declaredOrder?: string[];
  memberOrder?: string[];
  literalKeys?: true;
  /** declaredOrder is the order a spread literal creates its keys in
   * (inSpreadOrder; ShapeRegistry.spreadOrdered) */
  spreadOrder?: true;
}

/** mapRecordType's walk of a record type not on the stack. */
export function mapRecordTypeWalk(widened: ts.Type, ctx: TypeMapperCtx, sensitivityAtEntry: number): IrType | null {
  const { shapes } = ctx;
  shapes.inProgress.add(widened);
  mapRecordStack.push(widened);
  frameHookDepth.set(widened, hookDepth);
  try {
    const inner = mapRecordTypeInner(widened, ctx);
    if (inner === null) return null; // a pending placeholder, if minted, stays unfinalized (prunes as unreachable)
    if (!("fields" in inner)) {
      // A whole-type answer (the jsval/dyn absorbs, the header-family
      // canonical shape). If a back-reference minted a placeholder for
      // this very type meanwhile, the two answers disagree — fence rather
      // than leave references to a shape that is not this type's mapping.
      if (shapes.recursivePending(widened) && inner.kind !== "jsval" && inner.kind !== "dyn") return null;
      return inner;
    }
    if (inner.indexValue === undefined && !shapes.recursivePending(widened) && !isNodeOptionRecordType(widened, ctx)) {
      const target = indexTargetShape(widened, inner.fields, ctx);
      if (target !== null) return target;
    }
    if (shapes.recursivePending(widened)) {
      // The knot closed through this shape. Context-sensitive frames
      // (generic type parameters, mixin instantiations) cannot intern by
      // checker-type identity — fence recursive generic-open shapes.
      if (contextResolutions !== sensitivityAtEntry) return null;
      return {
        kind: "record",
        shapeId: shapes.finalizeRecursive(widened, inner.fields, inner.indexValue, inner.declaredOrder, inner.memberOrder, inner.literalKeys, inner.spreadOrder),
      };
    }
    return { kind: "record", shapeId: shapes.intern(inner.fields, false, inner.indexValue, inner.declaredOrder, inner.memberOrder, inner.literalKeys, inner.spreadOrder) };
  } finally {
    shapes.inProgress.delete(widened);
    mapRecordStack.pop();
    frameHookDepth.delete(widened);
  }
}

export function mapRecordTypeInner(widened: ts.Type, ctx: TypeMapperCtx): IrType | RecordShapeParts | null {
  const { checker, shapes } = ctx;
  if (checker.getConstructSignatures(widened).length > 0) return null;
  if (checker.isTupleType(widened) || checker.isArrayLikeType(widened)) return null;
  // ENUM OBJECTS (`typeof e` — the enum used as a first-class value) look
  // exactly like a number-keyed hybrid (member fields + the reverse-map
  // index signature), but the VALUE has no lowering: an enum identifier in
  // value position resolves to nothing. Mapping the type would strand the
  // reference sites, so the enum-object type stays unmapped and badType
  // names the construct.
  const widenedSym = widened.getSymbol();
  if (widenedSym !== undefined && (widenedSym.flags & ts.SymbolFlags.Enum) !== 0) return null;
  // An index signature maps to a hybrid shape: declared fields keep
  // struct slots, undeclared keys ride the shape's overflow map, valued
  // uniformly by the signature's value type (`unknown` → dyn — a model-pricing table's
  // ModelPricing; `Record<string, T>` resolves here too, declared-field-
  // free). STRING and NUMBER key domains both compile — JS object keys ARE
  // strings (`o[1]` reads `o["1"]`), so a number-keyed signature is the
  // same string-keyed store with every access canonicalized through the
  // JS-exact number formatter (the access lowerings own that step). The
  // `string & {}` key — the special-intersection idiom mapped types use to
  // keep a literal-key union wide (`Record<(string & {}) | "left", T>`) —
  // is a string key: every part is string-flavored or the empty refinement.
  // BOTH signatures at once (string + number) collapse into the one store
  // when their value types intern identically (tsc requires only
  // assignability; unequal slots would need a per-key answer the store
  // cannot give). The value domain is the overflow store's
  // (isSupportedIndexValue): the map-value kinds plus 'unknown', functions
  // (the command-registry pattern), Maps/Sets, and nested index-signature
  // records; everything else stays unmapped.
  let indexValue: IrType | undefined;
  const indexInfos = checker.getIndexInfosOfType(widened);
  if (indexInfos.length > 0) {
    const stringKey = (k: ts.Type): boolean =>
      (k.flags & ts.TypeFlags.String) !== 0 ||
      (k.isIntersectionType() &&
        k.getTypes().every(
          (p) =>
            (p.flags & ts.TypeFlags.String) !== 0 ||
            ((p.flags & ts.TypeFlags.Object) !== 0 &&
              checker.getPropertiesOfType(p).length === 0 &&
              checker.getCallSignatures(p).length === 0 &&
              checker.getConstructSignatures(p).length === 0 &&
              checker.getIndexInfosOfType(p).length === 0),
        ));
    if (indexInfos.length > 2) return null;
    let v: IrType | null = null;
    for (const info of indexInfos) {
      if (!stringKey(info.keyType) && !(info.keyType.flags & ts.TypeFlags.Number)) return null;
      const iv = slotOfMember(info.valueType, mapType(info.valueType, ctx), ctx);
      // A jsval-valued signature absorbs the shape: `Record<string,
      // JSONValue>` (a package's own JSON alias) and `Record<string, any>`
      // are one island object — the overflow map has no handle slot, and
      // island objects hold arbitrary engine values natively.
      if (iv?.kind === "jsval") return JSVAL;
      if (!iv || !isSupportedIndexValue(iv)) return null;
      if (v !== null && !typeEquals(v, iv)) return null;
      v = iv;
    }
    indexValue = v!;
  }
  // The HEADER-FAMILY canonicalization: an index-signature shape whose
  // slot carries a `string[]` arm (alongside string/number/undefined —
  // nothing else) is the http header world: @types/node's
  // IncomingHttpHeaders and OutgoingHttpHeaders both declare ~60 OPTIONAL
  // well-known members over a Dict slot, and every literal SPREAD of them
  // (`{ ...req.headers, host }`) inherits those phantom members — struct
  // slots they are not; they are well-known KEYS of the slot. All such
  // shapes intern as ONE pure index-signature record over the canonical
  // OUTGOING slot `number | string | string[] | undefined` (numbers join
  // type-level only — parsed header values are strings), provided every
  // declared member's type fits inside the slot. Identical shapes make
  // the proxy's forwarded-header build (`{ ...req.headers }` into an
  // outgoing literal) a plain copy instead of an arm-wise re-tag the
  // merge machinery cannot do.
  if (indexValue?.kind === "union") {
    const slotDef = ctx.unions.get(indexValue.unionId);
    const armOk = (a: IrType): boolean =>
      a.kind === "f64" || a.kind === "string" || a.kind === "undefinedT" ||
      (a.kind === "array" && a.elem.kind === "string");
    if (
      slotDef !== undefined &&
      slotDef.arms.some((a) => a.kind === "array" && a.elem.kind === "string") &&
      slotDef.arms.every(armOk)
    ) {
      const armsRaw = [F64, STRING, arrayOf(STRING), UNDEFINED_T];
      armsRaw.sort((a, b) => (typeKey(a) < typeKey(b) ? -1 : 1));
      const canonical: IrType = { kind: "union", unionId: ctx.unions.intern(armsRaw) };
      const fits = (t: IrType | null): boolean => {
        if (!t) return false;
        if (t.kind === "union") {
          const def = ctx.unions.get(t.unionId);
          return def !== undefined && def.arms.every(armOk);
        }
        return armOk(t);
      };
      if (checker.getPropertiesOfType(widened).every((p) => fits(mapType(checker.getTypeOfSymbol(p), ctx)))) {
        return { kind: "record", shapeId: shapes.intern([], false, canonical, []) };
      }
    }
  }
  // Provenance keeps LIB type worlds out — but a PURE string index
  // signature with no declared members is structurally Record<string, V>
  // wherever it is declared (the lib's Object.fromEntries return type
  // `{ [k: string]: T }` — a data shape, not an API surface). Members, if
  // any, still walk the per-member provenance below.
  const pureIndexShape = indexValue !== undefined && checker.getPropertiesOfType(widened).length === 0;
  // The ANONYMOUS empty object type (`var v: {}` — the checker's shared
  // `{}` intrinsic carries a declaration-less `__type` symbol, so
  // declaration provenance has nothing to inspect): structurally the empty
  // record. tsc admits ANY non-nullish assignment into a `{}` slot;
  // non-record values fence at their assignment site (the exact-shape
  // stance), records of other shapes at theirs — the declaration itself is
  // representable.
  const anonSym = widened.getSymbol();
  const anonymousEmpty =
    (anonSym === undefined || checker.declarationsOf(anonSym).length === 0) &&
    !widened.isIntersectionType() &&
    indexValue === undefined &&
    checker.getPropertiesOfType(widened).length === 0;
  // Node option records (NODE_OPTION_RECORDS) are data shapes by contract.
  const optionRecord = isNodeOptionRecordType(widened, ctx);
  if (!recordProvenanceOk(widened, checker, ctx) && !pureIndexShape && !anonymousEmpty && !optionRecord) return null;
  // A program string-index shape whose named members all fit its index value is
  // one plain keyed object (keyed-index.ts).
  const keyed = keyedIndexShape(widened, indexValue, ctx);
  if (keyed !== null) return keyed;
  // Checker-computed shapes (no user declaration) need two extra fences in
  // the member walk below; see the comments there.
  const computed = widened.isIntersectionType() || isMappedShape(widened);
  {
    // SEMANTICS.md S161: a prototype literal's interface is its data. Its
    // methods live on the literal (proto-literal.ts), behind the record's
    // hidden prototype id, so they take no field.
    const proto = widenedSym === undefined || computed ? undefined : ctx.protoLiterals?.ofIface(widenedSym);
    // (a spread literal's in the order Node creates them, GH #633)
    const props = inSpreadOrder(widened, checker.getPropertiesOfType(widened), checker).filter((p) => proto === undefined || !proto.methods.has(p.name));
    // A computed shape with NO members is not a real empty record: inside a
    // generic body `Partial<T>` resolves to no members at all (keyof T is
    // still unknown there) — interning `{}` would be silently wrong. The
    // degenerate empties (`Partial<{}>`, `Omit<C, keyof C>`) go with it.
    // An INDEX-SIGNATURE shape is exempt: `Record<string, T>` legitimately
    // has zero declared members — the signature is the shape.
    if (computed && props.length === 0 && !indexValue) return null;
    // A DECLARED empty object type — `{}` (spelled or the checker's shared
    // intrinsic), `interface Empty {}` — is tsc's TOP type over non-nullish
    // values: every number, string, record, array, function, or class
    // instance is assignable into the slot, so the exact-record stance
    // cannot hold it. It lowers like `unknown` (the dyn), the same rule
    // as `object` and the lib's `Object`: assignments convert at the site
    // (sources outside the checked-dynamic tree fence there, exactly as unknown does), reads
    // narrow back out through the same checked casts. The type INFERRED
    // from an empty object literal (`const o = {}`) stays the empty record
    // — it describes a value the program built, not an annotation that
    // admits everything — and computed empties (`Partial<T>` in a generic
    // body) returned null above. Empty shapes WITH an index signature
    // (`Record<string, T>`) are not empty: the signature is the shape.
    if (
      props.length === 0 &&
      indexValue === undefined &&
      checker.getCallSignatures(widened).length === 0 &&
      checker.getConstructSignatures(widened).length === 0 &&
      !(anonSym !== undefined && checker.declarationsOf(anonSym).some((d) => ts.isObjectLiteralExpression(d)))
    ) {
      return DYN;
    }
    if (
      ctx.es5EmptyDyn === true &&
      checker.getCallSignatures(widened).length === 0 && checker.getConstructSignatures(widened).length === 0 &&
      anonSym !== undefined && checker.declarationsOf(anonSym).length > 0 &&
      // GH #213: a CommonJS module's namespace (`const m = require("./x.js")`,
      // the symbol declared by the source file itself) is not an object
      // the program built: the module machinery owns it (`m.k` resolves
      // to the exporter's binding), so it keeps its record.
      (anonSym.flags & (ts.SymbolFlags.ValueModule | ts.SymbolFlags.NamespaceModule)) === 0 &&
      !checker.declarationsOf(anonSym).some((d) => ts.isSourceFile(d)) &&
      // the JavaScript of an npm package compiled statically (--npm-static):
      // (the program's own JavaScript keeps its records, an empty one aside)
      checker.declarationsOf(anonSym).every((d) => /\.[cm]?jsx?$/.test(d.getSourceFile().fileName) && (props.length === 0 || d.getSourceFile().fileName.includes("/node_modules/")) && !isCjsExportLiteral(d)) &&
      // only a literal whose members a dynamic object can hold as they are
      // (a class instance, a Map, a RegExp member keeps the record: making
      // it dynamic would change what an unrelated program prints)
      props.every((p) => {
        if (p.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) return false;
        const m = mapType(checker.getTypeOfSymbol(p), ctx);
        return m !== null && (m.kind === "jsval" || m.kind === "dyn" || m.kind === "func" ||
          canMarshalIntoIsland(m, (id) => ctx.shapes.settled(id), (id) => ctx.unions.get(id)));
      })
    ) {
      return ctx.sharedDynamic === true ? JSVAL : DYN;
    }
    const fields: { name: string; type: IrType; optional?: true; internal?: true }[] = [];
    for (const p of props) {
      // `[Symbol.iterator]()`: the reserved iterator slot (iterator-slot.ts).
      // A computed shape over a lib type (`Readonly<Set<number>>`) is the
      // lib's type world, not a data shape — the per-member provenance rule
      // below, applied here too.
      if (isIteratorMember(p, ctx)) {
        const libMember = computed && checker.declarationsOf(p).some((d) => foreignDtsDecl(d, ctx));
        const slotT = indexValue === undefined && !libMember ? iteratorSlotType(p, ctx) : null;
        if (slotT === null) return null;
        fields.push({ name: ITERATOR_SLOT, type: slotT, internal: true });
        continue;
      }
      if (p.flags & (ts.SymbolFlags.GetAccessor | ts.SymbolFlags.SetAccessor)) {
        // OBJECT-LITERAL get/set accessors (TS sources): the property has
        // no data slot — the shape carries reserved closure fields instead
        // (`%get:x` invoked per read, `%set:x` per write; see
        // accessorSlotProp in ir/nodes.ts). Type-literal and interface
        // accessor MEMBERS map the same way so accessor records cross
        // annotated boundaries (`function f(p: { get x(): number })`) —
        // tsc lets a plain DATA property satisfy such a member, but the
        // exact-shape stance turns that into a loud shape-mismatch fence
        // at the literal, never a silent split. JS-file literals keep
        // their existing paths (the CJS export-table narrowing and the
        // checked-dynamic fallback), and .d.ts declarations stay out with
        // the rest of the lib's type worlds.
        const decls = checker.declarationsOf(p);
        const getDecl = decls.find((d) => ts.isGetAccessorDeclaration(d));
        const setDecl = decls.find((d) => ts.isSetAccessorDeclaration(d));
        const accessorOwned =
          decls.length > 0 &&
          decls.every(
            (d) =>
              (ts.isGetAccessorDeclaration(d) || ts.isSetAccessorDeclaration(d)) &&
              d.parent !== undefined &&
              (ts.isObjectLiteralExpression(d.parent) ||
                ts.isInterfaceDeclaration(d.parent) ||
                d.parent.kind === ts.SyntaxKind.TypeLiteral) &&
              (!d.getSourceFile().isDeclarationFile || isProgramOwnedDtsDecl(d, ctx)) &&
              // JS-file literals keep their paths — except, on the WasmGC
              // lanes, an npm package's own literal (@clack/prompts'
              // spinner result `{ start, …, get isCancelled() {} }`): its
              // accessor slots are the TS literal's.
              (!isJsSourceFile(d.getSourceFile()) ||
                (ctx.sharedDynamic === true && d.getSourceFile().fileName.includes("/node_modules/") && ts.isObjectLiteralExpression(d.parent))),
          );
        if (!accessorOwned || (!getDecl && !setDecl)) return null;
        // Symbol-keyed accessors have no foldable literal name to fill at
        // the literal — no slot to make.
        if (p.name.startsWith("__@")) return null;
        // An index-signature shape stores accessor NAMES nowhere the keyed
        // read/walk machinery can answer (the overflow would miss where
        // Node dispatches the getter) — those shapes stay unmapped.
        if (indexValue !== undefined) return null;
        let readT: IrType | null = null;
        if (getDecl) {
          readT = mapType(checker.getTypeOfSymbol(p), ctx);
          if (readT === null || readT.kind === "jsval") return null;
        }
        let writeT: IrType | null = null;
        if (setDecl) {
          const param = (setDecl as ts.SetAccessorDeclaration).parameters[0];
          if (!param) return null;
          writeT = mapType(checker.getTypeAtLocation(param), ctx);
          // A void/unit-typed write slot has no value form; DIVERGENT
          // getter/setter types stay out too (one property, one type —
          // the class-accessor stance).
          if (writeT === null || writeT.kind === "void" || writeT.kind === "jsval" || isUnitType(writeT)) return null;
          if (readT !== null && typeKey(readT) !== typeKey(writeT)) return null;
        }
        if (readT !== null || getDecl) fields.push({ name: `%get:${p.name}`, type: funcOf([], readT ?? VOID) });
        if (writeT !== null) fields.push({ name: `%set:${p.name}`, type: funcOf([writeT], VOID) });
        continue;
      }
      // Computed shapes carry provenance per MEMBER: a utility type over a
      // lib interface (`Readonly<Date>`) is still the lib's type world, not
      // a data shape. Synthesized members (a literal-key Record's) have no
      // declarations and pass, and so do members a compiled package's
      // declared surface declares (its mirror, SEMANTICS.md S133 — the
      // program's vocabulary, like recordProvenanceOk's rule: picocolors'
      // `Colors & { createColors }`).
      const optionMember = isNodeOptionMember(p, ctx);
      if (
        computed && !optionMember &&
        checker.declarationsOf(p).some((d) => foreignDtsDecl(d, ctx))
      ) {
        return null;
      }
      // A phantom field holds only undefined, whatever its type argument.
      if (ctx.phantoms?.has(p.name) === true) {
        const decls = checker.declarationsOf(p);
        if (decls.length > 0 && decls.every((d) => ts.isPropertySignature(d) && d.postfixToken?.kind === ts.SyntaxKind.QuestionToken)) {
          fields.push({ name: p.name, type: unitOnlyUnion(ctx.unions), optional: true });
          continue;
        }
      }
      const fieldTs = checker.getTypeOfSymbol(p);
      const optionSlot = optionMember ? nodeOptionMemberSlot(p.name, ctx) : null;
      if (optionSlot !== null) {
        fields.push({ name: p.name, type: optionSlot, ...((p.flags & ts.SymbolFlags.Optional) !== 0 ? { optional: true as const } : {}) });
        continue;
      }
      // GENERIC-callable members leave the shape (no single closure slot
      // can hold them — see isGenericCallableMemberType): the shape keeps
      // its data fields, and calls of the member monomorphize per call
      // site against the defining object literal's declaration.
      // One literal's plain function implements it: a closed slot
      // (sole-literal.ts; only in the lowering that follows a refusal).
      if (isGenericCallableMemberType(fieldTs, checker)) {
        const slot = indexValue === undefined ? (closedSlotType(p, ctx) ?? ctx.soleLiterals?.own.keptSlotOf(p) ?? null) : null;
        if (slot === null) continue;
        fields.push({ name: p.name, type: slot });
        if (ctx.dualMembers?.isDual(p) === true) fields.push(...dualSlotFields(p.name, slot));
        continue;
      }
      // (A member whose one function takes parameters of its own types:
      // sole-member.ts.)
      let pt = (indexValue === undefined ? ctx.soleLiterals?.own.slotOf(p) : null) ?? mapType(fieldTs, ctx);
      // tsgo PANICS computing `readonly []` through the symbol-type query
      // (the TupleType conversion — the facade's panic fence answers
      // `any`), which would absorb the whole shape into the dynamic tier.
      // The declaration pins the truth syntactically: a property whose
      // initializer is an EMPTY array literal inside a const assertion IS
      // the empty tuple — map it exactly as the tuple branch does (the
      // unit-element array; see the `[] as const` rule there).
      if ((pt === null || pt.kind === "jsval") && (fieldTs.flags & ts.TypeFlags.Any) !== 0 && constAssertedEmptyArrayProp(p, ctx)) {
        pt = arrayOf(unitOnlyUnion(ctx.unions));
      }
      // Unit-only FIELDS (`{ msg?: undefined }` — the discriminated-union
      // absent-field idiom — and `{ p: undefined }` spellings): the
      // unit-only union. The runtime value is the interned unit, JSON
      // omits the undefined arm exactly like an omitted optional.
      if (pt?.kind === "void" && isUnitOnlyTsType(fieldTs)) pt = unitSlotType(ctx, fieldTs, { field: p.name });
      // dyn FIELDS map now (`{ v: unknown }`, `[string, unknown]` tuples):
      // the slot carries a dyn value exactly like an `unknown`-valued
      // overflow entry — same RC adapters, same dynFrom conversion on the
      // way in, same checked casts on the way out. (JSON.stringify of a
      // dyn-field-bearing shape keeps its fence: jsonSafe stays false.)
      if (!pt || pt.kind === "void") return null;
      // A DATA property spelled like a reserved accessor slot (`{ "%get:x":
      // v }` — a string-literal key): mapping it would collide with the
      // accessor dispatch, so the shape stays unmapped.
      if (accessorSlotProp(p.name) !== null) return null;
      // A bare jsval FIELD absorbs the record: shapes have no handle slot
      // (the IR forbids jsval fields — no JSON story), while an island
      // OBJECT holds engine values natively — `{ model: gateway(id),
      // prompt }` is one island object, built field by field (jsval
      // members as the same handle, static members marshaled). jsval-
      // BEARING composite fields (`content: any[]`) keep their static
      // shape — the lift covers them.
      pt = slotOfMember(fieldTs, pt, ctx);
      if (pt.kind === "jsval") return JSVAL;
      fields.push({ name: p.name, type: pt, ...((p.flags & ts.SymbolFlags.Optional) !== 0 ? { optional: true as const } : {}) });
      // A DUAL member (dual-members.ts) also carries its closure slots.
      if (indexValue === undefined && ctx.dualMembers?.isDual(p) === true) fields.push(...dualSlotFields(p.name, pt));
    }
    // getPropertiesOfType yields DECLARATION order (interface/alias/literal
    // source order) — captured before the canonical sort so Object.keys/
    // entries/values can emit it (SEMANTICS.md 36). Two rules compose:
    // accessor slots stay out like every '%'-field (key-order surfaces
    // over accessor-carrying shapes fence by name at their lowerings),
    // and JS's own-key order applies — integer-like keys (canonical array
    // indices, from folded numeric computed keys and quoted numeric keys)
    // enumerate FIRST ascending, then string keys in insertion order
    // (OrdinaryOwnPropertyKeys) — Object.keys/JSON/inspect all read it.
    // The iterator slot is a SYMBOL key: no string-key order holds it.
    const keyed = fields.filter((f) => f.internal !== true);
    const declaredOrder = esOwnKeyOrder(keyed.filter((f) => accessorSlotProp(f.name) === null).map((f) => f.name));
    const hasAccessors = keyed.some((f) => accessorSlotProp(f.name) !== null);
    const memberOrder = hasAccessors ? [...new Set(keyed.map((f) => accessorSlotProp(f.name)?.prop ?? f.name))] : undefined;
    // GH #235: a mapped type over literal keys (`Record<"gmail" | "drive",
    // V>`, `Readonly<...>` of one) has no declaration order — the checker
    // lists its keys in the key union's order, not the order any value
    // spells them; and so does a type built from one (a rest object, a
    // spread's result), wherever a key without a declaration of its own
    // lands. Such a shape keeps each record's own order (lowering/record-order/),
    // so a literal answers its spelling, as Node does.
    const literalKeys = indexValue === undefined && keyed.length > 1 &&
      fields.every((f) => accessorSlotProp(f.name) === null) &&
      props.some((p) => checker.declarationsOf(p).length === 0);
    // GH #633: a spread literal's order is that literal's, not every
    // record's of its shape (record-order/live.ts noteContestedOrder)
    const spreadOrder = keyed.length > 1 && spreadLiteralOf(widened, checker) !== null;
    fields.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return {
      fields,
      ...(indexValue ? { indexValue } : {}),
      declaredOrder,
      ...(memberOrder ? { memberOrder } : {}),
      ...(literalKeys ? { literalKeys: true as const } : {}),
      ...(spreadOrder ? { spreadOrder: true as const } : {}),
    };
  }
}
