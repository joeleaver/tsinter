/* partial-class/: the machinery shared by every class split into parts,
 * frontend and backend alike. It sits outside both directories, which
 * eslint fences from each other (the IR is their only interface).
 *
 * Partial classes: a class too large for one file keeps its fields, its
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
 * prototype before any instance exists.
 *
 * A part may instead hold get-only accessors, written as in the class
 * body (`get helper(): T { ... }`), `satisfies ThisType<Assembler> &
 * PartAccessors`, and declared `readonly helper: (typeof somePart)
 * ["helper"];` in the augmentation (a get-only accessor is read-only).
 * installPart defines each as the class body defines one. */

/** What a part object of methods may hold: methods, and nothing else. */
export type PartMethods = Record<string, (...args: never[]) => unknown>;

/** What a part object of accessors may hold: get-only accessors, and
 * nothing else. A type cannot say "get-only"; installPart checks it, when
 * the class's module loads. */
export type PartAccessors = Record<string, unknown>;

/** The names installPart has put on each class's prototype, in install
 * order (installedPartMethods reads it). */
const installed = new WeakMap<object, (string | symbol)[]>();

/** Installs `part`'s methods on `cls.prototype`, each defined as a class
 * method is (writable, configurable, not enumerable), and its get-only
 * accessors, each defined as a class accessor is (its getter, no setter,
 * configurable, not enumerable), and records their names
 * (installedPartMethods). Throws, installing nothing, if a name is
 * already on the prototype or its chain (a method or accessor of the class
 * body, a method or accessor of a part installed earlier, or a name
 * inherited from Object.prototype such as `constructor`), or if a property
 * of the part is neither a plain method nor a get-only accessor (a value
 * that is not a function, or an accessor with a setter): a part can never
 * silently shadow or replace a member.
 *
 * What it cannot see is an instance field: a field of the same name
 * (`helper!: ...` included, under define semantics) is an own property of
 * every instance and hides the prototype's member. The codemods that write
 * parts refuse such a name, and wasm-install-part-assembler.test.ts checks a real
 * Assembler instance against installedPartMethods(Assembler). */
export function installPart(cls: { readonly name: string; readonly prototype: object }, part: PartMethods | PartAccessors): void {
  const proto: object = cls.prototype;
  const members: [string | symbol, PropertyDescriptor][] = [];
  for (const key of Reflect.ownKeys(part)) {
    const desc = Object.getOwnPropertyDescriptor(part, key);
    const { value, get, set } = desc ?? {};
    if (typeof value === "function" && get === undefined && set === undefined) {
      members.push([key, { value, writable: true, enumerable: false, configurable: true }]);
    } else if (typeof get === "function" && set === undefined) {
      // No setter: a property defined fresh has `set: undefined`.
      members.push([key, { get, enumerable: false, configurable: true }]);
    } else throw new Error(`installPart: ${cls.name}: ${String(key)} is neither a plain method nor a get-only accessor`);
    if (key in proto) throw new Error(`installPart: ${cls.name}.${String(key)} is already defined; a part may not shadow it`);
  }
  for (const [key, desc] of members) Object.defineProperty(proto, key, desc);
  const names = installed.get(cls) ?? [];
  names.push(...members.map(([key]) => key));
  installed.set(cls, names);
}

/** Every name installPart has put on `cls.prototype`, methods and
 * accessors, in install order (empty for a class it never touched): a frozen copy, so a caller can
 * neither change the record nor see it change later. */
export function installedPartMethods(cls: object): readonly (string | symbol)[] {
  return Object.freeze([...(installed.get(cls) ?? [])]);
}
