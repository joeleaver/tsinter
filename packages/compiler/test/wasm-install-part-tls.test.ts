/* The parts of the split node:tls builder, as its file installs them,
 * and a real instance, whose fields must not hide them: TlsBuilder
 * (tls.ts, parts under tlsb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { TlsBuilder } from "../src/backend/wasm/tls.js";
import { tlsHostPart } from "../src/backend/wasm/tlsb/host.js";
import { tlsSecureContextPart } from "../src/backend/wasm/tlsb/secure-context.js";
import { tlsServerPart } from "../src/backend/wasm/tlsb/server.js";
import { tlsClientPart } from "../src/backend/wasm/tlsb/client.js";
import { tlsIdentityPart } from "../src/backend/wasm/tlsb/identity.js";
import { tlsCaStorePart } from "../src/backend/wasm/tlsb/ca-store.js";

describe("the TlsBuilder's parts", () => {
  const tlsParts: [string, object][] = [
    ["tlsHostPart", tlsHostPart],
    ["tlsSecureContextPart", tlsSecureContextPart],
    ["tlsServerPart", tlsServerPart],
    ["tlsClientPart", tlsClientPart],
    ["tlsIdentityPart", tlsIdentityPart],
    ["tlsCaStorePart", tlsCaStorePart],
  ];

  test("the parts listed here are exactly the parts tls.ts installs", () => {
    const listed = tlsParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(TlsBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on TlsBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of tlsParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(TlsBuilder.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a TlsBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof TlsBuilder>[0];
    const deps = {} as ConstructorParameters<typeof TlsBuilder>[1];
    const tb = new TlsBuilder(mb, deps);
    const names = installedPartMethods(TlsBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(tb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(tb, "fns")).toBe(true);
    expect(Object.hasOwn(tb, "globalsField")).toBe(true);
  });
});
