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

/** The names installPart has put on each class's prototype, in install
 * order (installedPartMethods reads it). */
const installed = new WeakMap<object, (string | symbol)[]>();

/** Installs `part`'s methods on `cls.prototype`, each defined as a class
 * method is (writable, configurable, not enumerable), and records their
 * names (installedPartMethods). Throws, installing nothing, if a name is
 * already on the prototype or its chain (a method or accessor of the class
 * body, a method of a part installed earlier, or a name inherited from
 * Object.prototype such as `constructor`), or if a property of the part is
 * not a plain method: a part can never silently shadow or replace a
 * member.
 *
 * What it cannot see is an instance field: a field of the same name
 * (`helper!: ...` included, under define semantics) is an own property of
 * every instance and hides the prototype's method. The codemods that write
 * parts refuse such a name, and wasm-install-part.test.ts checks a real
 * Assembler instance against installedPartMethods(Assembler). */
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
  const names = installed.get(cls) ?? [];
  names.push(...methods.map(([key]) => key));
  installed.set(cls, names);
}

/** Every name installPart has put on `cls.prototype`, in install order
 * (empty for a class it never touched): a frozen copy, so a caller can
 * neither change the record nor see it change later. */
export function installedPartMethods(cls: object): readonly (string | symbol)[] {
  return Object.freeze([...(installed.get(cls) ?? [])]);
}
