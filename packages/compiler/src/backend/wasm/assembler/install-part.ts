/* Partial classes: a class too large for one file keeps its fields, its
 * constructor and some methods in its own body, and the rest of its methods
 * live in part files. A part file exports an object of methods, written
 * exactly as they would be in the class body:
 *
 *   export const somePart = {
 *     helper(): number {
 *       return this.other();
 *     },
 *   } satisfies ThisType<Assembler> & PartMethods;
 *
 * (`ThisType` types `this` in the methods as the class instance), and
 * augments the class's interface with those methods so that callers see
 * them as members (interface merging):
 *
 *   declare module "../../emitter.js" {
 *     interface Assembler {
 *       helper: (typeof somePart)["helper"];
 *     }
 *   }
 *
 * The class's module calls installPart(Class, somePart) once per part,
 * right after the class declaration, so that every method is on the
 * prototype before any instance exists. */

/** What a part object may hold: methods, and nothing else. */
export type PartMethods = Record<string, (...args: never[]) => unknown>;

/** Installs `part`'s methods on `cls.prototype`, each defined as a class
 * method is (writable, configurable, not enumerable). Throws, installing
 * nothing, if a name is already on the prototype or its chain (a method or
 * accessor of the class body, a method of a part installed earlier, or a
 * name inherited from Object.prototype such as `constructor`), or if a
 * property of the part is not a plain method: a part can never silently
 * shadow or replace a member. */
export function installPart(cls: { readonly name: string; readonly prototype: object }, part: PartMethods): void {
  const proto: object = cls.prototype;
  const methods: [string | symbol, PropertyDescriptor][] = [];
  for (const key of Reflect.ownKeys(part)) {
    const desc = Object.getOwnPropertyDescriptor(part, key);
    if (desc === undefined || typeof desc.value !== "function" || desc.get !== undefined || desc.set !== undefined) {
      throw new Error(`installPart: ${cls.name}: ${String(key)} is not a plain method`);
    }
    if (key in proto) throw new Error(`installPart: ${cls.name}.${String(key)} is already defined; a part may not shadow it`);
    methods.push([key, desc]);
  }
  for (const [key, desc] of methods) {
    Object.defineProperty(proto, key, { value: desc.value, writable: true, enumerable: false, configurable: true });
  }
}
