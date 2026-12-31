/* TypeMapperCtx: what mapType needs from its caller (checker, registries,
 * class namer, type-parameter resolvers), and the resolver types. */
import * as ts from "../ts7/adapter.js";
import type { IrType } from "../../ir/nodes.js";
import { ShapeRegistry, UnionRegistry } from "./registries.js";
import type { SoleClassIndex } from "./sole-class.js";
import type { ProtoLiteralIndex } from "./proto-literal.js";
import type { SoleLiteralIndex } from "./sole-literal.js";
import type { DualMemberIndex } from "./dual-members.js";
import type { VoidPlaces } from "./thenable-slot.js";
import type { OwnModules } from "./own-modules.js";

/** ts.Type → IrType. Returns null for anything outside the supported
 * surface; the caller (badType) classifies the shape and reports the
 * matching type fence — SC2005 generic signatures, SC2006 index
 * signatures, SC2007 overloads, SC2008 intersections, SC2009 component
 * fences, SC2020 library types, SC2001 for the remainder — with
 * checker.typeToString.
 *
 * Literal types are widened FIRST (`const x = 1` has type `1`, `true` has
 * type `true`; internally `boolean` is the union `true | false`) — mapping
 * without widening is the classic bug this function exists to centralize.
 *
 * `ctx.shapes` is the Lowerer's shape registry: object types over data
 * properties intern their canonical shape there and map to
 * `{ kind: "record", shapeId }`.
 */
/** Computes the program-wide IR name for a class declaration. Injected by
 * the Lowerer so type mapping and lowering agree on qualified names in
 * multi-file programs (two files may each declare `class Point`). */
export type ClassNamer = (decl: ts.ClassLikeDeclaration) => string;

/** Resolves a type-parameter ts.Type to a concrete IR type, or null when it
 * isn't one / isn't bound. Injected by the Lowerer while it instantiates a
 * generic function body (monomorphization): inside the body the checker
 * reports the UNSUBSTITUTED types (`T`, `T[]`, `{ v: T }`), so the
 * substitution has to happen inside mapType's recursion — carried by the
 * TypeMapperCtx exactly like ClassNamer. */
export type TypeParamResolver = (t: ts.Type) => IrType | null;

/** Resolves a type-parameter ts.Type to the CHECKER type it is bound to in
 * the current instantiation, or null. The ts-level twin of
 * TypeParamResolver, needed where the IR type has already lost information
 * mapType's widening discipline drops: `T[K]` inside a generic body resolves
 * through the BOUND checker types (K's literal names the property), which no
 * IrType binding can carry. */
export type TypeParamTsResolver = (t: ts.Type) => ts.Type | null;

/** Everything mapType needs besides the type itself: the checker, the two
 * interners (owned by the Lowerer), and the Lowerer-injected hooks. Built
 * once per Lowerer and threaded through the recursion — adding a hook means
 * one new field here, not a new parameter at every call site. */
export interface TypeMapperCtx {
  checker: ts.TypeChecker;
  shapes: ShapeRegistry;
  unions: UnionRegistry;
  classNamer: ClassNamer;
  resolveTypeParam?: TypeParamResolver;
  /** The ts-level twin of resolveTypeParam (bound CHECKER types), consulted
   * only where literal identity matters — indexed accesses (`T[K]`) inside
   * generic bodies whose K is bound to a literal key. */
  resolveTypeParamTs?: TypeParamTsResolver;
  /** GENERIC program classes (monomorphization by flow): the mapping of a
   * concrete instantiation reference (`Box<number>`) — the Lowerer
   * registers/reuses the instantiation (`Box%0`) and answers its object
   * type; null when a type argument doesn't map, the cap tripped, or the
   * family never collected. Absent in checkers with no lowering attached
   * (generic instance types stay unmapped there). */
  genericClassInstance?: (decl: ts.ClassLikeDeclaration, typeRef: ts.Type) => IrType | null;
  /** MIXIN class nodes (the class inside a mixin function): one shared
   * AST node, one instantiation per call site — the node's instance type
   * resolves to the instantiation CURRENTLY collecting/lowering (`this`
   * inside members, self-referential member types), null outside any
   * mixin context (the type alone cannot name a call site). */
  mixinClassInstance?: (decl: ts.ClassLikeDeclaration) => IrType | null;
  /** MIXIN instance INTERSECTIONS (`Tagged.C & Derived` — values built
   * through a mixin result): resolved by chain structure to the unique
   * pinned instantiation they describe; null when ambiguous or when no
   * part names a mixin class node (lower-mixins.ts). */
  mixinIntersectionInstance?: (widened: ts.Type) => IrType | null;
  /** A type that is or names a `NoInfer` found no mapping (namesNoInfer in
   * ts7/no-infer.ts). */
  noInferRefused?: () => void;
  /** May a list hold Sets and Maps in this lowering (the refusal lift "list of
   * Sets or Maps", GH #1176)? Asked only where one does; a no is noted. */
  listOfCollections?: () => boolean;
  /** True for the STANDARD LIBRARY's files — the shipped ambient .d.ts or a
   * lib.*.d.ts bundled with typescript (program.isSourceFileDefaultLibrary).
   * Map/RegExp/Promise recognition needs declaration provenance: the name
   * alone proves nothing (a user's own `interface Map` maps as a record). */
  isStdlibFile: (sf: ts.SourceFile) => boolean;
  /** True for an npm package's shipped .d.ts — a declaration file under
   * node_modules that is NOT the standard library (typescript's own lib
   * files live under node_modules too). Types declared there map to jsval
   * under --dynamic: the package's implementation runs in the embedded
   * engine, so its values are island handles. */
  isNpmFile: (sf: ts.SourceFile) => boolean;
  /** The `declare module "x"` blocks whose types are the program's own
   * (own-modules.ts); absent, none are. */
  ownModules?: OwnModules;
  /** --dynamic: `any` maps to the island handle type (jsval). Off, `any`
   * stays unmapped and the requires-dynamic diagnostic fires per site. */
  dynamic: boolean;
  /** The engine is embedded (the user's --dynamic): types a package's
   * .d.ts declares map to jsval (the package's code runs in the engine).
   * Absent: same as `dynamic`. */
  engine?: boolean;
  /** One dynamic world (the WasmGC lanes, dynamic-values design §4.1):
   * `unknown` and `object` map to jsval too — the island value is the
   * only user-visible dynamic representation. */
  sharedDynamic?: boolean;
  /** The index value types (stableTypeKey) some Object.defineProperty onto
   * an index-signature record names, found by a previous lowering pass:
   * the shapes with those index values whose named members fit map to the
   * keyed representation (keyed-index.ts). */
  keyedLive?: ReadonlySet<string>;
  /** The shapes with fixed fields that map to an index record
   * (index-target-shape.ts, GH #1135), found by a previous pass. */
  indexTargets?: ReadonlySet<string>;
  /** Units U3 + U4 (lowering/objmodel/es5-analysis.ts): the program's JavaScript reaches
   * the object model, so a JavaScript empty object literal's type is a
   * dynamic object, not the empty record. */
  es5EmptyDyn?: boolean;
  es5DynSymbol?: (s: ts.Symbol) => boolean;
  /** docs/design/vue-object-model.md D1: program interfaces some `as` cast
   * targets (collected before lowering, lowering/objmodel/es5-analysis.ts). */
  castCallableIfaces?: Set<ts.Symbol>;
  /** SEMANTICS.md S133 (l): does the program's own source construct,
   * extend or implement the class this declaration declares? */
  programBuiltClassDecl?: (decl: ts.Node) => boolean;
  /** True for files the Lowerer actually compiles (its module order). A
   * class type can reach the entry through the TYPE world alone — a jsdoc
   * `typeof import('./mod')` over a module never imported at value level
   * pulls the file into the ts.Program without ever entering the lowered
   * program, so its classes never register and an object type naming one
   * would ICE the validator. Such instance types stay unmapped (null):
   * callers fence them like any other unsupported type. */
  isProgramFile: (sf: ts.SourceFile) => boolean;
  /** SEMANTICS.md S157 (sole-class.ts): which program classes implement
   * each program interface, so an interface with one implementing class
   * maps to that class. */
  soleClass?: SoleClassIndex;
  /** SEMANTICS.md S161 (proto-literal.ts): the prototype literals, so an
   * interface whose methods one of them supplies maps to its data record. */
  protoLiterals?: ProtoLiteralIndex;
  /** The data members some program literal satisfies with an accessor
   * (dual-members.ts): they keep their field and gain nullable closure
   * slots. WasmGC lanes only. */
  dualMembers?: DualMemberIndex;
  /** The interface members one object literal implements that have a closed
   * slot (sole-literal.ts). Only in the lowering that follows a refusal
   * (lowering/sole-literal-gate.ts). */
  soleLiterals?: SoleLiteralIndex;
  /** Does a value of type `from` convert into a `to` (coercibleValue)? Asked
   * of a given member's parameters (sole-member.ts). */
  converts?: (from: IrType, to: IrType) => boolean;
  /** The names of the program's phantom fields (phantom-fields.ts), in a
   * lowering that gives them one slot in every instantiation. */
  phantoms?: ReadonlySet<string>;
  /** Unit U2 (dyn-arm.ts): the dynamic type a function literal's result
   * takes on the dynamic arm (its signature's declaration), or null. Every
   * mapping of the literal's function type agrees with its lowered ABI. */
  dynArmResultType?: (decl: ts.Node) => IrType | null;
  /** The field arm (island-views/field-arm.ts): the dynamic type a
   * parameter of a viewed record's function field takes (in the field's
   * declaration and in every literal stored into it), or null. */
  dynArmParamType?: (decl: ts.ParameterDeclaration) => IrType | null;
  /** Where the program keeps what a `() => void` function gave
   * (lowering/thenables/void-places.ts). */
  voidPlaces?: VoidPlaces;
  /** Takes in each void parameter the mapping drops from the function type
   * `fn`; see VoidParameters.drop (lowering/void-loss/void-parameters.ts).
   * Only in a lowering with closed slots. */
  droppedVoid?: (parameter: ts.Symbol, fn: ts.Type, inside: ts.Symbol | undefined, alone: boolean) => void;
}
