/* GH #214 H0: the witness that the dyn-array check mode STOPS by name
 * (dyn-array.ts, SCRIPTC_WASM_HOLE_CHECK=1). wasm-dyn-array-check.test.ts
 * shows the check build matches Node; it cannot show the check firing,
 * because before H1 no program reaches a null slot below `len`: every
 * producer of one refuses by name first (an index write or a `length`
 * grown past the end is SC1090 at run time, `new Array(n)` SC2020,
 * `Array.from({ length })` SC2011, `[1, , 3]` SC1090), and dynamic code
 * pads gaps with `undefined` values. So, as wasm-bytes-validate.test.ts
 * does for branches no lowering reaches, this file builds DynBuilder
 * directly against ModuleBuilder and hands `arrGet` a vector whose slots
 * are null (array.new_default).
 *
 * The rig gives DynBuilder only the deps an `arrGet` read and its check
 * reach; any other dep throws when touched, so a change that makes the
 * read need more fails here loudly instead of reading a stand-in. The
 * fence keeps its message in a global and traps, so the stop's NAME is
 * read back. */
import { afterEach, describe, expect, test } from "vitest";
import { VecBuilder } from "../src/backend/wasm/arrays.js";
import { Code } from "../src/backend/wasm/code.js";
import { emitArrGet } from "../src/backend/wasm/dyn-array.js";
import { DynBuilder, type DynDeps } from "../src/backend/wasm/dyn.js";
import { I32, ModuleBuilder, type ValType } from "../src/backend/wasm/module.js";

const CHECK = "SCRIPTC_WASM_HOLE_CHECK";
const prev = process.env[CHECK];
afterEach(() => {
  if (prev === undefined) delete process.env[CHECK];
  else process.env[CHECK] = prev;
});

interface Built {
  /** read(pending): sets the pending-exception kind, reads slot 0 of a
   * two-slot vector of null slots through `arrGet`, returns 1 when the
   * read came back null. */
  read: (pending: number) => number;
  /** The fence's message, once it fired. */
  message: () => string;
}

/** Builds the rig with check mode `on`; the module's bytes and exports. */
async function build(on: boolean): Promise<{ bytes: Uint8Array; built: Built }> {
  if (on) process.env[CHECK] = "1";
  else delete process.env[CHECK];
  const mb = new ModuleBuilder();
  const strType = mb.arrayType("i16", true);
  const strRef: ValType = { kind: "ref", nullable: true, typeIndex: strType };
  const lit = (c: Code, s: string): void => {
    const units = new Uint8Array(s.length * 2);
    for (let i = 0; i < s.length; i++) {
      units[i * 2] = s.charCodeAt(i) & 0xff;
      units[i * 2 + 1] = s.charCodeAt(i) >> 8;
    }
    c.i32Const(mb.internData(units));
    c.i32Const(s.length);
    c.arrayNewData(strType, 0);
  };
  const excKindG = mb.addGlobal(I32, true, (w) => {
    w.u8(0x41);
    w.sleb(0);
  });
  const msgG = mb.addGlobal(strRef, true, (w) => {
    w.u8(0xd0);
    w.sleb(strType);
  });
  // VecBuilder only to declare the dyn vector's types (vecs.info).
  const never = (what: string) => (): never => {
    throw new Error(`the arrGet rig does not reach VecBuilder's ${what}`);
  };
  const vecs = new VecBuilder(mb, { strEq: never("strEq"), f64ToStr: never("f64ToStr"), concat: never("concat"), lit });
  // `dyn` is declared below; the deps are read only once it exists.
  const dynVecInfo = () => vecs.info("dyn", dyn.dynRef(), dyn.dynRef(), "ref");
  const reached: Partial<DynDeps> = {
    strRef: () => strRef,
    strType: () => strType,
    lit,
    arrVec: dynVecInfo,
    excKind: () => excKindG,
    fence: (c, pushMessage) => {
      pushMessage(c);
      c.globalSet(msgG);
      c.unreachable();
    },
  };
  const deps = new Proxy(reached, {
    get(target, key) {
      if (key in target) return target[key as keyof DynDeps];
      throw new Error(`the arrGet rig does not reach DynDeps.${String(key)}`);
    },
  }) as DynDeps;
  const dyn = new DynBuilder(mb, deps);

  const vec = dynVecInfo();
  const readFn = mb.declareFunc(mb.funcType([I32], [I32]), "read");
  {
    const c = new Code();
    c.localGet(0);
    c.globalSet(excKindG);
    emitArrGet(
      dyn,
      c,
      (x) => {
        x.i32Const(2);
        x.i32Const(2);
        x.arrayNewDefault(vec.bufType);
        x.structNew(vec.struct);
      },
      (x) => x.i32Const(0),
    );
    c.refIsNull();
    mb.setBody(readFn, [], c.bytes());
    mb.exportFunc("read", readFn);
  }
  const lenFn = mb.declareFunc(mb.funcType([], [I32]), "msgLen");
  {
    const c = new Code();
    c.globalGet(msgG);
    c.arrayLen();
    mb.setBody(lenFn, [], c.bytes());
    mb.exportFunc("msgLen", lenFn);
  }
  const atFn = mb.declareFunc(mb.funcType([I32], [I32]), "msgAt");
  {
    const c = new Code();
    c.globalGet(msgG);
    c.localGet(0);
    c.arrayGetU(strType);
    mb.setBody(atFn, [], c.bytes());
    mb.exportFunc("msgAt", atFn);
  }
  const bytes = mb.emit();
  expect(WebAssembly.validate(bytes)).toBe(true);
  const { instance } = await WebAssembly.instantiate(bytes);
  const x = instance.exports as Record<string, (...a: number[]) => number>;
  const message = (): string => {
    const n = x["msgLen"]!();
    let s = "";
    for (let i = 0; i < n; i++) s += String.fromCharCode(x["msgAt"]!(i));
    return s;
  };
  return { bytes, built: { read: (p) => x["read"]!(p), message } };
}

describe("dyn-array check mode stops by name (GH #214 H0)", () => {
  test("a null slot read through arrGet stops, naming the accessor and the emitting line", async () => {
    const { built } = await build(true);
    expect(() => built.read(0)).toThrow(WebAssembly.RuntimeError);
    expect(built.message()).toMatch(
      /^dyn-array check \(SCRIPTC_WASM_HOLE_CHECK\): a null slot escaped through arrGet at wasm-dyn-array-check-stop\.test\.ts:\d+$/,
    );
  });

  test("a null result with an exception pending is the calling convention's marker, not a stop", async () => {
    const { built } = await build(true);
    expect(built.read(1)).toBe(1);
  });

  test("check mode off: the same read is the raw read, no stop and no check code", async () => {
    const off = await build(false);
    const on = await build(true);
    expect(off.built.read(0)).toBe(1);
    expect(off.bytes.length).toBeLessThan(on.bytes.length);
  });
});
