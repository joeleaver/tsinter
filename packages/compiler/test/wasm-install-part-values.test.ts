/* The parts of the split builders of value representations, as each
 * class's file installs them, and a real instance of each, whose fields
 * must not hide them: BytesBuilder (typedarrays.ts, parts under typed/),
 * DynBuilder (dyn.ts, parts under dynb/), VecBuilder (arrays.ts, parts
 * under vec/), MapBuilder (maps.ts, parts under map/) and ObjModel
 * (objmodel.ts, parts under om/). installPart itself:
 * wasm-install-part.test.ts. */
import { describe, expect, test } from "vitest";
import { installedPartMethods } from "../src/partial-class/install-part.js";
import { BytesBuilder, type BytesDeps } from "../src/backend/wasm/typedarrays.js";
import { ModuleBuilder } from "../src/backend/wasm/module.js";
import { bytesElementPart } from "../src/backend/wasm/typed/element.js";
import { bytesArrayBufferPart } from "../src/backend/wasm/typed/array-buffer.js";
import { bytesConstructPart } from "../src/backend/wasm/typed/construct.js";
import { bytesArrayMethodsPart } from "../src/backend/wasm/typed/array-methods.js";
import { bytesErrorsPart } from "../src/backend/wasm/typed/errors.js";
import { bytesBufferIntPart } from "../src/backend/wasm/typed/buffer-int.js";
import { bytesBufferFloatPart } from "../src/backend/wasm/typed/buffer-float.js";
import { bytesBufferVarPart } from "../src/backend/wasm/typed/buffer-var.js";
import { bytesBufferSearchPart } from "../src/backend/wasm/typed/buffer-search.js";
import { bytesBufferFillPart } from "../src/backend/wasm/typed/buffer-fill.js";
import { bytesBufferCompareCopyPart } from "../src/backend/wasm/typed/buffer-compare-copy.js";
import { bytesEncodingPart } from "../src/backend/wasm/typed/encoding.js";
import { bytesToStringPart } from "../src/backend/wasm/typed/to-string.js";
import { bytesFromStringPart } from "../src/backend/wasm/typed/from-string.js";
import { bytesWriteStringPart } from "../src/backend/wasm/typed/write-string.js";
import { bytesConcatPart } from "../src/backend/wasm/typed/concat.js";
import { bytesDataViewPart } from "../src/backend/wasm/typed/data-view.js";
import { DynBuilder } from "../src/backend/wasm/dyn.js";
import { dynBasePart } from "../src/backend/wasm/dynb/base.js";
import { dynObjPart } from "../src/backend/wasm/dynb/obj.js";
import { dynBuiltinMethodsPart } from "../src/backend/wasm/dynb/builtin-methods.js";
import { dynForOfMapsPart } from "../src/backend/wasm/dynb/for-of-maps.js";
import { dynIterCursorPart } from "../src/backend/wasm/dynb/iter-cursor.js";
import { dynTypedUrlPart } from "../src/backend/wasm/dynb/typed-url.js";
import { dynRegexPart } from "../src/backend/wasm/dynb/regex.js";
import { dynLinkedObjectsPart } from "../src/backend/wasm/dynb/linked-objects.js";
import { dynKeyIndexPart } from "../src/backend/wasm/dynb/key-index.js";
import { dynFuncPart } from "../src/backend/wasm/dynb/func.js";
import { dynReceiverConstsPart } from "../src/backend/wasm/dynb/receiver-consts.js";
import { dynViewsPart } from "../src/backend/wasm/dynb/views.js";
import { dynViewOpsPart } from "../src/backend/wasm/dynb/view-ops.js";
import { dynViewExtrasPart } from "../src/backend/wasm/dynb/view-extras.js";
import { dynFrontsPart } from "../src/backend/wasm/dynb/fronts.js";
import { dynEqualityPart } from "../src/backend/wasm/dynb/equality.js";
import { dynDeepEqualPart } from "../src/backend/wasm/dynb/deep-equal.js";
import { dynArrayTextPart } from "../src/backend/wasm/dynb/array-text.js";
import { dynToStringPart } from "../src/backend/wasm/dynb/to-string.js";
import { dynToStringUserPart } from "../src/backend/wasm/dynb/to-string-user.js";
import { dynToPrimitivePart } from "../src/backend/wasm/dynb/to-primitive.js";
import { dynErrorStringsPart } from "../src/backend/wasm/dynb/error-strings.js";
import { dynErrorGuardsPart } from "../src/backend/wasm/dynb/error-guards.js";
import { dynKeysOrderPart } from "../src/backend/wasm/dynb/keys-order.js";
import { dynKeyGetPart } from "../src/backend/wasm/dynb/key-get.js";
import { dynKindsPart } from "../src/backend/wasm/dynb/kinds.js";
import { dynKeySetPart } from "../src/backend/wasm/dynb/key-set.js";
import { dynHasKeyPart } from "../src/backend/wasm/dynb/has-key.js";
import { dynErrorUserPart } from "../src/backend/wasm/dynb/error-user.js";
import { dynObjWalkPart } from "../src/backend/wasm/dynb/obj-walk.js";
import { dynAssignPart } from "../src/backend/wasm/dynb/assign.js";
import { dynIterProtocolPart } from "../src/backend/wasm/dynb/iter-protocol.js";
import { dynV8TextPart } from "../src/backend/wasm/dynb/v8-text.js";
import { dynRestCopyPart } from "../src/backend/wasm/dynb/rest-copy.js";
import { dynSpreadPart } from "../src/backend/wasm/dynb/spread.js";
import { dynTypeCheckPart } from "../src/backend/wasm/dynb/type-check.js";
import { dynErrorEncodingPart } from "../src/backend/wasm/dynb/error-encoding.js";
import { dynFnPropsPart } from "../src/backend/wasm/dynb/fn-props.js";
import { dynDispatchPart } from "../src/backend/wasm/dynb/dispatch.js";
import { dynInvokeRawPart } from "../src/backend/wasm/dynb/invoke-raw.js";
import { dynStrReplacePart } from "../src/backend/wasm/dynb/str-replace.js";
import { dynAccessorsPart } from "../src/backend/wasm/dynb/accessors.js";
import { VecBuilder } from "../src/backend/wasm/arrays.js";
import { vecReadPart } from "../src/backend/wasm/vec/read.js";
import { vecWritePart } from "../src/backend/wasm/vec/write.js";
import { vecJoinPart } from "../src/backend/wasm/vec/join.js";
import { vecSearchPart } from "../src/backend/wasm/vec/search.js";
import { vecCopyPart } from "../src/backend/wasm/vec/copy.js";
import { MapBuilder } from "../src/backend/wasm/maps.js";
import { mapHashPart } from "../src/backend/wasm/map/hash.js";
import { mapTablePart } from "../src/backend/wasm/map/table.js";
import { mapInsertPart } from "../src/backend/wasm/map/insert.js";
import { mapOpsPart } from "../src/backend/wasm/map/ops.js";
import { mapIterPart } from "../src/backend/wasm/map/iter.js";
import { mapConvertPart } from "../src/backend/wasm/map/convert.js";
import { ObjModel } from "../src/backend/wasm/objmodel.js";
import { omKitPart } from "../src/backend/wasm/om/kit.js";
import { omEntriesPart } from "../src/backend/wasm/om/entries.js";
import { omCellsPart } from "../src/backend/wasm/om/cells.js";
import { omSetPart } from "../src/backend/wasm/om/set.js";
import { omProtoPart } from "../src/backend/wasm/om/proto.js";
import { omDefinePart } from "../src/backend/wasm/om/define.js";
import { omDescriptorsPart } from "../src/backend/wasm/om/descriptors.js";
import { omKeysPart } from "../src/backend/wasm/om/keys.js";
import { omDeletePart } from "../src/backend/wasm/om/delete.js";
import { omIntegrityPart } from "../src/backend/wasm/om/integrity.js";
import { omConstructPart } from "../src/backend/wasm/om/construct.js";
import { omBindPart } from "../src/backend/wasm/om/bind.js";
import { omDynClassPart } from "../src/backend/wasm/om/dyn-class.js";

describe("the BytesBuilder's parts", () => {
  const bytesParts: [string, object][] = [
    ["bytesElementPart", bytesElementPart],
    ["bytesArrayBufferPart", bytesArrayBufferPart],
    ["bytesConstructPart", bytesConstructPart],
    ["bytesArrayMethodsPart", bytesArrayMethodsPart],
    ["bytesErrorsPart", bytesErrorsPart],
    ["bytesBufferIntPart", bytesBufferIntPart],
    ["bytesBufferFloatPart", bytesBufferFloatPart],
    ["bytesBufferVarPart", bytesBufferVarPart],
    ["bytesBufferSearchPart", bytesBufferSearchPart],
    ["bytesBufferFillPart", bytesBufferFillPart],
    ["bytesBufferCompareCopyPart", bytesBufferCompareCopyPart],
    ["bytesEncodingPart", bytesEncodingPart],
    ["bytesToStringPart", bytesToStringPart],
    ["bytesFromStringPart", bytesFromStringPart],
    ["bytesWriteStringPart", bytesWriteStringPart],
    ["bytesConcatPart", bytesConcatPart],
    ["bytesDataViewPart", bytesDataViewPart],
  ];

  test("the parts listed here are exactly the parts typedarrays.ts installs", () => {
    const listed = bytesParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(BytesBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on BytesBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of bytesParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(BytesBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a BytesBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as BytesDeps; // the constructor only stores it
    const bytes = new BytesBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(BytesBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(bytes, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(bytes, "fns")).toBe(true);
  });
});

describe("the DynBuilder's parts", () => {
  const dynParts: [string, object][] = [
    ["dynBasePart", dynBasePart],
    ["dynObjPart", dynObjPart],
    ["dynBuiltinMethodsPart", dynBuiltinMethodsPart],
    ["dynForOfMapsPart", dynForOfMapsPart],
    ["dynIterCursorPart", dynIterCursorPart],
    ["dynTypedUrlPart", dynTypedUrlPart],
    ["dynRegexPart", dynRegexPart],
    ["dynLinkedObjectsPart", dynLinkedObjectsPart],
    ["dynKeyIndexPart", dynKeyIndexPart],
    ["dynFuncPart", dynFuncPart],
    ["dynReceiverConstsPart", dynReceiverConstsPart],
    ["dynViewsPart", dynViewsPart],
    ["dynViewOpsPart", dynViewOpsPart],
    ["dynViewExtrasPart", dynViewExtrasPart],
    ["dynFrontsPart", dynFrontsPart],
    ["dynEqualityPart", dynEqualityPart],
    ["dynDeepEqualPart", dynDeepEqualPart],
    ["dynArrayTextPart", dynArrayTextPart],
    ["dynToStringPart", dynToStringPart],
    ["dynToStringUserPart", dynToStringUserPart],
    ["dynToPrimitivePart", dynToPrimitivePart],
    ["dynErrorStringsPart", dynErrorStringsPart],
    ["dynErrorGuardsPart", dynErrorGuardsPart],
    ["dynKeysOrderPart", dynKeysOrderPart],
    ["dynKeyGetPart", dynKeyGetPart],
    ["dynKindsPart", dynKindsPart],
    ["dynKeySetPart", dynKeySetPart],
    ["dynHasKeyPart", dynHasKeyPart],
    ["dynErrorUserPart", dynErrorUserPart],
    ["dynObjWalkPart", dynObjWalkPart],
    ["dynAssignPart", dynAssignPart],
    ["dynIterProtocolPart", dynIterProtocolPart],
    ["dynV8TextPart", dynV8TextPart],
    ["dynRestCopyPart", dynRestCopyPart],
    ["dynSpreadPart", dynSpreadPart],
    ["dynTypeCheckPart", dynTypeCheckPart],
    ["dynErrorEncodingPart", dynErrorEncodingPart],
    ["dynFnPropsPart", dynFnPropsPart],
    ["dynDispatchPart", dynDispatchPart],
    ["dynInvokeRawPart", dynInvokeRawPart],
    ["dynStrReplacePart", dynStrReplacePart],
    ["dynAccessorsPart", dynAccessorsPart],
  ];

  test("the parts listed here are exactly the parts dyn.ts installs", () => {
    const listed = dynParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(DynBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method and accessor of every part is on DynBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of dynParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        // Read descriptors, never the property: a part's getter run with
        // the part as `this` would build on the wrong object.
        const d = Object.getOwnPropertyDescriptor(DynBuilder.prototype, key);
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
  test("a DynBuilder instance has no own property named like a member installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof DynBuilder>[1]; // the constructor only stores it
    const dyn = new DynBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(DynBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(dyn, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(dyn, "fns")).toBe(true);
  });
});

describe("the VecBuilder's parts", () => {
  const vecParts: [string, object][] = [
    ["vecReadPart", vecReadPart],
    ["vecWritePart", vecWritePart],
    ["vecJoinPart", vecJoinPart],
    ["vecSearchPart", vecSearchPart],
    ["vecCopyPart", vecCopyPart],
  ];

  test("the parts listed here are exactly the parts arrays.ts installs", () => {
    const listed = vecParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(VecBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on VecBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of vecParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(VecBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a VecBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof VecBuilder>[1]; // the constructor only stores it
    const built = new VecBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(VecBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(built, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(built, "fns")).toBe(true);
  });
});

describe("the MapBuilder's parts", () => {
  const mapParts: [string, object][] = [
    ["mapHashPart", mapHashPart],
    ["mapTablePart", mapTablePart],
    ["mapInsertPart", mapInsertPart],
    ["mapOpsPart", mapOpsPart],
    ["mapIterPart", mapIterPart],
    ["mapConvertPart", mapConvertPart],
  ];

  test("the parts listed here are exactly the parts maps.ts installs", () => {
    const listed = mapParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(MapBuilder)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on MapBuilder.prototype, as installed, not enumerable", () => {
    for (const [name, part] of mapParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(MapBuilder.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("a MapBuilder instance has no own property named like a method installPart put on its prototype", () => {
    const deps = {} as ConstructorParameters<typeof MapBuilder>[1]; // the constructor only stores it
    const built = new MapBuilder(new ModuleBuilder(), deps);
    const names = installedPartMethods(MapBuilder);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(built, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(built, "fns")).toBe(true);
  });
});

describe("the ObjModel's parts", () => {
  const omParts: [string, object][] = [
    ["omKitPart", omKitPart],
    ["omEntriesPart", omEntriesPart],
    ["omCellsPart", omCellsPart],
    ["omSetPart", omSetPart],
    ["omProtoPart", omProtoPart],
    ["omDefinePart", omDefinePart],
    ["omDescriptorsPart", omDescriptorsPart],
    ["omKeysPart", omKeysPart],
    ["omDeletePart", omDeletePart],
    ["omIntegrityPart", omIntegrityPart],
    ["omConstructPart", omConstructPart],
    ["omBindPart", omBindPart],
    ["omDynClassPart", omDynClassPart],
  ];

  test("the parts listed here are exactly the parts objmodel.ts installs", () => {
    const listed = omParts.flatMap(([, part]) => Object.keys(part));
    expect([...installedPartMethods(ObjModel)].sort()).toEqual(listed.sort());
  });

  test("every method of every part is on ObjModel.prototype, as installed, not enumerable", () => {
    for (const [name, part] of omParts) {
      const keys = Object.keys(part);
      expect(keys.length, name).toBeGreaterThan(0);
      for (const key of keys) {
        const d = Object.getOwnPropertyDescriptor(ObjModel.prototype, key);
        expect(d?.value, `${name}.${key}`).toBe((part as Record<string, unknown>)[key]);
        expect(d?.enumerable, `${name}.${key}`).toBe(false);
      }
    }
  });

  // As for the Assembler: a field named like a part method would be an
  // own property of every instance and hide the method.
  test("an ObjModel instance has no own property named like a method installPart put on its prototype", () => {
    const dyn = {} as ConstructorParameters<typeof ObjModel>[0]; // the constructor only stores it
    const om = new ObjModel(dyn);
    const names = installedPartMethods(ObjModel);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => Object.hasOwn(om, n))).toEqual([]);
    // Control: the instance carries the class's fields as own properties.
    expect(Object.hasOwn(om, "d")).toBe(true);
    expect(Object.hasOwn(om, "boundType")).toBe(true);
  });
});
