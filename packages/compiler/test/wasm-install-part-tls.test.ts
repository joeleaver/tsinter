/* The parts of the split node:tls builders, as their files install them,
 * and a real instance, whose fields must not hide them: TlsBuilder
 * (tls.ts, parts under tlsb/) and X509Builder (tls-x509.ts, parts under
 * tls-x509b/). installPart itself: wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/backend/wasm/assembler/install-part.js";
import { TlsBuilder } from "../src/backend/wasm/tls.js";
import { tlsHostPart } from "../src/backend/wasm/tlsb/host.js";
import { tlsSecureContextPart } from "../src/backend/wasm/tlsb/secure-context.js";
import { tlsServerPart } from "../src/backend/wasm/tlsb/server.js";
import { tlsClientPart } from "../src/backend/wasm/tlsb/client.js";
import { tlsIdentityPart } from "../src/backend/wasm/tlsb/identity.js";
import { tlsCaStorePart } from "../src/backend/wasm/tlsb/ca-store.js";
import { X509Builder } from "../src/backend/wasm/tls-x509.js";
import { x509PemWritePart } from "../src/backend/wasm/tls-x509b/pem-write.js";
import { x509Sha1Part } from "../src/backend/wasm/tls-x509b/sha1.js";
import { x509PemReadPart } from "../src/backend/wasm/tls-x509b/pem-read.js";
import { x509DerPart } from "../src/backend/wasm/tls-x509b/der.js";
import { x509InfoPart } from "../src/backend/wasm/tls-x509b/info.js";
import { x509InetPart } from "../src/backend/wasm/tls-x509b/inet.js";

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

describe("the X509Builder's parts", () => {
  const x509Parts: [string, object][] = [
    ["x509PemWritePart", x509PemWritePart],
    ["x509Sha1Part", x509Sha1Part],
    ["x509PemReadPart", x509PemReadPart],
    ["x509DerPart", x509DerPart],
    ["x509InfoPart", x509InfoPart],
    ["x509InetPart", x509InetPart],
  ];

  test("the parts listed here are exactly the parts tls-x509.ts installs", () => {
    const listed = x509Parts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(X509Builder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on X509Builder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of x509Parts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(X509Builder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("an X509Builder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof X509Builder>[0];
    const deps = {} as ConstructorParameters<typeof X509Builder>[1];
    const xb = new X509Builder(mb, deps);
    const names = installedPartMethods(X509Builder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(xb, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(xb, "fns")).toBe(true);
    expect(Object.hasOwn(xb, "globalsField")).toBe(true);
  });
});
