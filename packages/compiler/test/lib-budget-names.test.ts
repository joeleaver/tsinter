/* SEMANTICS.md S153: a budget stop names the function it fired in when the
 * program wrote that function by name (backend/wasm/lib-budget.ts
 * budgetFunctionNames). The IR's spellings differ between the entry module
 * and the others, and between functions, methods and resumes; this pins
 * each, and that lambdas, initializers and lowering helpers stay unnamed.
 * The rows (tests/library-wasm/p4-budget-*) show the names end to end. */
import { expect, test } from "vitest";
import { budgetFunctionNames } from "../src/backend/wasm/lib-budget.js";

const classes = [
  { name: "Acc", jsName: "Acc", methods: ["add", "get:total", "set:total", "sym:iterator", "resume"] },
  { name: "%m1.Obj", jsName: "Obj", methods: ["step", "sym:iterator"] },
  { name: "%cx0", jsName: "", methods: ["step"] },
  { name: "%rt.Box", methods: ["get"] },
  { name: "Phys.Body", jsName: "Body", methods: ["step"] },
];

function names(irNames: string[]): Record<string, string | null> {
  const shown = budgetFunctionNames(irNames, classes);
  return Object.fromEntries(irNames.map((n) => [n, shown.get(n) ?? null]));
}

test("functions, in the entry module and in another", () => {
  expect(names(["spin", "%m0.spin", "pairsOf", "%pairsOf.resume", "%m1.wait", "%%m1.wait.resume"])).toEqual({
    spin: "spin",
    "%m0.spin": "spin",
    pairsOf: "pairsOf",
    "%pairsOf.resume": "pairsOf",
    "%m1.wait": "wait",
    "%%m1.wait.resume": "wait",
  });
});

test("methods, in the entry module and in another, qualified by the declaring class", () => {
  expect(
    names([
      "%Acc.add",
      "%Acc.static:make",
      "%Acc.get:total",
      "%Acc.set:total",
      "%Acc.constructor",
      "%Acc.sym:iterator",
      "%%Acc.sym:iterator.resume",
      "%%m1.Obj.step",
      "%%m1.Obj.sym:iterator",
      "%%%m1.Obj.sym:iterator.resume",
    ]),
  ).toEqual({
    "%Acc.add": "Acc.add",
    "%Acc.static:make": "Acc.make",
    "%Acc.get:total": "Acc.get total",
    "%Acc.set:total": "Acc.set total",
    "%Acc.constructor": "new Acc",
    "%Acc.sym:iterator": "Acc.[Symbol.iterator]",
    "%%Acc.sym:iterator.resume": "Acc.[Symbol.iterator]",
    "%%m1.Obj.step": "Obj.step",
    "%%m1.Obj.sym:iterator": "Obj.[Symbol.iterator]",
    "%%%m1.Obj.sym:iterator.resume": "Obj.[Symbol.iterator]",
  });
});

test("lambdas, initializers, helpers and unnamed classes show no name", () => {
  expect(
    names([
      "%fn0",
      "%fn3_then",
      "%%fn3_then.resume",
      "%init.0",
      "%main",
      "%arr.sort.0",
      "%undef.recv.0",
      "%Acc.emit:tick",
      "%%cx0.step",
      "%%rt.Box.get",
      "%Nope.step",
    ]),
  ).toEqual({
    "%fn0": null,
    "%fn3_then": null,
    "%%fn3_then.resume": null,
    "%init.0": null,
    "%main": null,
    "%arr.sort.0": null,
    "%undef.recv.0": null,
    "%Acc.emit:tick": null,
    "%%cx0.step": null,
    "%%rt.Box.get": null,
    "%Nope.step": null,
  });
});

test("a method named resume is the method, not a resume", () => {
  expect(names(["%Acc.resume"])).toEqual({ "%Acc.resume": "Acc.resume" });
});

test("namespace member functions show their namespace path", () => {
  expect(names(["Phys.spin", "A%B.spin", "Phys%120.step", "A%B%340.deep", "%m1.Phys.spin", "%Phys.gen.resume", "Phys.gen"])).toEqual({
    "Phys.spin": "Phys.spin",
    "A%B.spin": "A.B.spin",
    "Phys%120.step": "Phys.step",
    "A%B%340.deep": "A.B.deep",
    "%m1.Phys.spin": "Phys.spin",
    "%Phys.gen.resume": "Phys.gen",
    "Phys.gen": "Phys.gen",
  });
});

test("a class is matched before the function forms, for the members it declares", () => {
  // `class m0` in the entry module, and the module whose file tag is m0
  // exporting `plain`: both spell `%m0.<name>`.
  const m0 = { name: "m0", jsName: "m0", methods: ["spin"] };
  const shown = budgetFunctionNames(
    ["%m0.spin", "%m2.spin", "%m0.plain", "%m0.static:make", "%m0.constructor"],
    [...classes, m0],
  );
  expect(Object.fromEntries(shown)).toEqual({
    "%m0.spin": "m0.spin",
    "%m2.spin": "spin",
    "%m0.plain": "plain",
    "%m0.static:make": "m0.make",
    "%m0.constructor": "new m0",
  });
  expect(names(["%Phys.Body.step"])).toEqual({
    "%Phys.Body.step": "Body.step",
  });
});
