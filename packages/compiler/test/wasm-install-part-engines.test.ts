/* The parts of the split engines, as each class's file installs them,
 * and a real instance of each, whose fields must not hide them:
 * RegexInterpreterBuilder (regex-interpreter.ts, parts under reinterp/),
 * UrlEngine (url-whatwg.ts, parts under urlw/), FunctionLowering
 * (smb/function-lowering.ts, parts under smb/), RegexCompilerBuilder
 * (regex-compiler.ts, parts under rxc/) and DateBuilder (date.ts, parts
 * under dateb/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { RegexInterpreterBuilder } from "../src/backend/wasm/regex-interpreter.js";
import { reInterpSupportPart } from "../src/backend/wasm/reinterp/support.js";
import { reInterpCapturesPart } from "../src/backend/wasm/reinterp/captures.js";
import { reInterpCharsPart } from "../src/backend/wasm/reinterp/chars.js";
import { reInterpBacktrackPart } from "../src/backend/wasm/reinterp/backtrack.js";
import { reInterpBackrefClassesPart } from "../src/backend/wasm/reinterp/backref-classes.js";
import { reInterpDispatchPart } from "../src/backend/wasm/reinterp/dispatch.js";
import { reInterpExecPart } from "../src/backend/wasm/reinterp/exec.js";
import { reInterpExecAtPart } from "../src/backend/wasm/reinterp/exec-at.js";
import { UrlEngine } from "../src/backend/wasm/url-whatwg.js";
import { urlwPlumbingPart } from "../src/backend/wasm/urlw/plumbing.js";
import { urlwTypeAccessorsPart } from "../src/backend/wasm/urlw/type-accessors.js";
import { urlwScanPart } from "../src/backend/wasm/urlw/scan.js";
import { urlwHostPart } from "../src/backend/wasm/urlw/host.js";
import { urlwParserPart } from "../src/backend/wasm/urlw/parser.js";
import { urlwApiPart } from "../src/backend/wasm/urlw/api.js";
import { urlwUtf16Part } from "../src/backend/wasm/urlw/utf16.js";
import { urlwSearchParamsPart } from "../src/backend/wasm/urlw/search-params.js";
import { urlwFileUrlsPart } from "../src/backend/wasm/urlw/file-urls.js";
import { urlwHttpClientPart } from "../src/backend/wasm/urlw/http-client.js";
import { FunctionLowering } from "../src/backend/wasm/smb/function-lowering.js";
import { smbEntryPart } from "../src/backend/wasm/smb/entry.js";
import { smbHoistPart } from "../src/backend/wasm/smb/hoist.js";
import { smbConditionalPart } from "../src/backend/wasm/smb/conditional.js";
import { smbPositionsPart } from "../src/backend/wasm/smb/positions.js";
import { smbFramePart } from "../src/backend/wasm/smb/frame.js";
import { smbCompletionPart } from "../src/backend/wasm/smb/completion.js";
import { smbStatesPart } from "../src/backend/wasm/smb/states.js";
import { smbSuspensionPart } from "../src/backend/wasm/smb/suspension.js";
import { smbControlFlowPart } from "../src/backend/wasm/smb/control-flow.js";
import { smbLeavePart } from "../src/backend/wasm/smb/leave.js";
import { smbEmittedPart } from "../src/backend/wasm/smb/emitted.js";
import { RegexCompilerBuilder } from "../src/backend/wasm/regex-compiler.js";
import { rxcInlinePart } from "../src/backend/wasm/rxc/inline.js";
import { rxcPatternAccessPart } from "../src/backend/wasm/rxc/pattern-access.js";
import { rxcBytecodePart } from "../src/backend/wasm/rxc/bytecode.js";
import { rxcCharRangesPart } from "../src/backend/wasm/rxc/char-ranges.js";
import { rxcUnicodePropertyPart } from "../src/backend/wasm/rxc/unicode-property.js";
import { rxcEscapesClassesPart } from "../src/backend/wasm/rxc/escapes-classes.js";
import { rxcCapturesPart } from "../src/backend/wasm/rxc/captures.js";
import { rxcQuantifierPart } from "../src/backend/wasm/rxc/quantifier.js";
import { rxcAtomsPart } from "../src/backend/wasm/rxc/atoms.js";
import { rxcGroupsPart } from "../src/backend/wasm/rxc/groups.js";
import { rxcParsePart } from "../src/backend/wasm/rxc/parse.js";
import { rxcAnnexBPart } from "../src/backend/wasm/rxc/annex-b.js";
import { DateBuilder } from "../src/backend/wasm/date.js";
import { dateSupportPart } from "../src/backend/wasm/dateb/support.js";
import { dateCivilPart } from "../src/backend/wasm/dateb/civil.js";
import { dateIsoPart } from "../src/backend/wasm/dateb/iso.js";
import { dateUtcPart } from "../src/backend/wasm/dateb/utc.js";
import { dateScanPart } from "../src/backend/wasm/dateb/scan.js";
import { dateGrammar1Part } from "../src/backend/wasm/dateb/grammar1.js";
import { dateGrammar2Part } from "../src/backend/wasm/dateb/grammar2.js";
import { dateZonePart } from "../src/backend/wasm/dateb/zone.js";
import { dateParsePart } from "../src/backend/wasm/dateb/parse.js";

describe("the RegexInterpreterBuilder's parts", () => {
  const reInterpParts: [string, object][] = [
    ["reInterpSupportPart", reInterpSupportPart],
    ["reInterpCapturesPart", reInterpCapturesPart],
    ["reInterpCharsPart", reInterpCharsPart],
    ["reInterpBacktrackPart", reInterpBacktrackPart],
    ["reInterpBackrefClassesPart", reInterpBackrefClassesPart],
    ["reInterpDispatchPart", reInterpDispatchPart],
    ["reInterpExecPart", reInterpExecPart],
    ["reInterpExecAtPart", reInterpExecAtPart],
  ];

  test("the parts listed here are exactly the parts regex-interpreter.ts installs", () => {
    const listed = reInterpParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexInterpreterBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on RegexInterpreterBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of reInterpParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(RegexInterpreterBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a RegexInterpreterBuilder instance has no own property named like a method installPart put on its prototype", () => {
    // The constructor builds the bytecode and capture array types and the
    // \s / \S tables, so it needs a real ModuleBuilder.
    const mb = new ModuleBuilder();
    const ri = new RegexInterpreterBuilder(mb, mb.arrayType("i16", true));
    const names = installedPartMethods(RegexInterpreterBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ri, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ri, "fns")).toBe(true);
    expect(Object.hasOwn(ri, "scratchGlobals")).toBe(true);
  });
});

describe("the UrlEngine's parts", () => {
  const urlwParts: [string, object][] = [
    ["urlwPlumbingPart", urlwPlumbingPart],
    ["urlwTypeAccessorsPart", urlwTypeAccessorsPart],
    ["urlwScanPart", urlwScanPart],
    ["urlwHostPart", urlwHostPart],
    ["urlwParserPart", urlwParserPart],
    ["urlwApiPart", urlwApiPart],
    ["urlwUtf16Part", urlwUtf16Part],
    ["urlwSearchParamsPart", urlwSearchParamsPart],
    ["urlwFileUrlsPart", urlwFileUrlsPart],
    ["urlwHttpClientPart", urlwHttpClientPart],
  ];

  test("the parts listed here are exactly the parts url-whatwg.ts installs", () => {
    const listed = urlwParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(UrlEngine)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on UrlEngine.prototype, as installed, not enumerable", () => {
    for (const [name, part] of urlwParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(UrlEngine.prototype, key);
        const own = Object.getOwnPropertyDescriptor(part, key);
        if (own?.get !== undefined) {
          expect(d?.get, `${name}.${key}`).toBe(own.get);
          expect(d?.set, `${name}.${key}`).toBeUndefined();
        } else expect(d?.value, `${name}.${key}`).toBe(own?.value);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a UrlEngine instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof UrlEngine>[0];
    const deps = {} as ConstructorParameters<typeof UrlEngine>[1];
    const ue = new UrlEngine(mb, deps);
    const names = installedPartMethods(UrlEngine);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(ue, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(ue, "fns")).toBe(true);
    expect(Object.hasOwn(ue, "obT16_")).toBe(true);
  });
});

describe("the FunctionLowering's parts", () => {
  const smbParts: [string, object][] = [
    ["smbEntryPart", smbEntryPart],
    ["smbHoistPart", smbHoistPart],
    ["smbConditionalPart", smbConditionalPart],
    ["smbPositionsPart", smbPositionsPart],
    ["smbFramePart", smbFramePart],
    ["smbCompletionPart", smbCompletionPart],
    ["smbStatesPart", smbStatesPart],
    ["smbSuspensionPart", smbSuspensionPart],
    ["smbControlFlowPart", smbControlFlowPart],
    ["smbLeavePart", smbLeavePart],
    ["smbEmittedPart", smbEmittedPart],
  ];

  test("the parts listed here are exactly the parts function-lowering.ts installs", () => {
    const listed = smbParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(FunctionLowering)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on FunctionLowering.prototype, as installed, not enumerable", () => {
    for (const [name, part] of smbParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(FunctionLowering.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a FunctionLowering instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor reads only the function's loc, name, return type,
    // generator and locals.
    const mod = {} as ConstructorParameters<typeof FunctionLowering>[0];
    const fn = { locals: [] } as unknown as ConstructorParameters<typeof FunctionLowering>[1];
    const fl = new FunctionLowering(mod, fn, () => {});
    const names = installedPartMethods(FunctionLowering);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(fl, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(fl, "states")).toBe(true);
    expect(Object.hasOwn(fl, "refuse")).toBe(true);
  });
});

describe("the RegexCompilerBuilder's parts", () => {
  const rxcParts: [string, object][] = [
    ["rxcInlinePart", rxcInlinePart],
    ["rxcPatternAccessPart", rxcPatternAccessPart],
    ["rxcBytecodePart", rxcBytecodePart],
    ["rxcCharRangesPart", rxcCharRangesPart],
    ["rxcUnicodePropertyPart", rxcUnicodePropertyPart],
    ["rxcEscapesClassesPart", rxcEscapesClassesPart],
    ["rxcCapturesPart", rxcCapturesPart],
    ["rxcQuantifierPart", rxcQuantifierPart],
    ["rxcAtomsPart", rxcAtomsPart],
    ["rxcGroupsPart", rxcGroupsPart],
    ["rxcParsePart", rxcParsePart],
    ["rxcAnnexBPart", rxcAnnexBPart],
  ];

  test("the parts listed here are exactly the parts regex-compiler.ts installs", () => {
    const listed = rxcParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(RegexCompilerBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on RegexCompilerBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of rxcParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(RegexCompilerBuilder.prototype, key);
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
  test("a RegexCompilerBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor reads only the bytecode type and makes two array
    // types; the rest it stores.
    const mb = { arrayType: () => 0 } as unknown as ConstructorParameters<typeof RegexCompilerBuilder>[0];
    const re = { bcType: 0 } as unknown as ConstructorParameters<typeof RegexCompilerBuilder>[2];
    const rc = new RegexCompilerBuilder(mb, 0, re, () => 0);
    const names = installedPartMethods(RegexCompilerBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(rc, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(rc, "fns")).toBe(true);
    expect(Object.hasOwn(rc, "g")).toBe(true);
  });
});

describe("the DateBuilder's parts", () => {
  const dateParts: [string, object][] = [
    ["dateSupportPart", dateSupportPart],
    ["dateCivilPart", dateCivilPart],
    ["dateIsoPart", dateIsoPart],
    ["dateUtcPart", dateUtcPart],
    ["dateScanPart", dateScanPart],
    ["dateGrammar1Part", dateGrammar1Part],
    ["dateGrammar2Part", dateGrammar2Part],
    ["dateZonePart", dateZonePart],
    ["dateParsePart", dateParsePart],
  ];

  test("the parts listed here are exactly the parts date.ts installs", () => {
    const listed = dateParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DateBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on DateBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dateParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(DateBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part member would be an
  // own property of every instance and hide the member.
  test("a DateBuilder instance has no own property named like a member installPart put on its prototype", () => {
    // The constructor only stores its arguments.
    const mb = {} as ConstructorParameters<typeof DateBuilder>[0];
    const deps = {} as ConstructorParameters<typeof DateBuilder>[1];
    const db = new DateBuilder(mb, deps);
    const names = installedPartMethods(DateBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(db, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(db, "fns")).toBe(true);
    expect(Object.hasOwn(db, "deps")).toBe(true);
  });
});
