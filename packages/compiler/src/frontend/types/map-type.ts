/* mapType: a checker type → its IR type. The entry, its depth and step
 * budgets and memo state, the main dispatch (mapTypeInner, which calls the
 * per-kind mappers of the sibling map-type-*.ts modules in order), and the
 * record-mapping driver with its recursive-group walk: every function
 * that assigns the module-level counters and flags declared here (the
 * mappers bump two counters through bumpContextResolutions and
 * bumpMapRecordBackRefs). */
import * as ts from "../ts7/adapter.js";
import { type IrType, DYN, JSVAL } from "../../ir/nodes.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";
import { isLiteralType } from "./opened-types.js";
import {
  GroupSignal,
  groupFallback,
  hookDepth,
  frameHookDepth,
  groupPending,
  groupEligible,
  isInterfaceRecord,
  declOrderKey,
  strongComponentOf,
  DISCOVER_NODE_CAP,
  DISCOVER_STEP_CAP,
  DiscoverAbort,
} from "./record-groups.js";
import { type RecordShapeParts, mapRecordTypeWalk, mapRecordTypeInner } from "./record-type.js";
import { ShapeRegistry, UnionRegistry } from "./registries.js";
import { notePassMemory } from "./pass-memory.js";
import { contextReadCount, forgetRememberedTypes, rememberedType, rememberType } from "./remembered-types.js";
import { mapCallableOrRecordType } from "./map-type-callable.js";
import { mapNodeHandleType, mapNodeStreamType } from "./map-type-node.js";
import { mapPrimitiveType } from "./map-type-primitive.js";
import { mapLibResultType, mapNodeDataRecordType } from "./map-type-stdlib-data.js";
import { mapRuntimeClassType, mapStdlibCollectionType } from "./map-type-stdlib.js";
import { mapForeignOrArrayType, mapClassType } from "./map-type-structural.js";
import { mapUnionType } from "./map-type-union.js";
import { mapUnwidenedType } from "./map-type-unwidened.js";

/** SELF-REFERENTIAL types recurse through mapType with no structural floor:
 * `function somefn() { return somefn; }` maps the return type by mapping the
 * function's own type again (the 15-stack-overflow-self-return signature),
 * and `new.target` in a class-field function expression builds the same
 * loop through the containing class. Legitimate types bottom out fast —
 * anything this deep is cyclic (or pathological), and unmappable (null) is
 * the honest answer: every call site already owns a fence or checked-dyn
 * fallback for it. */
const MAP_TYPE_MAX_DEPTH = 64;

let mapTypeDepth = 0;

/** Bumped whenever mapType resolves a type through CONTEXT-SENSITIVE hooks
 * (a generic body's type parameter, a mixin instantiation) — mappings that
 * make the same ts.Type answer differently across instantiation contexts.
 * The recursive-shape machinery keys shape identity by checker type, which
 * is sound only for context-FREE mappings: a recursive frame that observes
 * a bump between entry and exit stays fenced (recursive generic-open types
 * stay fenced instead of interning a per-context-wrong shape). */
export let contextResolutions = 0;

/** `contextResolutions++` for the mappers in the sibling map-type-*.ts
 * modules (an ES module binding is assigned only in its own module). */
export function bumpContextResolutions(): void {
  contextResolutions++;
}

/* ── the mapping step budget (rea step 11) ───────────────────────────────
 * MAP_TYPE_MAX_DEPTH bounds a mapping's depth, not its breadth: record
 * types cut a cycle only at a type ON the walk's stack (mapRecordType's
 * inProgress), so a large strongly-connected type graph — an AST's node
 * interfaces, each reaching the node union again through its fields
 * (Babel's ~250, rea's `Set<Node>`) — re-expands once per path, and the
 * paths are exponential: the compile ran for hours. One top-level mapping
 * request may take MAP_TYPE_STEP_BUDGET mapType steps; past it the request
 * throws MapTypeBudgetError (the lowerer turns it into a named SC1090 at
 * the site), and the type is remembered so every later request for it
 * refuses at once. Every mapping that finishes under the budget is
 * untouched. */
export const MAP_TYPE_STEP_BUDGET = 200_000;

let mapTypeSteps = 0;

/** Bumped at every back-reference to a record type ON the walk's stack
 * (mapRecordType's recursive knot) and at every MAP_TYPE_MAX_DEPTH cut:
 * a record mapping during which neither moved answers the same wherever
 * it is asked (see mapRecordMemo). */
let mapRecordBackRefs = 0;

/** `mapRecordBackRefs++` for mapUnionType (map-type-union.ts). */
export function bumpMapRecordBackRefs(): void {
  mapRecordBackRefs++;
}

let mapTypeDepthCuts = 0;

/** Within ONE top-level request: completed record mappings whose walk was
 * stack-, depth- and context-insensitive (no back-reference to an
 * in-progress type, no depth cut, no contextResolutions bump) — remapping
 * such a type walks the same members to the same answer, so a finite
 * shared sub-type (a DAG: a binary tree of interfaces 17 deep, a 10-way
 * fan 5 deep) maps once per request instead of once per path. Recursive
 * knots keep their own registry (recursiveShapeFor). */
const mapRecordMemo = new Map<ts.Type, { ctx: TypeMapperCtx; answer: IrType | null }>();

let mapTypeBudgetTripped = false;

/** The record types the walk is inside, outermost first (the path the
 * refusal names). */
export const mapRecordStack: ts.Type[] = [];

/** Top-level types whose mapping exceeded the budget → the path named. */
const mapTypeExhausted = new WeakMap<ts.Type, string>();

/** The record types a budget-exceeding walk was inside when it tripped →
 * the path named. A later mapping entering one refuses at once: the type
 * graph that re-expands is the same one (an AST's node interfaces reach
 * each other within a few steps), and a program in which one site refused
 * already fails its build — every other site naming it costs nothing. */
const mapRecordExhausted = new WeakMap<ts.Type, string>();

function exhausted(type: ts.Type, path: string): void {
  notePassMemory("exhausted type");
  mapTypeExhausted.set(type, path);
}

/** A mapping request exceeded MAP_TYPE_STEP_BUDGET; `path` names the
 * record types it was inside when it did. */
export class MapTypeBudgetError extends Error {
  constructor(readonly path: string) {
    super(`type mapping exceeded ${MAP_TYPE_STEP_BUDGET} steps (${path})`);
  }
}

function describeRecordStack(ctx: TypeMapperCtx): string {
  const names: string[] = [];
  for (const t of mapRecordStack) {
    const sym = t.getSymbol();
    const name = sym === undefined ? "{…}" : sym.name === "__type" || sym.name === "__object" ? "{…}" : sym.name;
    if (names[names.length - 1] !== name) names.push(name);
  }
  void ctx;
  const shown = names.length > 12 ? [...names.slice(0, 6), "…", ...names.slice(-5)] : names;
  return shown.length === 0 ? "no record type" : shown.join(" > ");
}

/** The type of the running top-level request. */
let mapTypeRoot: ts.Type | null = null;

/** Was `type` itself asked for, or a union it is a member of? */
export const isMappingRoot = (type: ts.Type): boolean =>
  mapTypeRoot === type || (mapTypeRoot?.isUnionType() === true && mapTypeRoot.getTypes().includes(type));

/** The IR type of `type`, or null where nothing maps it.
 *
 * A top-level answer is remembered for the rest of the pass, and a
 * remembered one runs none of the mapper. Anything the mapper or its helpers
 * do besides answering (register, note, mark) is then skipped, and the
 * checking mode cannot see that: a new side effect needs its own report and
 * its own row (types/remembered-types.ts). */
export function mapType(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  // Inside another type's mapping: never remembered (remembered-types.ts).
  if (mapTypeDepth !== 0) return mapTypeStep(type, ctx);
  const known = mapTypeExhausted.get(type);
  if (known !== undefined) throw new MapTypeBudgetError(known);
  const remembered = rememberedType(type, ctx, () => mapTopLevelType(type, ctx));
  if (remembered !== undefined) return remembered;
  const reads = contextReadCount();
  const backRefs = mapRecordBackRefs;
  const depthCuts = mapTypeDepthCuts;
  const answer = mapTopLevelType(type, ctx);
  // Kept only where the walk read the type alone. A recursive type's first
  // walk registers its knots; the next one finds them, and is kept.
  if (answer !== null && contextReadCount() === reads && mapRecordBackRefs === backRefs && mapTypeDepthCuts === depthCuts) {
    rememberType(type, ctx, answer);
  }
  return answer;
}

/** One top-level request, with a step budget and a record memo of its own. */
function mapTopLevelType(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  mapTypeRoot = type;
  mapTypeSteps = 0;
  mapRecordMemo.clear();
  recursiveGroupsOn = process.env.TSINTER_RECURSIVE_GROUPS !== "off";
  mapTypeBudgetTripped = false;
  mapRecordStack.length = 0;
  let answer: IrType | null;
  try {
    answer = mapTypeStep(type, ctx);
  } catch (e) {
    if (e instanceof MapTypeBudgetError) exhausted(type, e.path);
    throw e;
  }
  // A budget error something below swallowed still refuses by name: the
  // answer it left behind is a truncated walk's.
  if (mapTypeBudgetTripped) {
    const path = "the mapping was cut short";
    exhausted(type, path);
    throw new MapTypeBudgetError(path);
  }
  return answer;
}

export function mapTypeStep(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  if (discoverState !== null) {
    if (++discoverState.steps > DISCOVER_STEP_CAP) throw new DiscoverAbort();
  } else if (++mapTypeSteps > MAP_TYPE_STEP_BUDGET) {
    const first = !mapTypeBudgetTripped;
    mapTypeBudgetTripped = true;
    if (!first) throw new MapTypeBudgetError("the mapping was cut short");
    const path = describeRecordStack(ctx);
    // Types that reach these records refuse from now on, those that mapped
    // before included.
    forgetRememberedTypes();
    // (mapType tells pass-memory.ts, once the question has unwound to it.)
    for (const t of mapRecordStack) if (!mapRecordExhausted.has(t)) mapRecordExhausted.set(t, path);
    throw new MapTypeBudgetError(path);
  }
  if (mapTypeDepth >= MAP_TYPE_MAX_DEPTH) {
    // A cycle longer than the depth allowance never re-reaches a type on
    // the stack (the back-reference trigger cannot fire): the cut starts
    // the group of the innermost interface on the stack instead.
    if (recursiveGroupsOn && discoverState === null) {
      for (let i = mapRecordStack.length - 1; i >= 0; i--) {
        const t = mapRecordStack[i]!;
        if (!ctx.shapes.inProgress.has(t) || frameHookDepth.get(t) !== hookDepth) continue;
        if (groupEligible(ctx, t)) throw new GroupSignal(t);
      }
    }
    mapTypeDepthCuts++;
    return null;
  }
  mapTypeDepth++;
  try {
    // Units U3 + U4: an ES5 function's own type and its instances (and a
    // dynamically derived class) are dynamic values.
    if (ctx.es5DynSymbol !== undefined) {
      const sym = type.getSymbol();
      if (sym !== undefined && ctx.es5DynSymbol(sym)) return ctx.sharedDynamic === true ? JSVAL : DYN;
    }
    return mapTypeInner(type, ctx);
  } finally {
    mapTypeDepth--;
  }
}

/** The main dispatch: the per-kind mappers in order, each answering
 * undefined when none of its rules applies (the next one is asked then), and
 * null when the type is unmappable. */
function mapTypeInner(type: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { checker, unions, classNamer, resolveTypeParam } = ctx;
  let mapped: IrType | null | undefined = mapUnwidenedType(type, ctx, checker, resolveTypeParam);
  if (mapped !== undefined) return mapped;
  const widened = checker.getBaseTypeOfLiteralType(type);
  const flags = widened.flags;
  mapped = mapPrimitiveType(ctx, checker, unions, widened, flags);
  if (mapped !== undefined) return mapped;
  mapped = mapForeignOrArrayType(ctx, checker, unions, widened);
  if (mapped !== undefined) return mapped;
  mapped = mapClassType(ctx, checker, classNamer, widened);
  if (mapped !== undefined) return mapped;
  // Map<K, V> (mapStdlibCollectionType): a reference to the standard library's Map interface —
  // provenance, not the name (a user's own `interface Map` maps as a record
  // like any other). Keys are fenced to f64/string (SameValueZero hashing),
  // values to the supported kinds (see isSupportedMapValue); anything
  // outside stays unmapped — callers report the component fence (SC2009)
  // naming the offending half, as does the `new Map` lowering per site.
  const psym = widened.getSymbol();
  const isStdlibInterface = (name: string): boolean =>
    psym?.name === name &&
    checker.declarationsOf(psym).some(
      (d) => ts.isInterfaceDeclaration(d) && ctx.isStdlibFile(d.getSourceFile()),
    );
  mapped = mapRuntimeClassType(ctx, checker, widened, flags, psym, isStdlibInterface);
  if (mapped !== undefined) return mapped;
  mapped = mapStdlibCollectionType(ctx, checker, widened, psym, isStdlibInterface);
  if (mapped !== undefined) return mapped;
  mapped = mapNodeHandleType(ctx, checker, psym);
  if (mapped !== undefined) return mapped;
  mapped = mapNodeStreamType(ctx, checker, widened, psym, isStdlibInterface);
  if (mapped !== undefined) return mapped;
  mapped = mapLibResultType(ctx, checker, unions, widened, isStdlibInterface);
  if (mapped !== undefined) return mapped;
  mapped = mapNodeDataRecordType(ctx, checker, widened, psym, isStdlibInterface);
  if (mapped !== undefined) return mapped;
  mapped = mapCallableOrRecordType(ctx, checker, widened, flags, psym);
  if (mapped !== undefined) return mapped;
  mapped = mapUnionType(ctx, unions, widened);
  if (mapped !== undefined) return mapped;
  return null;
}

/** The record type `widened`, or the union it is where it is opened
 * (opened-types.ts). */
export function mapRecordType(widened: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { shapes, unions } = ctx;
  const sensitivityAtEntry = contextResolutions;
  const own = mapOwnRecord(widened, ctx);
  if (own?.kind !== "record" || discoverState !== null) return own;
  if (contextResolutions === sensitivityAtEntry) {
    if (!shapes.typeOf.has(own.shapeId)) shapes.typeOf.set(own.shapeId, widened);
    shapes.idOf.set(widened, own.shapeId);
  }
  if (shapes.opened === null || isLiteralType(widened)) return own;
  const arms = shapes.opened.arms(own.shapeId, (t) => mapOwnRecord(t, ctx));
  return arms === null || arms.length === 1 ? own : { kind: "union", unionId: unions.intern(arms) };
}

/** The record type `widened` as itself, opened or not. */
function mapOwnRecord(widened: ts.Type, ctx: TypeMapperCtx): IrType | null {
  const { shapes } = ctx;
  // Discovering a recursive group's edges (discoverRecordGraph): every
  // record type the expansion reaches is an edge, answered by a stand-in.
  if (discoverState !== null) {
    discoverState.out.push(widened);
    return discoverState.standIn;
  }
  // A type whose recursive shape already finalized answers its id straight
  // off the registry (identity is per checker type; remapping would walk
  // the same members to the same answer).
  const knownRecursive = shapes.recursiveShapeFor(widened);
  if (knownRecursive !== undefined) return { kind: "record", shapeId: knownRecursive };
  // A member of the recursive group being mapped (mapRecursiveGroup): its
  // placeholder, whatever the stack.
  if (groupPending.has(widened)) {
    mapRecordBackRefs++;
    return { kind: "record", shapeId: shapes.recursiveRef(widened) };
  }
  // A BACK-REFERENCE to a shape currently being mapped (`interface
  // TreeNode { label: string; children: TreeNode[] }` reaching TreeNode
  // through its own field walk — directly or through arrays, unions,
  // optionals, Maps): the recursive knot. Answer a NAMED RECURSIVE SHAPE —
  // a placeholder shape-table entry whose fields fill in when the outer
  // frame completes (finalizeRecursive below). Backends represent records
  // as heap references, so the self-reference is an ordinary pointer.
  if (shapes.inProgress.has(widened)) {
    mapRecordBackRefs++;
    // The first back-reference to an INTERFACE on the stack: its frame
    // maps the type's whole strongly-connected group at once instead
    // (mapRecursiveGroup) — each member once, whatever the path.
    if (recursiveGroupsOn && frameHookDepth.get(widened) === hookDepth && groupEligible(ctx, widened)) {
      throw new GroupSignal(widened);
    }
    return { kind: "record", shapeId: shapes.recursiveRef(widened) };
  }
  {
    const exhausted = mapRecordExhausted.get(widened);
    if (exhausted !== undefined) {
      mapTypeBudgetTripped = true;
      throw new MapTypeBudgetError(exhausted);
    }
  }
  const memo = mapRecordMemo.get(widened);
  if (memo !== undefined && memo.ctx === ctx) return memo.answer;
  const backRefsAtEntry = mapRecordBackRefs;
  const depthCutsAtEntry = mapTypeDepthCuts;
  const sensitivityAtEntry = contextResolutions;
  let answer: IrType | null;
  try {
    answer = shapes.mapping(widened, () => mapRecordTypeWalk(widened, ctx, sensitivityAtEntry));
  } catch (e) {
    if (!(e instanceof GroupSignal) || e.target !== widened) throw e;
    // The walk unwound to this frame (every frame between restored its
    // stack sets). Map the group; when it cannot be (see
    // mapRecursiveGroup), walk this type the per-path way.
    if (mapRecursiveGroup(widened, ctx)) {
      return { kind: "record", shapeId: shapes.recursiveShapeFor(widened)! };
    }
    if (!groupFallback.has(widened)) notePassMemory("record group mapped per path");
    groupFallback.add(widened);
    answer = shapes.mapping(widened, () => mapRecordTypeWalk(widened, ctx, contextResolutions));
    mapRecordBackRefs++; // never memoized: the answer depends on the stack
  }
  if (mapRecordBackRefs === backRefsAtEntry && mapTypeDepthCuts === depthCutsAtEntry && contextResolutions === sensitivityAtEntry) {
    mapRecordMemo.set(widened, { ctx, answer });
  }
  return answer;
}

/* ── recursive groups (rea step 11 (B)) ──────────────────────────────────
 * The per-path walk cuts a cycle only where it re-reaches a record type ON
 * its stack, so which members of a mutually recursive group become knots
 * (recursive shapes) and which structural interns depends on the path,
 * and a large group (an AST's node interfaces) re-expands once per path.
 * Instead, the first back-reference to an interface on the stack hands
 * the whole group to its frame: discover the record-type graph reachable
 * from it (the mapper's own descent, side-effect-free —
 * discoverRecordGraph), take its strongly-connected component, mint a
 * placeholder for every interface member (in declaration order), map each
 * member's fields ONCE with every member answering its placeholder, and
 * finalize them all. Every later reference, in any request, answers the
 * finalized shape. Anonymous members (type literals) map structurally
 * through the knots, as before. A group that cannot map as one (a member
 * unmappable or answering a whole-type stand-in, a context-sensitive
 * mapping, a discovery past its caps) abandons its placeholders and maps
 * per path, exactly as before. TSINTER_RECURSIVE_GROUPS=off restores the
 * per-path walk everywhere (the verify harness compares the two). */
let recursiveGroupsOn = true;

function mapRecursiveGroup(root: ts.Type, ctx: TypeMapperCtx): boolean {
  const { shapes } = ctx;
  const graph = discoverRecordGraph(root, ctx);
  if (graph === null) return false;
  const group = strongComponentOf(root, graph);
  if (group.length === 1 && !(graph.get(root) ?? []).includes(root)) return false;
  const knots = group.filter(
    (t) =>
      isInterfaceRecord(ctx, t) &&
      shapes.recursiveShapeFor(t) === undefined &&
      !shapes.recursivePending(t) &&
      !shapes.inProgress.has(t) &&
      !groupPending.has(t) &&
      !groupFallback.has(t),
  );
  if (!knots.includes(root)) return false;
  knots.sort((a, b) => {
    const [fa, pa] = declOrderKey(ctx, a);
    const [fb, pb] = declOrderKey(ctx, b);
    return fa < fb ? -1 : fa > fb ? 1 : pa - pb;
  });
  for (const k of knots) {
    shapes.recursiveRef(k);
    groupPending.add(k);
  }
  const resolutionsAtEntry = contextResolutions;
  const depthAtEntry = mapTypeDepth;
  // Each member maps with the full depth allowance (members never recurse
  // into each other: they answer placeholders).
  mapTypeDepth = 1;
  let done = false;
  try {
    const parts: [ts.Type, RecordShapeParts][] = [];
    for (const k of knots) {
      shapes.inProgress.add(k);
      mapRecordStack.push(k);
      let inner: IrType | RecordShapeParts | null;
      try {
        inner = mapRecordTypeInner(k, ctx);
      } finally {
        shapes.inProgress.delete(k);
        mapRecordStack.pop();
      }
      if (inner === null || !("fields" in inner)) return false;
      parts.push([k, inner]);
    }
    if (contextResolutions !== resolutionsAtEntry) return false;
    for (const [k, inner] of parts) shapes.finalizeRecursive(k, inner.fields, inner.indexValue, inner.declaredOrder, undefined, inner.literalKeys);
    done = true;
    return true;
  } finally {
    mapTypeDepth = depthAtEntry;
    for (const k of knots) {
      groupPending.delete(k);
      if (!done) shapes.abandonRecursive(k);
    }
  }
}

let discoverState: { out: ts.Type[]; standIn: IrType; steps: number } | null = null;

function discoverRecordGraph(root: ts.Type, ctx: TypeMapperCtx): Map<ts.Type, ts.Type[]> | null {
  let sensitive = false;
  const shapes = new ShapeRegistry();
  const dctx: TypeMapperCtx = {
    ...ctx,
    shapes,
    unions: new UnionRegistry(),
    classNamer: () => "%discover",
    genericClassInstance: () => ({ kind: "object", className: "%discover" }),
    mixinClassInstance: () => null,
    mixinIntersectionInstance: () => null,
    ...(ctx.resolveTypeParam ? { resolveTypeParam: () => ((sensitive = true), null) } : {}),
    ...(ctx.resolveTypeParamTs ? { resolveTypeParamTs: () => ((sensitive = true), null) } : {}),
    ...(ctx.dynArmResultType ? { dynArmResultType: () => ((sensitive = true), null) } : {}),
    ...(ctx.dynArmParamType ? { dynArmParamType: () => ((sensitive = true), null) } : {}),
  };
  const standIn: IrType = { kind: "record", shapeId: shapes.intern([], false) };
  const saved = {
    depth: mapTypeDepth,
    steps: mapTypeSteps,
    backRefs: mapRecordBackRefs,
    cuts: mapTypeDepthCuts,
    resolutions: contextResolutions,
    tripped: mapTypeBudgetTripped,
    stack: mapRecordStack.length,
    memo: mapRecordMemo.size,
    realShapes: ctx.shapes.shapes.length,
  };
  const edges = new Map<ts.Type, ts.Type[]>();
  const queue: ts.Type[] = [root];
  const seen = new Set<ts.Type>([root]);
  let steps = 0;
  // Each expansion starts with the full depth allowance, wherever the
  // group was triggered (a deep trigger must not starve the edges).
  mapTypeDepth = 1;
  try {
    while (queue.length > 0) {
      if (edges.size >= DISCOVER_NODE_CAP) return null;
      const t = queue.shift()!;
      discoverState = { out: [], standIn, steps };
      try {
        mapRecordTypeInner(t, dctx);
      } catch (e) {
        if (e instanceof DiscoverAbort) return null;
        throw e;
      } finally {
        steps = discoverState.steps;
        const out = discoverState.out;
        discoverState = null;
        edges.set(t, out);
        for (const o of out) {
          if (!seen.has(o)) {
            seen.add(o);
            queue.push(o);
          }
        }
      }
    }
    if (sensitive || contextResolutions !== saved.resolutions) return null;
    return edges;
  } finally {
    const leaked =
      mapTypeDepth !== 1 || mapTypeSteps !== saved.steps || mapRecordStack.length !== saved.stack ||
      mapRecordMemo.size !== saved.memo || ctx.shapes.shapes.length !== saved.realShapes;
    mapTypeDepth = saved.depth;
    mapRecordBackRefs = saved.backRefs;
    mapTypeDepthCuts = saved.cuts;
    contextResolutions = saved.resolutions;
    mapTypeBudgetTripped = saved.tripped;
    // The verify harness (TSINTER_RECURSIVE_GROUPS_VERIFY) asserts the
    // discovery left nothing behind in the real mapper's state.
    if (leaked && process.env.TSINTER_RECURSIVE_GROUPS_VERIFY) {
      throw new Error("tsinter internal: recursive-group discovery changed the type mapper's state");
    }
  }
}
