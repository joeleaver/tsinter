/* Small IR for the proof that a record is there (record-order/held.ts): in
 * each case the function `f` asks the record `x` for its key order at a point
 * marked ASK. `proven`: does the analysis say that `x` is there? In the cases
 * where it must not, some run comes to ASK with `x` undefined. */
import { BOOL, F64, VOID, type IrExpr, type IrFunction, type IrLocal, type IrModule, type IrStmt, type IrType } from "../src/ir/nodes.js";

const R: IrType = { kind: "record", shapeId: "r0" };
let start = 0;
/** Every node has a place of its own. */
const loc = () => ({ file: "main.ts", start: ++start, end: start });
type Node = { kind: string } & Record<string, unknown>;
const e = (n: Node): IrExpr => ({ type: F64, ...n, loc: loc() }) as unknown as IrExpr;
const s = (n: Node): IrStmt => ({ ...n, loc: loc() }) as unknown as IrStmt;

const x = (id = "x"): IrExpr => e({ kind: "varRef", localId: id, type: R });
const flag = (): IrExpr => e({ kind: "varRef", localId: "q", type: BOOL });
/** A value that may be undefined; one that is not. */
const some = (): IrExpr => e({ kind: "arrayGet", arr: e({ kind: "varRef", localId: "xs" }), index: e({ kind: "numLit", value: 5 }), type: R });
const made = (): IrExpr => e({ kind: "recordLit", fields: [], type: R });
const field = (o: IrExpr): IrExpr => e({ kind: "recordGet", obj: o, shapeId: "r0", field: "k" });
const order = (o: IrExpr): IrExpr => e({ kind: "recordOrder", obj: o, shapeId: "r0" });
const undef = (o: IrExpr): IrExpr => e({ kind: "isUndef", operand: o, type: BOOL });
const not = (c: IrExpr): IrExpr => e({ kind: "unary", op: "!", operand: c, type: BOOL });
const logical = (op: "&&" | "||", left: IrExpr, right: IrExpr): IrExpr => e({ kind: "logical", op, left, right, type: BOOL });
const set = (v: IrExpr, id = "x"): IrStmt => s({ kind: "assign", localId: id, value: v });
const setIn = (v: IrExpr): IrExpr => e({ kind: "assignExpr", localId: "x", value: v, type: R });
const run = (v: IrExpr): IrStmt => s({ kind: "exprStmt", expr: v });
const ASK = (id = "x"): IrStmt => run(order(x(id)));
const when = (cond: IrExpr, then: IrStmt[], else_: IrStmt[] | null = null): IrStmt => s({ kind: "if", cond, then, else_ });
const ret = (value: IrExpr | null = null): IrStmt => s({ kind: "return", value });
const thrown = (): IrStmt => s({ kind: "throw", value: e({ kind: "strLit", value: "no" }) });
const brk = (label?: string): IrStmt => s({ kind: "break", label });
const next = (): IrStmt => s({ kind: "continue" });
const loop = (cond: IrExpr, body: IrStmt[]): IrStmt => s({ kind: "while", cond, body });
const call = (callee: string, args: IrExpr[], type: IrType = VOID): IrExpr => e({ kind: "call", callee, args, type });
/** Uses `x` in a way that throws where it is undefined. */
const USE = (): IrStmt => run(field(x()));

const local = (id: string, more: Partial<IrLocal> = {}): IrLocal => ({ id, name: id, type: R, mutable: true, ...more });
const fn = (name: string, body: IrStmt[], params: string[] = [], more: Partial<IrFunction> = {}): IrFunction => ({
  name, params: params.map((p) => ({ localId: p, name: p, type: R })), returnType: VOID, locals: ["x", "y", ...params].map((p) => local(p)), body, loc: loc(), ...more,
});
export const moduleOf = (...functions: IrFunction[]): IrModule => ({ functions, entry: "f" }) as unknown as IrModule;

export interface HeldCase { id: string; proven: boolean; mod: IrModule }
const yes = (id: string, body: IrStmt[], ...more: IrFunction[]): HeldCase => ({ id, proven: true, mod: moduleOf(fn("f", body), ...more) });
const no = (id: string, body: IrStmt[], ...more: IrFunction[]): HeldCase => ({ id, proven: false, mod: moduleOf(fn("f", body), ...more) });

const STRAIGHT: HeldCase[] = [
  no("nothing known", [ASK()]),
  yes("made here", [set(made()), ASK()]),
  no("read from an array", [set(some()), ASK()]),
  no("set again", [set(made()), set(some()), ASK()]),
  yes("used before", [USE(), ASK()]),
  no("used, then set again", [USE(), set(some()), ASK()]),
  no("a copy's read does not throw", [run(e({ kind: "recordGet", obj: x(), shapeId: "r0", field: "k", spreadCopy: true })), ASK()]),
  yes("another name of a record that is there", [set(made()), set(x(), "y"), ASK("y")]),
  no("the other name tells nothing of this one", [set(some(), "y"), set(x("y")), run(field(x("y"))), set(some(), "y"), ASK("y")]),
];
const TESTS: HeldCase[] = [
  yes("tested, returns", [when(undef(x()), [ret()]), ASK()]),
  yes("tested, throws", [when(undef(x()), [thrown()]), ASK()]),
  no("the wrong branch", [when(undef(x()), [ASK()])]),
  no("tested, goes on", [when(undef(x()), [USE()], [ret()]), set(some()), ASK()]),
  no("one branch sets it", [set(made()), when(flag(), [set(some())]), ASK()]),
  yes("&& on the right", [when(logical("&&", flag(), not(undef(x()))), [ASK()])]),
  no("&& not taken", [when(logical("&&", flag(), not(undef(x()))), [], [ASK()])]),
  yes("|| returns", [when(logical("||", undef(x()), flag()), [ret()]), ASK()]),
  no("|| taken", [when(logical("||", not(undef(x())), flag()), [ASK()])]),
  no("the right side may not run", [run(logical("&&", flag(), undef(setIn(made())))), ASK()]),
  no("the right side sets it", [when(logical("&&", not(undef(x())), undef(setIn(some()))), [ASK()])]),
  no("?? may not run its right side", [run(e({ kind: "nullish", left: some(), right: setIn(made()), type: R })), ASK()]),
  no("a chain may not run", [run(e({ kind: "optChain", receiver: some(), body: field(x()) })), ASK()]),
  no("one arm of ?: sets it", [set(made()), run(e({ kind: "ternary", cond: flag(), then: setIn(some()), else_: made(), type: R })), ASK()]),
];
const ORDER: HeldCase[] = [
  no("the value of a write sets it", [s({ kind: "recordSet", obj: x(), shapeId: "r0", field: "k", value: setIn(some()) }), ASK()]),
  no("the value of a write asks before the write throws", [s({ kind: "recordSet", obj: x(), shapeId: "r0", field: "k", value: order(x()) })]),
  yes("after a write", [s({ kind: "recordSet", obj: x(), shapeId: "r0", field: "k", value: flag() }), ASK()]),
  yes("an order write of a record that is there", [set(made()), s({ kind: "recordOrderSet", obj: x(), shapeId: "r0", value: order(x()) })]),
  no("an order write", [s({ kind: "recordOrderSet", obj: x(), shapeId: "r0", value: flag() })]),
  no("the value of an order write sets it", [set(made()), s({ kind: "recordOrderSet", obj: x(), shapeId: "r0", value: setIn(some()) }), ASK()]),
  no("a part of an unknown node sets it for another", [set(made()), run(e({ kind: "notKnown", a: order(x()), b: setIn(some()) }))]),
  no("an unknown node may skip a part", [run(e({ kind: "notKnown", a: field(x()) })), ASK()]),
];
const LOOPS: HeldCase[] = [
  no("the end of the body sets it", [set(made()), loop(flag(), [ASK(), set(some())])]),
  no("after a loop that sets it", [set(made()), loop(flag(), [set(some())]), ASK()]),
  yes("tested each time round", [loop(flag(), [set(some()), when(undef(x()), [next()]), ASK()])]),
  yes("the condition tests it", [loop(not(undef(x())), [ASK(), set(some())])]),
  yes("after `while (x is missing)`", [loop(undef(x()), [set(some())]), ASK()]),
  no("after it, with a break", [loop(undef(x()), [when(flag(), [brk()])]), ASK()]),
  no("after it, with a break out of a block around it", [s({ kind: "block", labels: ["l"], body: [loop(undef(x()), [when(flag(), [brk("l")])])] }), ASK()]),
  no("a body that may not run", [loop(flag(), [USE()]), ASK()]),
  no("a body left before the use", [s({ kind: "doWhile", cond: flag(), body: [when(flag(), [brk()]), USE()] }), ASK()]),
  no("do: continue comes to the condition", [s({ kind: "doWhile", cond: e({ kind: "bin", left: order(x()), right: flag() }), body: [when(flag(), [next()]), USE()] })]),
  no("for: the body sets what the condition used", [s({ kind: "for", init: null, cond: undef(field(x()) as IrExpr), update: run(order(x())), body: [set(some())] })]),
  no("for: continue before the use", [s({ kind: "for", init: null, cond: flag(), update: run(order(x())), body: [when(flag(), [next()]), USE()] })]),
  no("for: after it", [s({ kind: "for", init: set(made()), cond: flag(), update: null, body: [set(some())] }), ASK()]),
  no("for-of: the body sets what the list used", [s({ kind: "forOf", localId: "i", iterable: field(x()), body: [ASK(), set(some())] })]),
  no("for-of: after it", [s({ kind: "forOf", localId: "i", iterable: field(x()), body: [set(some())] }), ASK()]),
  no("for-of: its own variable", [set(made()), s({ kind: "forOf", localId: "x", iterable: some(), body: [ASK()] })]),
];
const BLOCKS: HeldCase[] = [
  no("a labelled block left early", [s({ kind: "block", labels: ["l"], body: [when(flag(), [brk("l")]), USE()] }), ASK()]),
  yes("a plain block", [s({ kind: "block", body: [USE()] }), ASK()]),
  no("switch: a case sets what the value used", [s({ kind: "switch", disc: field(x()), cases: [{ test: e({ kind: "numLit", value: 1 }), body: [set(some())] }, { test: null, body: [ASK()] }] })]),
  no("switch: after it", [s({ kind: "switch", disc: field(x()), cases: [{ test: null, body: [set(some())] }] }), ASK()]),
  no("switch: only one case uses it", [s({ kind: "switch", disc: flag(), cases: [{ test: flag(), body: [USE()] }] }), ASK()]),
  no("switch: a test sets it", [set(made()), s({ kind: "switch", disc: flag(), cases: [{ test: undef(setIn(some())), body: [] }, { test: flag(), body: [ASK()] }] })]),
  no("try: left before the use", [s({ kind: "tryCatch", tryBody: [USE()], catchBody: [], catchLocalId: null, finallyBody: null }), ASK()]),
  no("catch: the try set it", [set(made()), s({ kind: "tryCatch", tryBody: [set(some()), thrown()], catchBody: [ASK()], catchLocalId: null, finallyBody: null })]),
  no("finally: left before the use", [s({ kind: "tryCatch", tryBody: [when(undef(x()), [ret()])], catchBody: null, catchLocalId: null, finallyBody: [ASK()] })]),
  no("finally sets it", [set(made()), s({ kind: "tryCatch", tryBody: [], catchBody: null, catchLocalId: null, finallyBody: [set(some())] }), ASK()]),
  no("a stop that has other code beside it", [s({ kind: "runtimeFence", code: "SC1090", message: "", underClassUnions: [set(some())] }), ASK()]),
  no("the parts of a stop", [s({ kind: "runtimeFence", code: "SC1090", message: "", line: order(x()) })]),
  no("what a generator's return parks", [s({ kind: "return", value: null, park: order(x()) })]),
];
const boxed = (id: string, proven: boolean, more: Partial<IrLocal>): HeldCase =>
  ({ id, proven, mod: moduleOf(fn("f", [USE(), run(call("other", [])), ASK()], [], { locals: [local("x", { boxed: true, ...more })] }), fn("other", [])) });
const SHARED: HeldCase[] = [
  boxed("a captured variable another function sets", false, { mutable: true }),
  boxed("a captured constant", true, { mutable: false }),
  ({ id: "a global variable", proven: false, mod: { ...moduleOf(fn("f", [run(field(x("%g.x"))), ASK("%g.x")])), globals: [{ id: "%g.x", name: "x", type: R, mutable: true }] } }),
  no("an async function that always throws comes back", [run(call("no", [])), ASK()], fn("no", [thrown()], [], { async: true })),
  no("a generator that always throws comes back", [run(call("no", [])), ASK()], fn("no", [thrown()], [], { generator: { yieldT: F64, nextT: F64 } })),
  yes("a function that always throws does not", [when(undef(x()), [run(call("no", []))]), ASK()], fn("no", [thrown()])),
];
/** A helper of the compiler: all of it has one place. */
const helper = (f: IrFunction): IrFunction => JSON.parse(JSON.stringify(f, (k, v: unknown) => (k === "loc" ? f.loc : v))) as IrFunction;
const maker = (name: string, body: IrStmt[], more: Partial<IrFunction> = {}): IrFunction => fn(name, body, [], { returnType: R, ...more });
const asks = (...body: IrStmt[]): IrFunction => helper(fn("%ask", [...body, ASK("p")], ["p"]));
const asked = (a: IrExpr): IrStmt => run(call("%ask", [a]));
const HELPERS: HeldCase[] = [
  yes("a helper given a record", [asked(made())], asks()),
  no("a helper given what may be missing", [asked(x())], asks()),
  yes("a helper that tests", [asked(x())], asks(when(undef(x("p")), [ret()]))),
  no("one of two callers", [asked(made()), asked(some())], asks()),
  no("a helper that sets its parameter", [asked(made())], asks(set(some(), "p"))),
  no("a helper that is a value too", [asked(made()), run(e({ kind: "closure", fn: "%ask", captures: [] }))], asks()),
  no("a program's function", [run(call("g", [made()]))], fn("g", [ASK("p")], ["p"])),
  no("code of the program with a helper's name", [run(call("%C.m", [made()]))], fn("%C.m", [ASK("p")], ["p"])),
  no("through a second helper", [run(call("%via", [x()]))], helper(fn("%via", [asked(x("q"))], ["q"])), asks()),
  yes("through a second helper, given a record", [run(call("%via", [made()]))], helper(fn("%via", [asked(x("q"))], ["q"])), asks()),
  no("helpers that call each other", [run(call("%a", [x()]))], helper(fn("%a", [run(call("%b", [x("p")]))], ["p"])), helper(fn("%b", [ASK("p"), run(call("%a", [x("p")]))], ["p"]))),
  no("a recursion that passes another", [run(call("%a", [made()]))], helper(fn("%a", [ASK("p"), run(call("%a", [some()]))], ["p"]))),
  yes("a function that gives a record", [set(call("g", [], R)), ASK()], maker("g", [ret(made())])),
  no("one that may give none", [set(call("g", [], R)), ASK()], maker("g", [when(flag(), [ret(some())]), ret(made())])),
  no("one that may come to its end", [set(call("g", [], R)), ASK()], maker("g", [when(flag(), [ret(made())])])),
  no("one whose finally gives another", [set(call("g", [], R)), ASK()], maker("g", [s({ kind: "tryCatch", tryBody: [ret(made())], catchBody: null, catchLocalId: null, finallyBody: [ret(some())] })])),
];
export const HELD: HeldCase[] = [...STRAIGHT, ...TESTS, ...ORDER, ...LOOPS, ...BLOCKS, ...SHARED, ...HELPERS];

/** What a helper throws, by the functions that call it: `at` is how many
 * places of throws the analysis gives for `f`'s calls. */
export interface ThrowCase { id: string; at: number; mod: IrModule }
const CHECK = (name: string, ...params: string[]): IrFunction => helper(fn(name, params.map((p) => when(undef(x(p)), [thrown()])), params));
const throws = (id: string, at: number, body: IrStmt[], ...more: IrFunction[]): ThrowCase => ({ id, at, mod: moduleOf(fn("f", body), ...more) });

/** `depth` helpers, each of which calls the next twice; the last calls the
 * program. `asked` counts how often the place of a call in a helper is read,
 * which is at least once for each thing the call is noted to do. */
export function nestedHelpers(depth: number): { mod: IrModule; asked: () => number } {
  let read = 0;
  const counted = (n: IrExpr): IrExpr => {
    const at = n.loc;
    return Object.defineProperty(n, "loc", { enumerable: true, get: () => (read++, at) });
  };
  const next = (i: number): IrStmt[] => [0, 1].map(() => run(counted(call(`%h${i + 1}`, [x("p")]))));
  const all = Array.from({ length: depth }, (_, i) => helper(fn(`%h${i}`, i === depth - 1 ? [run(call("print", []))] : next(i), ["p"])));
  return { mod: moduleOf(fn("f", [run(call("%h0", [x()]))]), ...all), asked: () => read };
}
/** `count` functions, each of which gives what the next one does. */
export const callChain = (count: number): IrModule =>
  moduleOf(fn("f", [set(call("g0", [], R)), ASK()]), ...Array.from({ length: count }, (_, i) => fn(`g${i}`, [ret(i === count - 1 ? made() : call(`g${i + 1}`, [], R))], [], { returnType: R })));
/** One helper that does `things` different things, called `calls` times. */
export const wideHelper = (things: number, calls: number): IrModule =>
  moduleOf(fn("f", Array.from({ length: calls }, () => run(call("%wide", [])))), helper(fn("%wide", Array.from({ length: things }, (_, i) => run(call(`print${i}`, []))))));

/** What `f` does that the program can tell, for one node beside values:
 * `told` or not. `throws` and `checksCanNote`: LowerOptions.runtimeFacts. */
export interface EffectCase { id: string; told: boolean; throws: boolean; checksCanNote: boolean; mod: IrModule }
const NUMS: IrType = { kind: "array", elem: F64 };
const STRS: IrType = { kind: "array", elem: { kind: "string" } };
const strs = (id: string): IrExpr => e({ kind: "varRef", localId: id, type: STRS });
const nums = (): IrExpr => e({ kind: "varRef", localId: "ns", type: NUMS });
const effect = (id: string, told: boolean, body: IrStmt[], more: { throws?: true; checksCanNote?: true; inHelper?: true; locals?: IrLocal[] } = {}): EffectCase => {
  const locals = [local("x"), local("xs", { type: { kind: "array", elem: R } }), ...(more.locals ?? [])];
  const mod = more.inHelper === true
    ? moduleOf(fn("f", [run(call("%h", [made()]))]), helper(fn("%h", body, ["p"], { locals: [...locals, local("p")] })))
    : moduleOf(fn("f", body, [], { locals }));
  return { id, told, throws: more.throws === true, checksCanNote: more.checksCanNote === true, mod };
};
const copyOf = (o: IrExpr): IrStmt => run(e({ kind: "recordGet", obj: o, shapeId: "r0", field: "k", spreadCopy: true }));
const store = (value: IrExpr): IrStmt => run(e({ kind: "recordLit", fields: [{ name: "k", value }], type: R }));
const lib = (name: string): IrStmt => run(e({ kind: "libCall", fn: name, args: [] }));
export const EFFECTS: EffectCase[] = [
  effect("values", false, [set(made()), run(e({ kind: "bin", op: "+", left: x(), right: flag() })), when(flag(), [ret()])]),
  // None of these is in the table of runtime throws.
  effect("a generator resumed", true, [run(e({ kind: "genResume", gen: flag() }))]),
  effect("a for-of", true, [s({ kind: "forOf", localId: "i", iterable: flag(), body: [] })]),
  effect("a checked cast", true, [run(e({ kind: "dynCheck", operand: flag() }))]),
  effect("JSON.stringify", true, [run(e({ kind: "jsonStringify", value: flag() }))]),
  effect("an await of a union", true, [run(e({ kind: "awaitUnionExpr", operand: flag() }))]),
  effect("an array's method", true, [run(e({ kind: "arrIntrinsic", method: "length", receiver: e({ kind: "varRef", localId: "xs", type: { kind: "array", elem: R } }), args: [] }))]),
  effect("a map's method", true, [run(e({ kind: "mapIntrinsic", method: "get", receiver: flag(), args: [] }))]),
  effect("a set's method", true, [run(e({ kind: "setIntrinsic", method: "has", receiver: flag(), args: [] }))]),
  effect("a function taken from a slot", true, [run(e({ kind: "closureCapture", closure: flag(), index: 0 }))]),
  effect("a field of a record that may be missing", true, [run(field(x()))]),
  effect("a node nobody has listed", true, [run(e({ kind: "notKnown" }))]),
  effect("a variable read before it may be initialized", true, [run(x())], { locals: [local("x", { tdz: true } as Partial<IrLocal>)] }),
  effect("a numbers array of the program", true, [run(e({ kind: "arrayGet", arr: nums(), index: flag() }))]),
  effect("a helper's key order", false, [run(e({ kind: "arrayGet", arr: nums(), index: flag() }))], { inHelper: true }),
  effect("a list of keys a helper made", false, [run(e({ kind: "arrayGet", arr: strs("ks"), index: flag() }))], { inHelper: true, locals: [local("ks", { type: STRS })] }),
  effect("a list a helper was given", true, [run(e({ kind: "arrayGet", arr: strs("p"), index: flag() }))], { inHelper: true }),
  // Runtime calls: by the table, but for the one that stops by name.
  effect("a printed value", false, [lib("insp.f64")]),
  effect("a printed value whose getters run", true, [lib("insp.dyn")], { throws: true }),
  effect("is the key missing, where one can be", true, [lib("undef.fieldAbsent")], { checksCanNote: true }),
  effect("is the key missing, beside a copy of a record that may be", false, [copyOf(x()), lib("undef.fieldAbsent")]),
  effect("... and a stored undefined", true, [copyOf(x()), store(some()), lib("undef.fieldAbsent")]),
  effect("... that a variable holds", true, [set(some(), "v"), copyOf(x()), store(e({ kind: "varRef", localId: "v" })), lib("undef.fieldAbsent")], { locals: [local("v")] }),
  effect("... that surely is a value", false, [set(e({ kind: "numLit", value: 1 }), "v"), copyOf(x()), store(e({ kind: "varRef", localId: "v" })), lib("undef.fieldAbsent")], { locals: [local("v")] }),
  effect("a stored undefined beside a copy of a record that is there", false, [set(made()), copyOf(x()), store(e({ kind: "varRef", localId: "q" })), run(made()), lib("undef.fieldAbsent")]),
  effect("is the key missing, where none can be", false, [lib("undef.fieldAbsent")]),
  effect("any other runtime call", true, [lib("math.max")]),
];

/** Can the module note both a missing key and an explicit undefined
 * (absent-marks.ts)? `f` copies a record that may be missing and stores the
 * variable `v` in a field: `v` is known where all it is given is. */
export interface NotesCase { id: string; both: boolean; mod: IrModule }
const num = (): IrExpr => e({ kind: "numLit", value: 1 });
const ofV = (): IrStmt[] => [copyOf(x()), store(e({ kind: "varRef", localId: "v" }))];
const noted = (id: string, both: boolean, before: IrStmt[], v: Partial<IrLocal> = {}): NotesCase =>
  ({ id, both, mod: moduleOf(fn("f", [...before, ...ofV()], [], { locals: [local("x"), local("v", { type: F64, ...v })] })) });
/** ... `v` is the parameter of `g`, which `f` calls. */
const given = (id: string, both: boolean, ...calls: IrStmt[]): NotesCase => ({ id, both, mod: moduleOf(fn("f", calls), fn("g", ofV(), ["v"])) });
export const NOTES: NotesCase[] = [
  noted("a number", false, [set(num(), "v")]),
  noted("an element of an array", true, [set(num(), "v"), set(some(), "v")]),
  noted("what a copy read", true, [set(e({ kind: "recordGet", obj: made(), shapeId: "r0", field: "k", spreadCopy: true }), "v")]),
  noted("a variable another function can write", true, [set(num(), "v")], { boxed: true }),
  noted("one that may be read before it has a value", true, [set(num(), "v")], { tdz: true }),
  noted("one declared without a value", true, [s({ kind: "varDecl", localId: "v", init: null }), set(num(), "v")]),
  noted("one that a node nobody has listed names", true, [set(num(), "v"), run(e({ kind: "notKnown", localId: "v" }))]),
  noted("the variable of a loop over numbers", false, [s({ kind: "forOf", localId: "v", iterable: e({ kind: "arrayLit", elems: [num(), num()] }), body: [] })]),
  noted("... over any other list", true, [set(num(), "v"), s({ kind: "forOf", localId: "v", iterable: nums(), body: [] })]),
  given("a parameter given a number", false, run(call("g", [num()]))),
  given("a parameter given an element once", true, run(call("g", [num()])), run(call("g", [some()]))),
  given("a parameter left out once", true, run(call("g", [num()])), run(call("g", []))),
  given("a parameter of a function that is a value too", true, run(call("g", [num()])), run(e({ kind: "closure", fn: "g", captures: [] }))),
];

/** Can a check of a dynamic value note one of them (ir-facts.ts
 * moduleChecksCanNote)? */
export interface CheckCase { id: string; can: boolean; mod: IrModule }
const checks = (id: string, can: boolean, ...body: IrStmt[]): CheckCase => ({ id, can, mod: moduleOf(fn("f", body)) });
const cast = (kind: string, type: IrType): IrStmt => run(e({ kind, operand: flag(), type }));
const boxedFunc = (...params: IrType[]): IrStmt =>
  run(e({ kind: "dynFrom", value: e({ kind: "varRef", localId: "h", type: { kind: "func", params, ret: VOID } }), type: { kind: "dyn" } }));
const keyWrite = (): IrStmt => s({ kind: "recordKeySet", obj: x(), key: e({ kind: "strLit", value: "a" }), value: num() });
export const CHECKS: CheckCase[] = [
  checks("a cast to a record", true, cast("dynCheck", R)),
  checks("a value of the engine taken as a record", true, cast("jsExit", R)),
  checks("a cast to a list of records", true, cast("dynCheck", { kind: "array", elem: R })),
  checks("a cast to a list of strings", false, cast("dynCheck", STRS)),
  checks("a dynamic function that takes a record", true, boxedFunc(F64, R)),
  checks("one that takes a number", false, boxedFunc(F64)),
  checks("a written key alone", false, keyWrite()),
  checks("a written key beside a dynamic function", true, boxedFunc(F64), keyWrite()),
  checks("a written key beside a copy", true, copyOf(x()), keyWrite()),
  checks("a dropped generator result beside a copy", true, copyOf(x()), run(e({ kind: "genResume", gen: flag(), dropRead: "k" }))),
];

export const THROWS: ThrowCase[] = [
  throws("its record is there", 0, [run(call("%check", [made()]))], CHECK("%check", "p")),
  throws("its record may be missing", 1, [run(call("%check", [x()]))], CHECK("%check", "p")),
  throws("the second record may be missing", 1, [run(call("%check", [made(), x()]))], CHECK("%check", "p", "q")),
  throws("both may", 2, [run(call("%check", [x("x"), x("y")]))], CHECK("%check", "p", "q")),
  throws("a throw that tests no parameter", 2, [run(call("%no", [made()])), run(call("%no", [made()]))], helper(fn("%no", [when(flag(), [thrown()])], ["p"]))),
  throws("through another helper", 1, [run(call("%via", [x()]))], helper(fn("%via", [run(call("%check", [x("q")]))], ["q"])), CHECK("%check", "p")),
];
