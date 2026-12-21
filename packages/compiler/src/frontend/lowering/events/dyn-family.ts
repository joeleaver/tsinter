/* The family rule: which emitter class families take dynamic mode
 * (computed event names, events/dynamic.ts), and which stay static.
 *
 * The rule (the dynamic-emitter unit's ruling 2): a non-literal event
 * name at any registration/removal/emit site of an emitter class FAMILY
 * (the classes under one topmost user class extending EventEmitter;
 * plain `new EventEmitter()` objects are the root's own family) puts that
 * whole family in dynamic mode. A dynamic-mode object keeps ONE general
 * table keyed by the run-time name string — 'error' included, so the
 * static path's dedicated 'error' bucket never holds its listeners — and
 * every listener registers as a dynamic value (a typed listener boxes;
 * its own parameters check what reaches them, S128). Emits box their
 * arguments; the no-listener 'error' throw is decided at run time by the
 * name.
 *
 * Receivers that can see objects of several families must agree with
 * every one of them: a non-literal site through a root-typed
 * (`EventEmitter`) receiver makes every family dynamic, and so does ANY
 * root-typed site once some family is dynamic (otherwise a literal
 * `.on('error', fn)` through the root type would reach the dedicated
 * bucket of an object whose own family keeps 'error' in the general
 * table). The runtime stream classes stay static (their runtime emits
 * use the forced tuples and the 'error' bucket); a stream never reaches
 * a root-typed receiver — that upcast refuses by name at compile time
 * (EDYN-S4 pins it).
 *
 * S162 item 8 (GH #722): a name whose literal TYPE the text does not
 * prove (exprs/literal-arg.ts) may hold another name, so it is a
 * CANDIDATE for dynamic mode, not a forced one. A family that is dynamic
 * only through candidates must lower every use it has in dynamic mode,
 * and the rule decides that before lowering, from what the family does:
 * each of its sites (every emitter-API call whose receiver types to it,
 * in TypeScript and JavaScript sources alike, root-typed receivers
 * included once every family is dynamic) is judged by what dynamic mode
 * refuses there (dyn-refusals.ts): an emit override, listeners() /
 * rawListeners(), a spread or an argument count beyond Node's, a listener
 * that may read `this` on a plain emitter, a name not typed string, a
 * value whose type does not cross as a dynamic value. A site that would
 * refuse keeps the candidates that made its family dynamic static, and
 * the rule closes again until no judged site refuses (the candidates only
 * shrink, so it ends).
 *
 * What only the lowering knows is the type a value LOWERS to and the
 * refusals lowering a value in dynamic mode makes (a listener lowers
 * there without the static path's listener type); and a site whose
 * receiver the rule could not type is not judged. A refusal of either
 * kind names the candidates (noteStaticRetry), and the build lowers again
 * with them static (lower-entry.ts), whether or not the module built (a
 * JavaScript statement's refusal is a run-time stop, stmts/dispatch.ts).
 * A static family's unproven names stop by name unless they hold their
 * literal (shared.ts eventNameGuard), so a program develop ran keeps
 * running. Forced families keep develop's verdicts. */
import * as ts from "../../ts7/adapter.js";
import type { Lowerer } from "../lowerer.js";
import { EMITTER_API_MEMBERS } from "../classes/builtin-bases.js";
import type { ClassInfo } from "../classes/class-info.js";
import { literalArgOf } from "../exprs/literal-arg.js";
import { dynamicShapeRefusal, dynamicValueRefusalLikely } from "./dyn-refusals.js";
import { emitterRooted, REGISTER_MEMBERS } from "./shared.js";

interface DynModes {
  all: boolean;
  families: Set<string>;
}

interface EmitterDynModes {
  /** Forced by computed names, and candidates (develop's family rule over both). */
  dyn: DynModes;
  /** Forced by computed names alone: develop's verdict. */
  forced: DynModes;
  /** The candidate families taken (family keys; the root's own included). */
  candidates: Set<string>;
  rootKey: string | null;
  /** The sites the rule judged, with their receiver's class. */
  judged: Map<ts.CallExpression, ClassInfo>;
}

/** An emitter-API call the rule saw, with its receiver's class. */
interface FamilySite {
  call: ts.CallExpression;
  member: string;
  info: ClassInfo;
  key: string;
}

/** The topmost class below the runtime root on `info`'s chain (the root
 * itself for the root). */
function emitterFamilyOf(info: ClassInfo): ClassInfo {
  let c = info;
  while (c.base !== null && !c.base.builtinEmitter) c = c.base;
  return c;
}

/** A family's key: the same across a build's passes. */
const familyKey = (info: ClassInfo): string => emitterFamilyOf(info).def.name;

function streamRootedInfo(info: ClassInfo): boolean {
  for (let c: ClassInfo | null = info; c; c = c.base) if (c.builtinStream !== undefined) return true;
  return false;
}

/** The family rule's closure over the families with a non-literal name
 * (`root`: one through a plain EventEmitter or a root-typed receiver). */
function closeModes(families: Set<string>, root: boolean, rootSite: boolean): DynModes {
  return { all: root || (rootSite && families.size > 0), families };
}

function emitterDynModes(L: Lowerer): EmitterDynModes {
  const holder = L as unknown as { emitterDynModes?: EmitterDynModes };
  if (holder.emitterDynModes) return holder.emitterDynModes;
  const forcedFamilies = new Set<string>();
  const candidateFamilies = new Set<string>();
  let forcedRoot = false;
  let candidateRoot = false;
  let rootSite = false;
  let rootKey: string | null = null;
  const sites: FamilySite[] = [];
  for (const sf of L.program.getSourceFiles()) {
    if (sf.isDeclarationFile) continue;
    const walk = (node: ts.Node): void => {
      ts.forEachChild(node, walk);
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
      const member = node.expression.name.text;
      if (!EMITTER_API_MEMBERS.has(member)) return;
      let info: ClassInfo | undefined;
      let name: "literal" | "unproven" | "computed" = "literal";
      try {
        const recvT = L.mapTypeOf(L.typeOf(node.expression.expression));
        if (recvT?.kind !== "object") return;
        info = L.classes.get(recvT.className);
        if (!info || !emitterRooted(L, info) || streamRootedInfo(info)) return;
        // The class VALUE's statics are not instance sites.
        if (L.checker.getConstructSignatures(L.typeOf(node.expression.expression)).length > 0) return;
        const arg0 = node.arguments[0];
        // An emit override's own forward (`super.emit(event, ...args)`,
        // event = the override's first parameter) is pinned per event by
        // the override's specialization — not a computed name.
        if (arg0 && (REGISTER_MEMBERS.has(member) || member === "off" || member === "removeListener" || member === "emit") &&
          !isOverrideForwardName(L, node, arg0)) {
          const lit = literalArgOf(L, arg0);
          name = typeof lit.value !== "string" ? "computed" : lit.proven ? "literal" : "unproven";
        }
      } catch {
        return; // checker trouble is the lowering's business
      }
      const key = familyKey(info);
      sites.push({ call: node, member, info, key });
      if (info.builtinEmitter) {
        rootSite = true;
        rootKey = key;
      }
      if (name === "computed") {
        if (info.builtinEmitter) forcedRoot = true;
        else forcedFamilies.add(key);
      } else if (name === "unproven" && !L.emitterStatic.has(key)) {
        if (info.builtinEmitter) candidateRoot = true;
        else candidateFamilies.add(key);
      }
    };
    walk(sf);
  }
  const forced = closeModes(forcedFamilies, forcedRoot, rootSite);
  // The candidates dynamic mode lowers all of: drop those a judged site
  // refuses, until none does.
  const candidateKeys = new Set([...candidateFamilies].filter((k) => !forcedFamilies.has(k)));
  if (candidateRoot && !forcedRoot && rootKey !== null) candidateKeys.add(rootKey);
  const judged = new Map<ts.CallExpression, ClassInfo>();
  for (const s of sites) judged.set(s.call, s.info);
  const refused = new Map<FamilySite, boolean>();
  const refuses = (s: FamilySite): boolean => {
    let r = refused.get(s);
    if (r === undefined) {
      try {
        r = dynamicShapeRefusal(L, s.call, s.member, s.info) !== null || dynamicValueRefusalLikely(L, s.call, s.member);
      } catch {
        r = true; // checker trouble: no proof dynamic mode lowers it
      }
      refused.set(s, r);
    }
    return r;
  };
  for (;;) {
    const modes = familyModes(forcedFamilies, candidateFamilies, forcedRoot, rootSite, forced, candidateKeys, rootKey);
    let dropped = false;
    for (const s of sites) {
      if (!inModes(modes.dyn, s.key) || inModes(forced, s.key) || !refuses(s)) continue;
      for (const k of staticKeysFor(modes, s.key)) dropped = candidateKeys.delete(k) || dropped;
    }
    if (!dropped) {
      const out: EmitterDynModes = { ...modes, judged };
      holder.emitterDynModes = out;
      return out;
    }
  }
}

/** The modes with `candidates` the candidacies still taken. */
function familyModes(
  forcedFamilies: Set<string>, candidateFamilies: Set<string>, forcedRoot: boolean, rootSite: boolean,
  forced: DynModes, candidates: Set<string>, rootKey: string | null,
): Omit<EmitterDynModes, "judged"> {
  const families = new Set([...forcedFamilies, ...[...candidateFamilies].filter((k) => candidates.has(k))]);
  const candidateRoot = rootKey !== null && candidates.has(rootKey);
  return { dyn: closeModes(families, forcedRoot || candidateRoot, rootSite), forced, candidates: new Set(candidates), rootKey };
}

/** The candidacies a refusing use of family `key` (dynamic, not forced)
 * keeps static: the family's own, and whichever candidacy put every
 * family in dynamic mode through the root type. */
function staticKeysFor(modes: Omit<EmitterDynModes, "judged">, key: string): string[] {
  const out: string[] = [];
  if (modes.candidates.has(key)) out.push(key);
  if (modes.dyn.all && !modes.forced.all) {
    if (modes.rootKey !== null && modes.candidates.has(modes.rootKey)) out.push(modes.rootKey);
    else out.push(...modes.candidates);
  }
  return out;
}

/** `super.emit(event, ...)` inside a method `emit(event, ...args)`: the
 * forwarding shape emit overrides lower per literal event. */
function isOverrideForwardName(L: Lowerer, call: ts.CallExpression, arg0: ts.Expression): boolean {
  if (!ts.isPropertyAccessExpression(call.expression) || call.expression.expression.kind !== ts.SyntaxKind.SuperKeyword) return false;
  if (call.expression.name.text !== "emit" || !ts.isIdentifier(arg0)) return false;
  let m: ts.Node | undefined = call.parent;
  while (m !== undefined && !ts.isMethodDeclaration(m)) {
    if (ts.isFunctionLike(m) && !ts.isArrowFunction(m)) return false;
    m = m.parent;
  }
  if (m === undefined || !ts.isMethodDeclaration(m) || !ts.isIdentifier(m.name) || m.name.text !== "emit") return false;
  const p0 = m.parameters[0];
  if (p0 === undefined || !ts.isIdentifier(p0.name)) return false;
  try {
    return L.checker.getSymbolAtLocation(arg0) === L.checker.getSymbolAtLocation(p0.name);
  } catch {
    return false;
  }
}

const inModes = (m: DynModes, key: string): boolean => m.all || m.families.has(key);

/** True when `info`'s family is in dynamic mode (the header above). */
export function isDynamicEmitter(L: Lowerer, info: ClassInfo | undefined | null): boolean {
  if (!info || !emitterRooted(L, info) || streamRootedInfo(info)) return false;
  return inModes(emitterDynModes(L).dyn, familyKey(info));
}

/** Did the family rule judge `call`, with `info` its receiver's class? */
export function judgedDynamicSite(L: Lowerer, call: ts.CallExpression, info: ClassInfo): boolean {
  return emitterDynModes(L).judged.get(call) === info;
}

/** A dynamic-mode site of `info` refused where the family rule could not
 * know it would (the header above): when candidates alone made its family
 * dynamic, name them for the next pass to keep static. */
export function noteStaticRetry(L: Lowerer, info: ClassInfo): void {
  const modes = emitterDynModes(L);
  const key = familyKey(info);
  if (inModes(modes.forced, key)) return; // develop's verdict
  for (const k of staticKeysFor(modes, key)) L.emitterStaticRetry.add(k);
}
