/* installPart (backend/wasm/assembler/install-part.ts): a part's methods
 * land on the prototype exactly as class methods do, and a part can never
 * shadow a member. Plus the Assembler's own parts, as emitter.ts installs
 * them. */
import { describe, expect, test } from "vitest";
import { installPart, type PartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { Assembler } from "../src/backend/wasm/emitter.js";
import { radixIntPart } from "../src/backend/wasm/assembler/coerce/radix-int.js";
import { radixScanPart } from "../src/backend/wasm/assembler/coerce/radix-scan.js";
import { decimalScanPart } from "../src/backend/wasm/assembler/coerce/decimal-scan.js";
import { toNumberPart } from "../src/backend/wasm/assembler/coerce/to-number.js";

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

  test("refuses a property that is not a plain method", () => {
    class C {}
    const getter = Object.defineProperty({}, "g", { get: () => () => 1, enumerable: true }) as PartMethods;
    expect(() => installPart(C, getter)).toThrow(/g is not a plain method/);
    expect(() => installPart(C, { n: 1 } as unknown as PartMethods)).toThrow(/n is not a plain method/);
    expect(Object.getOwnPropertyNames(C.prototype)).toEqual(["constructor"]);
  });
});

describe("the Assembler's parts", () => {
  const parts: [string, object][] = [
    ["radixIntPart", radixIntPart],
    ["radixScanPart", radixScanPart],
    ["decimalScanPart", decimalScanPart],
    ["toNumberPart", toNumberPart],
  ];

  test("every method of every part is on Assembler.prototype, as installed, not enumerable", () => {
    for (const [name, part] of parts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(Assembler.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });
});
