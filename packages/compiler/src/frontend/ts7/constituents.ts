/* Remembering a type's constituents.
 *
 * type.getTypes() (a union's arms, an intersection's or a template literal
 * type's parts) is a request to the tsgo server on every call: the 7.0.2
 * client keeps the type objects, not this answer. The lowering asks for the
 * same few unions over and over, and in a large program these were nine of
 * every ten requests.
 *
 * What the answer depends on: the type alone. A type object belongs to one
 * project of one snapshot (its ProjectObjectRegistry made it, and asks for it
 * there), a snapshot never changes, and a type's constituents are fixed when
 * the checker makes the type. So the answers are kept by type OBJECT, one map
 * per registry. Never by the type's id: ids count from the start again in
 * every snapshot, so the same id names another type in the next program, in an
 * overlay (Ts7Host.overlayProgram) or in an --npm-static trial load. Neither
 * the facade in use nor its symbol redirect plays a part: getTypes() does not
 * go through the facade. The objects in the answer are the ones another
 * request would give, since the registry holds one object per id until its
 * snapshot is disposed. The map is weak and goes with the registry.
 *
 * What is remembered is TypeScript's answer. A lowering that sees through
 * NoInfer (no-infer.ts) is handed it looked through, like every other type a
 * type answers with (its alias's arguments, an indexed access's object).
 *
 * The array is shared by every caller from then on. getTypes() is typed
 * readonly; freezing makes a caller that casts that away fail loudly instead
 * of changing the next caller's answer. */

import type { Checker, Type } from "typescript/unstable/sync";
import { constituentsThroughNoInfer, seesThroughNoInfer, throughNoInfer } from "./no-infer.js";

type FetchTypes = (source: Type, method: string, handles?: readonly unknown[]) => readonly Type[];
type FetchType = (source: Type, method: string, handle?: unknown) => Type | undefined;

/** Makes getTypes() on `checker`'s types ask the server once per type. Doing
 * it again for the same checker (Ts7Program.withChecker) changes nothing. */
export function rememberConstituents(checker: Checker): void {
  const registry = (checker as unknown as { objectRegistry: { fetchTypes: FetchTypes; fetchType: FetchType } }).objectRegistry;
  if (Object.hasOwn(registry, "fetchTypes")) return;
  const fetch: FetchTypes = registry.fetchTypes.bind(registry);
  const fetchOne: FetchType = registry.fetchType.bind(registry);
  registry.fetchType = (source, method, handle) => throughNoInfer(fetchOne(source, method, handle));
  const answers = new WeakMap<Type, readonly Type[]>();
  registry.fetchTypes = (source, method, handles) => {
    if (method !== "getTypesOfType") {
      const types = fetch(source, method, handles);
      return seesThroughNoInfer() ? types.map(throughNoInfer) : types;
    }
    let parts = answers.get(source);
    if (parts === undefined) {
      parts = Object.freeze(fetch(source, method, handles));
      answers.set(source, parts);
    }
    return constituentsThroughNoInfer(source, parts);
  };
}
