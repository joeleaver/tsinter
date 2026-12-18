/* unions.ts's UnionBuilder, force-emitted directly against ModuleBuilder —
 * NOT through IR/the emitter — the SAME reason wasm-bytes-validate.test.ts
 * calls BytesBuilder directly: this is the sole way to reach `retag`
 * before any IR-level caller exists in the compiled pipeline. Increment
 * 19's %gen.suspend/%gen.complete (statemachine.ts's yieldT/retT-into-V
 * retagging) are `retag`'s first real callers, but the retag MECHANISM
 * itself has no generator dependency at all — testing it here, against a
 * bare pair of hand-built unions, isolates the one thing that matters most
 * for correctness: a wrong TAG NUMBER here is a SILENT MISCOMPILE (the
 * wrong arm-struct gets read back downstream), never a validation failure,
 * so "WebAssembly.validate passes" alone is not enough — this file also
 * calls the retag helper through a real WebAssembly.instantiate and reads
 * the resulting tag back for every FROM arm (and the payload too, for
 * the two that carry one — a unit arm has none to check, by design). */
import type { ClassInfo } from "../src/backend/wasm/classes.js";
import { UnionClasses } from "../src/backend/wasm/union-classes.js";
import { expect, test } from "vitest";
import { Code } from "../src/backend/wasm/code.js";
import { F64, I32, ModuleBuilder, type ValType } from "../src/backend/wasm/module.js";
import { UNDEF_UNION_TAG } from "../src/backend/wasm/undef.js";
import { boxTag, UnionBuilder } from "../src/backend/wasm/unions.js";
import { usesClassUnions } from "../src/ir/class-unions.js";
import type { IrType } from "../src/ir/nodes.js";

const F64_T: IrType = { kind: "f64" };
const BOOL_T: IrType = { kind: "bool" };
const UNDEFINED_T: IrType = { kind: "undefinedT" };

test("unions.ts: retag re-tags every FROM arm into its TO position, tag AND payload both correct — direct, bypassing IR entirely", async () => {
  const mb = new ModuleBuilder();
  // Trivial structural stubs (wrong behavior, right types) for the deps
  // retag() never actually calls — it only uses armStruct/unitGlobal/
  // dispatch/mapTypeSoft, none of which touch strEq/f64ToStr/
  // bytesToStrUtf8/strRef/lit. Present only because UnionDeps requires
  // them structurally.
  const strRef: ValType = { kind: "ref", nullable: true, typeIndex: mb.arrayType("i16", true) };
  const unions = new UnionBuilder(mb, {
    strEq: () => {
      throw new Error("not used by retag");
    },
    f64ToStr: () => {
      throw new Error("not used by retag");
    },
    bytesToStrUtf8: () => {
      throw new Error("not used by retag");
    },
    strRef: () => strRef,
    lit: () => {
      throw new Error("not used by retag");
    },
  });

  // FROM union: [f64, bool, undefined] — structurally the SAME shape as
  // 2014-generators-values.ts's mixed(): Generator<number | string, void,
  // unknown> yield channel (two payload-carrying arms, each its own wasm
  // VALUE TYPE, plus the unconditional undefined arm every generator
  // channel gets), with bool substituted for string to skip unrelated
  // string-type scaffolding — the mechanism under test (dispatch, extract,
  // re-wrap) does not care which concrete arm kinds it moves. The
  // undefined arm exercises retag's OWN unit-arm branch (unions.ts's own
  // "no payload to move" case) — otherwise unmeasured by any test, and
  // the one path a degenerate (all-unit) V, stage B's own territory,
  // leans on entirely.
  const fromArms: IrType[] = [F64_T, BOOL_T, UNDEFINED_T];
  // TO union (V): same three arms, same order — a real V for THIS
  // channel pair would coincide with fromArms exactly (retT is void here,
  // contributing nothing beyond the unconditional undefined arm already
  // present), which is what makes this scenario realistic rather than
  // synthetic; the mechanism does not require FROM and TO to agree, but
  // this specific shape's DOES.
  const toArms: IrType[] = [F64_T, BOOL_T, UNDEFINED_T];
  const toTag = (t: IrType): number => toArms.findIndex((a) => a.kind === t.kind);
  const mapTypeSoft = (t: IrType): ValType => (t.kind === "f64" ? F64 : I32);

  // No class arms, so no arm is refined (the test below covers refining).
  const retagIdx = unions.retag("from-key", fromArms, "to-key", toTag, mapTypeSoft, () => null);
  const fromF64Struct = unions.armStruct("from-key", 0, F64);
  const fromBoolStruct = unions.armStruct("from-key", 1, I32);
  const toF64Struct = unions.armStruct("to-key", 0, F64);
  const toBoolStruct = unions.armStruct("to-key", 1, I32);

  const exported: string[] = [];
  function wrapperFn(name: string, resultType: ValType, build: (c: Code) => void): void {
    const idx = mb.declareFunc(mb.funcType([], [resultType]), name);
    const c = new Code();
    build(c);
    mb.setBody(idx, [], c.bytes());
    mb.exportFunc(name, idx);
    exported.push(name);
  }

  // FROM tag 0 (f64, payload 3.5) -> retag -> read the TO tag AND payload.
  wrapperFn("test_f64_tag", I32, (c) => {
    c.i32Const(0);
    c.f64Const(3.5);
    c.structNew(fromF64Struct);
    c.call(retagIdx);
    c.structGet(unions.base(), 0);
  });
  wrapperFn("test_f64_payload", F64, (c) => {
    c.i32Const(0);
    c.f64Const(3.5);
    c.structNew(fromF64Struct);
    c.call(retagIdx);
    c.refCast(toF64Struct);
    c.structGet(toF64Struct, 1);
  });
  // FROM tag 1 (bool, payload true) -> retag -> read the TO tag AND payload.
  wrapperFn("test_bool_tag", I32, (c) => {
    c.i32Const(1);
    c.i32Const(1);
    c.structNew(fromBoolStruct);
    c.call(retagIdx);
    c.structGet(unions.base(), 0);
  });
  wrapperFn("test_bool_payload", I32, (c) => {
    c.i32Const(1);
    c.i32Const(1);
    c.structNew(fromBoolStruct);
    c.call(retagIdx);
    c.refCast(toBoolStruct);
    c.structGet(toBoolStruct, 1);
  });
  // Undefined (no payload) -> retag -> read the TO tag. Every union's
  // undefined is one immortal instance (unions.ts's header), so there is
  // no FROM-specific struct to build here, unlike the payload arms above.
  wrapperFn("test_undef_tag", I32, (c) => {
    c.globalGet(unions.undefGlobal());
    c.call(retagIdx);
    c.structGet(unions.base(), 0);
  });

  const bytes = mb.emit();
  expect(WebAssembly.validate(bytes)).toBe(true);
  const { instance } = await WebAssembly.instantiate(bytes, {});

  // TAG: f64 lands at TO position 0, bool at TO position 1 — exactly
  // toArms' own typeKey-independent order here (this test picks it
  // directly; %gen.suspend/%gen.complete's real callers derive it from
  // computeGenResultArms, covered separately in wasm-statemachine.test.ts).
  expect((instance.exports["test_f64_tag"] as () => number)()).toBe(0);
  expect((instance.exports["test_bool_tag"] as () => number)()).toBe(1);
  expect((instance.exports["test_undef_tag"] as () => number)()).toBe(UNDEF_UNION_TAG);
  // PAYLOAD: the value itself survives the re-wrap unchanged — the
  // silent-miscompile risk this file exists to rule out is a WRONG TAG,
  // not a corrupted payload, but pinning both leaves no gap.
  expect((instance.exports["test_f64_payload"] as () => number)()).toBe(3.5);
  expect((instance.exports["test_bool_payload"] as () => number)()).toBe(1);
});

test("unions.ts: retag calls the TO arm's refine on the new box, and only for the arm that has one", async () => {
  const mb = new ModuleBuilder();
  const strRef: ValType = { kind: "ref", nullable: true, typeIndex: mb.arrayType("i16", true) };
  const unused = (): never => {
    throw new Error("not used by retag");
  };
  const unions = new UnionBuilder(mb, { strEq: unused, f64ToStr: unused, bytesToStrUtf8: unused, strRef: () => strRef, lit: unused });

  // FROM [f64, bool, undefined] to TO [bool, f64, undefined, f64 over 10]:
  // the positions differ, so a refine looked up by the FROM tag is caught.
  // The refiner moves an f64 box over 10 from tag 1 to tag 3, as a class
  // arm's moves a descendant's instance (union-classes.ts).
  const fromArms: IrType[] = [F64_T, BOOL_T, UNDEFINED_T];
  const toArms: IrType[] = [BOOL_T, F64_T, UNDEFINED_T];
  const BIG = 3;
  const toF64 = unions.armStruct("to-key", 1, F64);
  const toBig = unions.armStruct("to-key", BIG, F64);
  const refiner = mb.declareFunc(mb.funcType([unions.baseRef()], [unions.baseRef()]), "refine");
  const rc = new Code();
  rc.localGet(0);
  rc.refCast(toF64);
  rc.structGet(toF64, 1);
  rc.f64Const(10);
  rc.f64Gt();
  rc.ifVoid();
  rc.i32Const(BIG);
  rc.localGet(0);
  rc.refCast(toF64);
  rc.structGet(toF64, 1);
  rc.structNew(toBig);
  rc.return_();
  rc.end();
  rc.localGet(0);
  mb.setBody(refiner, [], rc.bytes());

  const asked: number[] = [];
  const retagIdx = unions.retag(
    "from-key",
    fromArms,
    "to-key",
    (t) => toArms.findIndex((a) => a.kind === t.kind),
    (t) => (t.kind === "f64" ? F64 : I32),
    (tTag) => {
      asked.push(tTag);
      return tTag === 1 ? refiner : null;
    },
  );
  expect(asked).toEqual([1, 0]); // the two payload arms, by TO tag

  const read = (name: string, push: (c: Code) => void, result: ValType, struct: number | null): void => {
    const idx = mb.declareFunc(mb.funcType([], [result]), name);
    const c = new Code();
    push(c);
    c.call(retagIdx);
    if (struct !== null) c.refCast(struct);
    c.structGet(struct ?? unions.base(), struct === null ? 0 : 1);
    mb.setBody(idx, [], c.bytes());
    mb.exportFunc(name, idx);
  };
  const f64Box = (v: number) => (c: Code): void => {
    c.i32Const(0);
    c.f64Const(v);
    c.structNew(unions.armStruct("from-key", 0, F64));
  };
  const trueBox = (c: Code): void => {
    c.i32Const(1);
    c.i32Const(1);
    c.structNew(unions.armStruct("from-key", 1, I32));
  };
  read("small_tag", f64Box(3.5), I32, null);
  read("small_payload", f64Box(3.5), F64, toF64);
  read("big_tag", f64Box(11.5), I32, null);
  read("big_payload", f64Box(11.5), F64, toBig);
  read("bool_tag", trueBox, I32, null);
  read("bool_payload", trueBox, I32, unions.armStruct("to-key", 0, I32));
  read("undef_tag", (c) => c.globalGet(unions.undefGlobal()), I32, null);

  const bytes = mb.emit();
  expect(WebAssembly.validate(bytes)).toBe(true);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const got = (name: string): number => (instance.exports[name] as () => number)();
  expect([got("small_tag"), got("small_payload")]).toEqual([1, 3.5]);
  expect([got("big_tag"), got("big_payload")]).toEqual([BIG, 11.5]);
  expect([got("bool_tag"), got("bool_payload")]).toEqual([0, 1]);
  expect(got("undef_tag")).toBe(UNDEF_UNION_TAG);
});

test("unions.ts: undefined is one box in every union, wherever its arm stands; null keeps its arm's number", () => {
  const mb = new ModuleBuilder();
  const unused = (): never => {
    throw new Error("not used");
  };
  const unions = new UnionBuilder(mb, { strEq: unused, f64ToStr: unused, bytesToStrUtf8: unused, strRef: unused, lit: unused, bigTruthy: unused, bigEq: unused, bigToStr: unused });
  const NULL: IrType = { kind: "nullT" };
  for (const arms of [[UNDEFINED_T, F64_T], [F64_T, UNDEFINED_T], [F64_T, NULL, UNDEFINED_T], [UNDEFINED_T, NULL, BOOL_T]]) {
    const at = arms.indexOf(UNDEFINED_T);
    expect(boxTag(arms, at)).toBe(UNDEF_UNION_TAG);
    expect(unions.unitGlobal(arms, at)).toBe(unions.undefGlobal());
    arms.forEach((a, i) => {
      if (i === at) return;
      expect(boxTag(arms, i)).toBe(i);
      if (a === NULL) expect(unions.unitGlobal(arms, i)).not.toBe(unions.undefGlobal());
      else expect(() => unions.unitGlobal(arms, i)).toThrow("not a unit");
    });
  }
  expect(() => unions.unitGlobal([F64_T], 1)).toThrow("not a unit");
});

test("union-classes.ts: a program without class-union constructs refines and widens nothing", () => {
  const info = (pre: number, post: number): ClassInfo => ({ meta: { pre, post } }) as ClassInfo;
  const infos = new Map([["Base", info(1, 2)], ["Leaf", info(2, 2)], ["Other", info(3, 3)]]);
  const arms: IrType[] = ["Base", "Leaf", "Other"].map((className) => ({ kind: "object", className }));
  const unused = (): never => {
    throw new Error("nothing to build");
  };
  const classes = new UnionClasses(new ModuleBuilder(), false, unused, { unions: unused, classInfo: (n) => infos.get(n) ?? null, softType: unused });
  for (const tag of [0, 1, 2]) {
    expect(classes.refine("key", arms, tag)).toBe(null);
    expect(classes.widen("key", arms, tag)).toBe(null);
  }
});

test("class-unions.ts: a construct in a function nothing reaches leaves the program as it was", () => {
  const mod = {
    functions: [
      { name: "main", body: [] },
      { name: "dead", body: [{ kind: "unionNarrow", unionId: "u", classUnion: true }] },
    ],
    unions: [{ id: "u", arms: [{ kind: "object", className: "A" }, { kind: "object", className: "B" }] as IrType[] }],
  };
  expect(usesClassUnions(mod, () => new Set(["main"]))).toBe(false);
  expect(usesClassUnions(mod, () => new Set(["main", "dead"]))).toBe(true);
});
