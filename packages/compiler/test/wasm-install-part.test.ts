/* installPart (partial-class/install-part.ts): a part's methods
 * land on the prototype exactly as class methods do, and a part can never
 * shadow a member. Each split class's own parts, as its file installs them,
 * and a real instance, whose fields must not hide them, are checked in
 * wasm-install-part-assembler.test.ts (the Assembler),
 * wasm-install-part-values.test.ts (the builders of value
 * representations), wasm-install-part-node-lib.test.ts (the builders of
 * Node library modules), wasm-install-part-engines.test.ts (the regex
 * interpreter, the WHATWG URL engine, the resumable-function lowering,
 * the regex compiler and the Date builder), wasm-install-part-events.test.ts
 * (the node:events registry), wasm-install-part-dc.test.ts
 * (diagnostics_channel and AsyncLocalStorage),
 * wasm-install-part-child.test.ts (the child_process builders),
 * wasm-install-part-zlib.test.ts (the node:zlib builder),
 * wasm-install-part-tls.test.ts (the node:tls builders),
 * wasm-install-part-csubset.test.ts (the C-subset function compiler),
 * wasm-install-part-strings.test.ts (the string-method builder),
 * wasm-install-part-process.test.ts (the process builder),
 * wasm-install-part-uri.test.ts (the URI-codec and base64 builder),
 * wasm-install-part-casing.test.ts (the case-conversion builder),
 * wasm-install-part-timers.test.ts (the timer runtime builder),
 * wasm-install-part-fetch.test.ts (the fetch() builder),
 * wasm-install-part-fs-ladders.test.ts (the fs argument-validation
 * ladders' builder),
 * wasm-install-part-promises.test.ts (the promise runtime's builder),
 * wasm-install-part-bigint.test.ts (the BigInt builder),
 * wasm-install-part-dgram.test.ts (the node:dgram builder),
 * wasm-install-part-llhttp.test.ts (the llhttp parser's builder),
 * wasm-install-part-collation.test.ts (the localeCompare builder),
 * wasm-install-part-idna.test.ts (the URL domain-to-ASCII builder),
 * wasm-install-part-regex-state.test.ts (the stateful-regex builder),
 * wasm-install-part-code.test.ts (the instruction emitter),
 * wasm-install-part-ropes.test.ts (the string-concatenation-node builder) and
 * wasm-install-part-lowerer.test.ts (the frontend lowerer). */
import { describe, expect, test } from "vitest";
import { installPart, installedPartMethods, type PartAccessors, type PartMethods } from "../src/partial-class/install-part.js";

class Probe {
  base(): number {
    return 1;
  }
  get size(): number {
    return 2;
  }
}

describe("installPart", () => {
  test("defines each method as the class body defines one (writable, configurable, not enumerable), with this the instance", () => {
    class C extends Probe {}
    const part = {
      plusOne(): number {
        return this.base() + 1;
      },
    } satisfies ThisType<C> & PartMethods;
    installPart(C, part);
    const added = Object.getOwnPropertyDescriptor(C.prototype, "plusOne");
    const own = Object.getOwnPropertyDescriptor(Probe.prototype, "base");
    expect(added?.value).toBe(part.plusOne);
    expect({ ...added, value: null }).toEqual({ ...own, value: null });
    expect((new C() as C & typeof part).plusOne()).toBe(2);
    expect(Object.keys(C.prototype)).toEqual([]);
  });

  test("refuses a name the class body defines, a method or an accessor, and installs nothing", () => {
    class C extends Probe {
      own(): number {
        return 3;
      }
    }
    const fresh = (): number => 0;
    expect(() => installPart(C, { fresh, own: () => 4 })).toThrow(/C\.own is already defined/);
    expect(() => installPart(C, { base: () => 4 })).toThrow(/C\.base is already defined/);
    expect(() => installPart(C, { size: () => 4 })).toThrow(/C\.size is already defined/);
    expect(Object.hasOwn(C.prototype, "fresh")).toBe(false);
    expect(new C().own()).toBe(3);
  });

  test("refuses a name an earlier part installed, and a name inherited from Object.prototype", () => {
    class C {}
    installPart(C, { once: () => 1 });
    expect(() => installPart(C, { once: () => 2 })).toThrow(/C\.once is already defined/);
    expect(() => installPart(C, { constructor: () => 2 })).toThrow(/C\.constructor is already defined/);
    expect(() => installPart(C, { toString: () => "x" })).toThrow(/C\.toString is already defined/);
  });

  test("refuses a property that is neither a plain method nor a get-only accessor", () => {
    class C {}
    const both = {
      get g(): number {
        return 1;
      },
      set g(_: number) {},
    };
    const setter = Object.defineProperty({}, "s", { set: () => {}, enumerable: true }) as PartAccessors;
    expect(() => installPart(C, { ok: () => 1, n: 1 } as unknown as PartMethods)).toThrow(/n is neither a plain method nor a get-only accessor/);
    expect(() => installPart(C, both)).toThrow(/g is neither a plain method nor a get-only accessor/);
    expect(() => installPart(C, setter)).toThrow(/s is neither a plain method nor a get-only accessor/);
    expect(Object.getOwnPropertyNames(C.prototype)).toEqual(["constructor"]);
  });

  test("defines each get-only accessor as the class body defines one (configurable, not enumerable, no setter), with this the instance", () => {
    class C extends Probe {}
    const part = {
      get twice(): number {
        return this.size * 2;
      },
    } satisfies ThisType<C> & PartAccessors;
    installPart(C, part);
    const added = Object.getOwnPropertyDescriptor(C.prototype, "twice");
    const own = Object.getOwnPropertyDescriptor(Probe.prototype, "size");
    expect(added?.get).toBe(Object.getOwnPropertyDescriptor(part, "twice")?.get);
    expect({ ...added, get: null }).toEqual({ ...own, get: null });
    expect((new C() as C & typeof part).twice).toBe(4);
    expect(Object.keys(C.prototype)).toEqual([]);
    expect(installedPartMethods(C)).toEqual(["twice"]);
  });

  test("refuses an accessor named like a member, and installs nothing", () => {
    class C extends Probe {}
    installPart(C, { early: () => 0 });
    const clash = (name: string): PartAccessors =>
      Object.defineProperty({ get fresh(): number { return 0; } }, name, { get: () => 1, enumerable: true });
    expect(() => installPart(C, clash("size"))).toThrow(/C\.size is already defined/);
    expect(() => installPart(C, clash("base"))).toThrow(/C\.base is already defined/);
    expect(() => installPart(C, clash("early"))).toThrow(/C\.early is already defined/);
    expect(() => installPart(C, clash("valueOf"))).toThrow(/C\.valueOf is already defined/);
    expect(Object.hasOwn(C.prototype, "fresh")).toBe(false);
    expect(installedPartMethods(C)).toEqual(["early"]);
  });

  test("records what it installed, per class and in order; a refused part records nothing", () => {
    class C {}
    class D {}
    expect(installedPartMethods(C)).toEqual([]);
    installPart(C, { a: () => 1, b: () => 2 });
    installPart(D, { d: () => 4 });
    expect(() => installPart(C, { c: () => 3, a: () => 5 })).toThrow(/C\.a is already defined/);
    installPart(C, { c: () => 3 });
    expect(installedPartMethods(C)).toEqual(["a", "b", "c"]);
    expect(installedPartMethods(D)).toEqual(["d"]);
  });

  test("hands out a frozen copy of the record, which a caller cannot change", () => {
    class C {}
    installPart(C, { a: () => 1 });
    const seen = installedPartMethods(C);
    expect(Object.isFrozen(seen)).toBe(true);
    expect(() => (seen as (string | symbol)[]).push("forged")).toThrow(TypeError);
    installPart(C, { b: () => 2 });
    expect(seen).toEqual(["a"]);
    expect(installedPartMethods(C)).toEqual(["a", "b"]);
  });
});
