/* What a lowering pass remembers of the type mapper's answers.
 *
 * The lowering asks mapType about the same few types again and again (every
 * expression asks its own type's), and each answer walks the whole type. So
 * each pass keeps a table: checker type → the IR type it maps to.
 *
 * ONLY ANSWERS TO TOP-LEVEL QUESTIONS are remembered and only top-level
 * questions are answered from the table: never the types mapped on the way.
 * What an inner type maps to is not all its mapping says. The walk above it
 * also learns from HOW it was mapped (a back-reference to a type on the
 * stack, a depth cut, a context read; a mapping may equally report what it
 * drops, or whether the type was asked about by itself or inside another),
 * and an inner answer taken from a table would lose that report, and with
 * it a value of the program, silently.
 *
 * ONE TABLE PER PASS AND CONTEXT, never carried to another. The ids in an
 * answer are places in that pass's shape and union registries, and the
 * passes differ in what they know (LowererMode), so in what they answer. A
 * copy of a context (`{ ...typeCtx, dynamic: true }`) is another context
 * and has no table.
 *
 * AN ANSWER THAT DEPENDS ON ANYTHING BUT THE TYPE is not remembered: what a
 * type parameter is bound to, which generic class or mixin is being
 * lowered, what was registered before. The mapper's inputs report it
 * themselves (noteContextRead), and CTX_READS below makes every field of
 * the context say which kind it is: a new one does not compile until it is
 * listed. The knots of a recursive type are not kept either (mapType), nor
 * is "unmappable".
 *
 * What none of that would notice is a hook listed as fixed that is not, or
 * state read around the context. The checking mode does: with
 * TSINTER_CHECK_REMEMBERED_TYPES=1 every remembered answer is mapped again
 * and a difference throws, naming the type, as does an answer someone wrote
 * to. The census of ci-pr.yml runs so; the landing run does not.
 *
 * ADDING A SIDE EFFECT TO THE MAPPER (a note, a list, a last-one-wins
 * entry)? A remembered answer skips it, and THE CHECKING MODE DOES NOT SEE
 * THAT: mapping again repeats the effect and hides the loss. So it needs its
 * own report (noteContextRead where the answer must not be kept, as
 * noteMixedShape in sole-class.ts does) and its own row in
 * test/remembered-types.test.ts. The checking mode compares the answer and
 * how many shapes and unions there are; a registered shape changed in place
 * (ShapeRegistry.mergeOptional) it does not see either.
 *
 * KEEPING SOMETHING LONGER THAN A PASS, by checker type or otherwise? A pass
 * can be left out because the next one could not differ (lower-entry.ts), and
 * a table that both read can make it differ: see types/pass-memory.ts. */
import * as ts from "../ts7/adapter.js";
import type { IrType } from "../../ir/nodes.js";
import type { TypeMapperCtx } from "./mapper-ctx.js";

/** How a field of the context answers during one pass.
 *  - fixed: the same for the same question, all pass long.
 *  - registry: it grows, but gives a type it knows the same id again.
 *  - asks: it depends on what is being lowered: every question it is asked
 *    counts as a context read (rememberTypes wraps it).
 *  - reports: mostly fixed; it calls noteContextRead itself where not. */
type Reads = "fixed" | "registry" | "asks" | "reports";

const CTX_READS: Record<keyof TypeMapperCtx, Reads> = {
  checker: "fixed",
  shapes: "registry",
  unions: "registry",
  classNamer: "fixed",
  resolveTypeParam: "asks",
  resolveTypeParamTs: "asks",
  // Registers the instantiation, and its arguments may be type parameters.
  genericClassInstance: "asks",
  // Asked about every class: reports the ones inside a function.
  mixinClassInstance: "reports",
  mixinIntersectionInstance: "reports",
  // It only notes, and only where the answer is "unmappable".
  noInferRefused: "fixed",
  // The lift is on for a whole lowering or not at all. A no is noted, which
  // outlives the pass: once is enough.
  listOfCollections: "fixed",
  isStdlibFile: "fixed",
  isNpmFile: "fixed",
  // It notes that it was asked, which outlives the pass: once is enough.
  ownModules: "fixed",
  dynamic: "fixed",
  engine: "fixed",
  sharedDynamic: "fixed",
  keyedLive: "fixed",
  indexTargets: "fixed",
  es5EmptyDyn: "fixed",
  es5DynSymbol: "fixed",
  castCallableIfaces: "fixed",
  programBuiltClassDecl: "fixed",
  isProgramFile: "fixed",
  // The index is fixed; the shapes it notes report (noteMixedShape).
  soleClass: "reports",
  protoLiterals: "fixed",
  dualMembers: "fixed",
  // The index is built before the context is complete, from the checker and
  // the source alone, and never written again. What a slot's type reads beside
  // it (sole-literal.ts closedSlotType) tells for itself: the hooks above and
  // below, also in the copy of the context that binds the member's own type
  // parameters. That copy's own hook answers by the declaration, so it is no
  // context read; a parameter it does not know goes on to the outer hook, which
  // is one. But a type nothing maps YET only leaves the slot out or narrows
  // its result, and the record around it has a type all the same: that
  // reports (closed-result.ts slotPartType).
  //
  // Its overloaded, given and kept members (sole-member.ts): the lists are the
  // index's. Whether a given one has a slot is decided once in the pass, with
  // the pass's own context, and every later answer goes by that; the answer it
  // gives while it is deciding is another one, and reports (slotOf).
  soleLiterals: "reports",
  // Reads what the pass knows so far (coercibleValue), but only the decision
  // above asks it, once for each member: no answer hangs on a second one.
  converts: "reports",
  // Answers nothing: it tells the lowering's own list of a void parameter the
  // mapping dropped (void-loss/void-parameters.ts), a side effect which a
  // remembered answer skips. None is lost: what it tells hangs on the question
  // alone (the type asked for, and the parameters inside it), so the question
  // that was not remembered has told it, and the list lasts for the lowering.
  droppedVoid: "fixed",
  phantoms: "fixed",
  // The arms are the pass's; a literal method's own result reports.
  dynArmResultType: "reports",
  dynArmParamType: "fixed",
  voidPlaces: "fixed",
};

/** Moved by everything an answer read that is not the type's own. Never
 * restored: unlike contextResolutions (map-type.ts), which decides how
 * recursive groups form, it only decides what is remembered. */
let contextReads = 0;

/** The mapping under way read something that may answer differently at the
 * next question. */
export function noteContextRead(): void {
  contextReads++;
}

export const contextReadCount = (): number => contextReads;

/** Moved when every remembered answer is void (forgetRememberedTypes). */
let era = 0;

interface Table {
  era: number;
  readonly answers: Map<ts.Type, IrType>;
  /** The checking mode only: each answer's text as it was remembered. */
  readonly texts: Map<ts.Type, string> | null;
}

const tables = new WeakMap<TypeMapperCtx, Table>();

/** Starts remembering for `ctx`, which is complete: it is frozen, so that a
 * setting changed later throws instead of leaving stale answers. */
export function rememberTypes(ctx: TypeMapperCtx): void {
  const open = ctx as unknown as Record<string, unknown>;
  for (const [field, reads] of Object.entries(CTX_READS)) {
    const hook = open[field];
    if (reads !== "asks" || hook === undefined) continue;
    open[field] = (...args: unknown[]): unknown => {
      noteContextRead();
      return (hook as (...a: unknown[]) => unknown)(...args);
    };
  }
  Object.freeze(ctx);
  tables.set(ctx, { era, answers: new Map(), texts: process.env.TSINTER_CHECK_REMEMBERED_TYPES === "1" ? new Map() : null });
}

/** Drops every remembered answer: something they were given without has
 * changed. An answer under way is not kept either. */
export function forgetRememberedTypes(): void {
  era++;
  contextReads++;
}

/** The answer remembered for a top-level question, or undefined. `again`
 * maps the type anew, for the checking mode. */
export function rememberedType(type: ts.Type, ctx: TypeMapperCtx, again: () => IrType | null): IrType | undefined {
  const table = tables.get(ctx);
  if (table === undefined) return undefined;
  if (table.era !== era) {
    table.era = era;
    table.answers.clear();
    return undefined;
  }
  const known = table.answers.get(type);
  if (known !== undefined && table.texts !== null) checkRemembered(type, ctx, known, table.texts.get(type)!, again);
  return known;
}

/** The remembered answer to a top-level question, or undefined. Never maps:
 * mapType would give the same answer and do nothing else. */
export function alreadyMapped(type: ts.Type, ctx: TypeMapperCtx): IrType | undefined {
  const table = tables.get(ctx);
  return table === undefined || table.era !== era ? undefined : table.answers.get(type);
}

export function rememberType(type: ts.Type, ctx: TypeMapperCtx, answer: IrType): void {
  const table = tables.get(ctx);
  if (table === undefined) return;
  if (table.era !== era) {
    table.era = era;
    table.answers.clear();
  }
  // One object now answers every later question: nobody may write to it.
  // (Compared, not frozen: the passes over finished functions store every
  // child back where they found it, types included.)
  table.answers.set(type, answer);
  table.texts?.set(type, JSON.stringify(answer));
}

function checkRemembered(type: ts.Type, ctx: TypeMapperCtx, known: IrType, was: string, again: () => IrType | null): void {
  const sizes = (): string => `${ctx.shapes.shapes.length} shapes, ${ctx.unions.unions.length} unions`;
  const before = sizes();
  const fail = (what: string): never => {
    throw new Error(`tsinter internal: the remembered type of '${ctx.checker.typeToString(type)}' ${what}`);
  };
  const now = JSON.stringify(known);
  if (now !== was) fail(`was ${was}, and was written to: ${now}`);
  let fresh: IrType | null;
  try {
    fresh = again();
  } catch (e) {
    return fail(`cannot be mapped again: ${String(e)}`);
  }
  const is = JSON.stringify(fresh);
  if (was !== is) fail(`is ${was}, and mapped again it is ${is}`);
  if (sizes() !== before) fail(`registers more when it is mapped again: ${before}, then ${sizes()}`);
}
