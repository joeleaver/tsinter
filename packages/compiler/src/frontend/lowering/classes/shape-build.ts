/* The state collectClassShapeInner's member collectors share (classes/shape-inner.ts
 * builds it before its member loop). */
import * as ts from "../../ts7/adapter.js";
import type { IrType } from "../../../ir/nodes.js";
import type { GenericFnInfo } from "../calls/generic-instances.js";
import type { EmitOverrideRec } from "../events/emit-overrides.js";
import type { ClassInfo } from "./class-info.js";
import type { collectClassShapeInner } from "./shape-inner.js";

/** collectClassShapeInner's instantiation argument (its signature documents it). */
export type ShapeInstArg = Parameters<typeof collectClassShapeInner>[3];
/** collectClassShapeInner's mixin argument (its signature documents it). */
export type ShapeMixinArg = Parameters<typeof collectClassShapeInner>[4];

/** The member collectors' shared state: collectClassShapeInner builds it once,
 * right before its member loop, from its own locals under the same names. The maps
 * and lists are the collection's accumulators, filled in member order and shared
 * by reference. `emitOverride` and `ctor` are the two the loop assigns: loop
 * collectors read and write them only as `cx.emitOverride` / `cx.ctor`, and the
 * core reads both back after the loop. */
export interface ClassShapeBuild {
  readonly decl: ts.ClassLikeDeclaration;
  readonly inst: ShapeInstArg;
  readonly mixin: ShapeMixinArg;
  readonly familyMode: boolean;
  readonly className: string;
  readonly base: ClassInfo | null;
  readonly fields: Map<string, IrType>;
  readonly symbolFields: Map<ts.Symbol, string>;
  readonly fieldOrder: ClassInfo["fieldOrder"];
  readonly methods: ClassInfo["methods"];
  readonly accessorNodes: Map<string, ts.AccessorDeclaration>;
  readonly dynRetMethods: Map<string, ts.MethodDeclaration>;
  emitOverride: EmitOverrideRec | undefined;
  ctor: ts.ConstructorDeclaration | null;
  readonly unguardedFields: { node: ts.Node; name: string; why: string }[];
  readonly paramProps: NonNullable<ClassInfo["paramProps"]>;
  readonly staticFields: ClassInfo["staticFields"];
  readonly staticMethods: NonNullable<ClassInfo["staticMethods"]>;
  readonly staticBlocks: ts.ClassStaticBlockDeclaration[];
  readonly genericMethods: Map<string, GenericFnInfo>;
  readonly genericStatics: Map<string, GenericFnInfo>;
  readonly collectGenericMember: (member: ts.MethodDeclaration | ts.PropertyDeclaration, isStatic: boolean) => void;
}
